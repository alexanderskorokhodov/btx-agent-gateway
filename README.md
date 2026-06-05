# btx-agent-gateway

BTX Agent Gateway is an experimental developer toolkit for testing MatMul-based service challenges as an access-control primitive for AI agents and API infrastructure.

This repository treats BTX as experimental infrastructure. It does not promote a token, does not make production-readiness claims, and does not provide investment advice.

## What This Project Tests

The core question is narrow:

Can a MatMul-based service challenge be used as a practical gate before a client, AI agent, or automated system is allowed to call a protected API?

The current implementation provides:

- `BtxRpcClient`: configurable JSON-RPC client for a BTX node or compatible adapter.
- `MockBtxRpcClient`: in-memory local mock for development without a live BTX node.
- `createBtxChallengeRouter`: Express router for challenge health, issuance, and redemption.
- `createBtxChallengeMiddleware`: Express middleware for protected routes.
- Express and FastAPI examples with the same route shape.
- Architecture notes, risk notes, benchmark plan, and BTX RPC assumption notes.

## Standard Routes

Both examples use the same public route shape:

```text
GET  /health
GET  /btx/health
POST /btx/challenge
POST /btx/challenge/redeem
GET  /protected/demo
```

`/protected/demo` expects an `x-btx-proof` header containing base64url-encoded JSON proof.

## Quick Start

The Express example runs in mock mode by default. No BTX node is required.

```bash
pnpm install
pnpm dev:express
```

In a second terminal, run an end-to-end local request:

```bash
node --input-type=module <<'EOF'
const baseUrl = "http://localhost:3000";

const challenge = await fetch(`${baseUrl}/btx/challenge`, {
  method: "POST",
  headers: { "content-type": "application/json" },
  body: JSON.stringify({
    subject: "agent:demo",
    action: "protected-demo"
  })
}).then((response) => response.json());

const modulus = challenge.modulus;
const result = challenge.matrixA.map((row, rowIndex) =>
  challenge.matrixB[0].map((_, columnIndex) =>
    row.reduce((total, value, sharedIndex) =>
      (total + value * challenge.matrixB[sharedIndex][columnIndex]) % modulus,
    0)
  )
);
const proof = {
  challengeId: challenge.challengeId,
  domain: challenge.domain,
  result,
  solver: "local-demo"
};
const proofHeader = Buffer.from(JSON.stringify(proof), "utf8").toString("base64url");

const protectedResponse = await fetch(`${baseUrl}/protected/demo`, {
  headers: { "x-btx-proof": proofHeader }
}).then((response) => response.json());

console.log(JSON.stringify({ challenge, protectedResponse }, null, 2));
EOF
```

Expected result: the protected response contains `"ok": true`.

## Repository Layout

```text
.
├── docs/
│   ├── architecture.md
│   ├── benchmark-plan.md
│   ├── btx-rpc-assumptions.md
│   ├── integration-guide.md
│   ├── github-issues-roadmap.md
│   └── risk-notes.md
├── examples/
│   ├── express-api-gateway/
│   └── fastapi-gateway/
├── packages/
│   ├── btx-client-ts/
│   └── challenge-middleware/
└── tests/
```

## Configuration

Copy `.env.example` to `.env` for local work if you need to change defaults.

Important variables:

- `BTX_USE_MOCK`: defaults to mock mode unless set to `false`.
- `BTX_RPC_URL`: JSON-RPC URL used when `BTX_USE_MOCK=false`.
- `BTX_RPC_USER` and `BTX_RPC_PASSWORD`: optional JSON-RPC basic auth credentials.
- `BTX_CHALLENGE_DOMAIN`: server-controlled domain binding for challenges.
- `BTX_CHALLENGE_TTL_SECONDS`: server-controlled challenge TTL.
- `BTX_MOCK_MATRIX_SIZE` and `BTX_MOCK_MODULUS`: local mock challenge parameters.

See [BTX RPC assumptions](docs/btx-rpc-assumptions.md) before connecting a live node or adapter.

## Request Flow

```mermaid
sequenceDiagram
    participant Client as Client / AI Agent
    participant Gateway as API Gateway
    participant BTX as BTX Node or Mock
    participant API as Protected API

    Client->>Gateway: POST /btx/challenge
    Gateway->>BTX: Request MatMul service challenge
    BTX-->>Gateway: Challenge payload
    Gateway-->>Client: Challenge payload
    Client->>Client: Solve MatMul challenge locally
    Client->>Gateway: GET /protected/demo with x-btx-proof
    Gateway->>BTX: Redeem proof
    BTX-->>Gateway: Valid or invalid
    Gateway->>API: Allow request if valid
    API-->>Client: Protected response
```

## Scope

Included:

- Challenge issuance flow.
- Proof redemption flow.
- Express middleware and router.
- FastAPI example.
- Mock MatMul challenge mode.
- Documentation for integration, assumptions, risks, and roadmap.

Not included:

- Token price discussion.
- Mining logic.
- Investment claims.
- Production authentication guarantees.
- A claim that BTX Service Challenges are mature enough for critical infrastructure.

## Project Status

Status: experimental engineering research.

Use this repository to evaluate protocol shape, integration ergonomics, security assumptions, and operational cost. Do not treat it as a production access-control system without independent review, replay protection, abuse testing, live BTX node compatibility testing, and a clear failure policy.

## Development

```bash
pnpm typecheck
pnpm test
python3 -m compileall -q examples/fastapi-gateway/app
```

## License

MIT
