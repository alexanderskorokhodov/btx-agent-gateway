# Architecture

## Scope

`btx-agent-gateway` is an unofficial toolkit for testing BTX MatMul Service Challenges as an API access-control layer for AI agents and other automated clients.

The design is intentionally narrow:

```text
AI Agent / Client -> Gateway -> BTX Node -> Protected API
```

Instead of relying only on API keys, quotas, or IP-based rate limits, the gateway requires a requester to solve a compute-bound MatMul challenge before the protected API runs. The goal is to price each request in real client-side compute. This can add friction for spam, abusive automation, and expensive endpoint use, but it is not a replacement for authentication, authorization, billing, or monitoring.

This repository treats BTX service challenges as experimental infrastructure. It does not claim protocol maturity or production readiness.

## Components

### AI Agent / Client

The client requests a challenge, solves the MatMul workload locally, and sends a proof with the protected request. In the examples, the proof is encoded as base64url JSON in the `x-btx-proof` header.

The client is untrusted. The gateway must not trust client-provided challenge IDs, proof payloads, solver identifiers, metadata, or timing claims.

### Gateway

The gateway is the policy enforcement point. It:

- Issues challenge requests through a BTX node or compatible adapter.
- Returns challenge payloads to clients.
- Parses proof headers on protected routes.
- Redeems or verifies proofs before allowing protected route handlers to run.
- Applies local failure policy when BTX verification is unavailable or ambiguous.

The Express example implements this with `createBtxChallengeRouter` and `createBtxChallengeMiddleware`. The FastAPI example implements the same flow directly in the protected route.

### BTX Node or Compatible Adapter

The BTX node, compatible adapter, or local mock is responsible for challenge issuance and proof redemption. The TypeScript client normalizes the node-facing API into gateway-facing operations:

- `getMatmulServiceChallenge(request)`
- `verifyMatmulServiceProof(proof)`
- `redeemMatmulServiceProof(proof)`
- `getDifficultyHealth(params)`

The concrete JSON-RPC method names are configurable because this repository does not define a BTX protocol standard.

### Protected API

The protected API is the expensive or abuse-sensitive endpoint behind the gateway. It should not need to understand MatMul challenge internals. It should receive either a normal request that has passed gateway verification or no request at all.

## Request Flow

```mermaid
sequenceDiagram
    participant Client as AI Agent / Client
    participant Gateway as Gateway
    participant BTX as BTX Node / Adapter
    participant API as Protected API

    Client->>Gateway: POST /btx/challenge with subject and action
    Gateway->>BTX: Request MatMul service challenge
    BTX-->>Gateway: Challenge ID, matrices, modulus, expiry
    Gateway-->>Client: Challenge payload
    Client->>Client: Solve matrix multiplication locally
    Client->>Gateway: GET /protected/demo with x-btx-proof
    Gateway->>Gateway: Parse proof header
    Gateway->>BTX: Redeem or verify proof
    BTX-->>Gateway: Valid, invalid, expired, or already redeemed
    alt Proof valid
        Gateway->>API: Forward or handle protected request
        API-->>Client: Protected response
    else Proof invalid or unavailable
        Gateway-->>Client: Reject request
    end
```

## Challenge Shape

A normalized challenge has this shape:

```json
{
  "challengeId": "string",
  "algorithm": "matmul-v0",
  "matrixA": [[1, 2], [3, 4]],
  "matrixB": [[5, 6], [7, 8]],
  "modulus": 997,
  "expiresAt": "2026-06-05T12:05:00.000Z",
  "metadata": {}
}
```

A normalized proof has this shape:

```json
{
  "challengeId": "string",
  "result": [[19, 22], [43, 50]],
  "solver": "agent-runtime-1",
  "metadata": {}
}
```

The local mock client stores challenges in memory and deletes a challenge after successful redemption. That behavior is useful for local testing, but it is not sufficient for distributed production gateways without shared state.

## Trust Boundaries

```mermaid
flowchart LR
    Client["Untrusted AI agent / client"]
    Gateway["Gateway policy boundary"]
    BTX["BTX node or adapter boundary"]
    API["Protected API trust boundary"]

    Client -->|"challenge request, proof header"| Gateway
    Gateway -->|"challenge and redemption calls"| BTX
    Gateway -->|"verified request only"| API
```

Important boundaries:

- Client to gateway: untrusted input. Validate JSON shape, header length, matrix dimensions, and metadata size.
- Gateway to BTX node: infrastructure dependency. Use timeouts, authentication where available, and strict response normalization.
- Gateway to protected API: authorization boundary. Only requests with accepted proof should proceed to protected logic.
- Operator to logs: sensitive data boundary. Avoid logging full proof payloads, subject metadata, tenant identifiers, or request bodies unless retention rules are explicit.

The gateway should be treated as an additional control, not the only control. Existing API keys, OAuth/OIDC, mTLS, tenant authorization, request signing, quotas, and abuse detection still matter.

## Replay Protection

Replay protection is central to the design. A valid proof must not become a reusable bearer credential.

Minimum requirements:

- Challenge IDs must be unique and unpredictable.
- Challenges must have short TTLs.
- Proof redemption must be one-time.
- Expired challenges must be rejected.
- A successful redemption must mark the challenge as spent.
- Proofs should be bound to subject, action, endpoint, method, and possibly request body hash.
- Distributed gateways must share redemption state or delegate one-time redemption to a BTX node that provides consistent semantics.

The local mock mode demonstrates one-time redemption by removing the challenge from an in-memory map. That only protects a single process. If two gateway instances do not share state, the same proof may be accepted by more than one instance unless the BTX node enforces redemption globally.

## Failure Modes

### BTX node unavailable

The gateway cannot issue or redeem challenges. High-value and abuse-prone endpoints should usually fail closed. Low-risk endpoints may degrade or fail open only if conventional controls remain active.

### BTX node slow

Challenge issuance and redemption add latency to the request path. The gateway needs explicit timeout budgets, retry limits, and circuit breaker behavior. Retries should not create duplicate redemptions unless the node API is idempotent.

### Invalid proof

The gateway should reject malformed, incorrect, expired, unknown, or already redeemed proofs with machine-readable errors. The Express middleware uses:

- `401` for missing proof.
- `400` for malformed proof.
- `403` for invalid proof.

### Challenge expires while solving

Legitimate clients can miss the TTL under load, on slow devices, or during network delays. TTL and difficulty should be tuned together. Clients should handle expiry by requesting a new challenge instead of retrying the same proof.

### Difficulty too low

If the challenge is cheap to solve, attackers can absorb the cost. The gateway should treat challenge difficulty as a tunable risk control and benchmark it against real client hardware and expected attacker capacity.

### Difficulty too high

If the challenge is too expensive, legitimate clients experience high latency, battery drain, or timeout failures. AI-agent orchestration systems may amplify this with retries.

### Shared state failure

In distributed deployments, stale or partitioned redemption state can permit replay or cause false rejections. Production use requires strong consistency for spent challenge IDs or node-level redemption guarantees.

### Ambiguous verification result

Timeouts, partial node failures, and malformed node responses must not be interpreted as proof success. The gateway should distinguish `invalid`, `expired`, `redeemed`, `node_unavailable`, and `unknown` internally even if the public error is generic.

## Operational Model

The safer default for expensive protected APIs is:

- Fail closed on missing, malformed, invalid, expired, or already redeemed proof.
- Fail closed on BTX redemption timeout unless the endpoint has a documented degraded mode.
- Rate limit challenge issuance separately from protected requests.
- Monitor node health and redemption error rates.
- Keep existing auth and authorization controls in place.

For production evaluation, the gateway should add durable metrics, structured logs, request body limits, replay-state storage, and an explicit incident runbook before handling valuable traffic.
