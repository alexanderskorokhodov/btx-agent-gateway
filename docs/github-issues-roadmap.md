# GitHub Issues Roadmap

This file contains ready-to-create issue drafts for the public repository. The roadmap is intentionally engineering-focused and avoids token promotion.

## Suggested labels

- `area: btx-adapter`
- `area: middleware`
- `area: examples`
- `area: docs`
- `area: security`
- `area: benchmarks`
- `type: research`
- `type: implementation`
- `type: hardening`
- `good first issue`

## Milestone 0: Public research scaffold

### Issue: Define BTX node compatibility matrix

Labels: `area: btx-adapter`, `type: research`

Body:

Document which BTX node versions or adapters expose MatMul Service Challenge endpoints compatible with this repository.

Acceptance criteria:

- Identify supported node or adapter versions.
- Document challenge issuance endpoint shape.
- Document proof redemption endpoint shape.
- Note known incompatibilities.
- Keep claims limited to tested versions.

### Issue: Add protocol envelope v0 documentation

Labels: `area: docs`, `area: security`

Body:

Define the gateway-level challenge and proof envelope used by examples and middleware.

Acceptance criteria:

- Document required fields.
- Document optional metadata fields.
- Explain subject and action binding.
- Include JSON examples.
- Explicitly state that this envelope is repository-level, not a BTX standard.

### Issue: Add OpenAPI specification for gateway endpoints

Labels: `area: docs`, `area: examples`

Body:

Add an OpenAPI spec for `/btx/challenge`, `/btx/challenge/redeem`, and protected endpoint proof header behavior.

Acceptance criteria:

- Add `openapi/gateway.yaml`.
- Include request and response schemas.
- Include error responses.
- Link from README and integration guide.

## Milestone 1: Middleware hardening

### Issue: Add Redis-backed replay protection

Labels: `area: middleware`, `area: security`, `type: implementation`

Body:

Add a Redis-backed store for redeemed challenge IDs so multiple gateway instances can reject replayed proofs.

Acceptance criteria:

- Provide storage interface.
- Implement Redis adapter.
- Add TTL support.
- Add tests for duplicate redemption.
- Document local and production configuration.

### Issue: Bind proof to HTTP request context

Labels: `area: middleware`, `area: security`, `type: hardening`

Body:

Extend the proof envelope so a challenge can be bound to method, path, subject, and optionally a body digest.

Acceptance criteria:

- Add request binding fields.
- Validate binding in middleware.
- Document privacy tradeoffs for body digests.
- Add tests for wrong method, wrong path, and wrong subject.

### Issue: Add structured error codes

Labels: `area: middleware`, `type: implementation`

Body:

Replace generic error responses with stable machine-readable codes.

Acceptance criteria:

- Missing proof returns `BTX_PROOF_REQUIRED`.
- Malformed proof returns `BTX_PROOF_MALFORMED`.
- Invalid proof returns `BTX_PROOF_INVALID`.
- Expired proof returns `BTX_PROOF_EXPIRED` where detectable.
- BTX node timeout returns `BTX_NODE_TIMEOUT`.

## Milestone 2: BTX adapter work

### Issue: Implement BTX adapter contract tests

Labels: `area: btx-adapter`, `type: implementation`

Body:

Create contract tests that any BTX node adapter must pass.

Acceptance criteria:

- Challenge issuance test.
- Proof redemption success test.
- Invalid proof rejection test.
- Replay rejection test, if supported by the node.
- Timeout behavior test.

### Issue: Add configurable auth for BTX node calls

Labels: `area: btx-adapter`, `area: security`

Body:

Support common BTX node adapter authentication patterns without coupling the gateway to one deployment model.

Acceptance criteria:

- Bearer token support.
- Static header support.
- Timeout configuration.
- Clear docs for local versus remote node use.

### Issue: Add BTX node failure policy configuration

Labels: `area: btx-adapter`, `area: middleware`, `area: security`

Body:

Allow protected endpoints to choose fail-closed, fail-open, or degraded behavior when the BTX node is unavailable.

Acceptance criteria:

- Endpoint-level configuration.
- Default to fail-closed.
- Document risk of fail-open mode.
- Add tests for timeout and network failure.

## Milestone 3: Benchmarks and agent examples

### Issue: Add MatMul solver benchmark suite

Labels: `area: benchmarks`, `type: research`

Body:

Measure solve time for mock MatMul challenges across sizes and runtime environments.

Acceptance criteria:

- Benchmark CPU solve time in Node.js.
- Benchmark CPU solve time in Python.
- Export results as JSON.
- Document methodology and hardware.
- Avoid claims about real BTX difficulty until measured against a live node.

### Issue: Add k6 load test for challenge issuance and redemption

Labels: `area: benchmarks`, `area: middleware`

Body:

Add a k6 scenario that measures gateway behavior under challenge issuance and protected request load.

Acceptance criteria:

- Include mock-mode test.
- Track p50, p95, and p99 latency.
- Track invalid proof rate.
- Document how to run locally.

### Issue: Add AI agent client example

Labels: `area: examples`, `type: implementation`

Body:

Create a minimal agent client that requests a challenge, solves it, and calls a protected endpoint.

Acceptance criteria:

- TypeScript client example.
- Python client example.
- No dependency on a specific agent framework.
- Keep prompt and model references generic.

## Milestone 4: Production-readiness research

### Issue: Threat model challenge-gated APIs

Labels: `area: security`, `type: research`

Body:

Write a threat model for using computational challenges in front of expensive API endpoints.

Acceptance criteria:

- Cover replay attacks.
- Cover solver outsourcing.
- Cover challenge endpoint flooding.
- Cover BTX node failure.
- Cover privacy leakage through metadata.
- Include mitigations and residual risks.

### Issue: Compare against conventional API controls

Labels: `area: docs`, `type: research`

Body:

Document where BTX Service Challenges could complement API keys, OAuth, mTLS, rate limits, and billing controls.

Acceptance criteria:

- Include comparison table.
- Avoid claiming replacement of authentication.
- Identify suitable and unsuitable use cases.

### Issue: Add reverse proxy gateway mode

Labels: `area: middleware`, `type: implementation`

Body:

Add a standalone reverse proxy that protects upstream APIs without requiring application code changes.

Acceptance criteria:

- Configurable upstream target.
- Protected path matching.
- Challenge route.
- Proof verification before proxying.
- Docker example.
