# Risk Notes

## Status

`btx-agent-gateway` is an experimental, unofficial toolkit. It is useful for testing the engineering shape of BTX MatMul Service Challenges as an API gate, but it should not be treated as audited security infrastructure.

Do not rely on this pattern for critical systems without independent protocol review, gateway security review, replay testing, abuse testing, and live node compatibility testing.

## Experimental Network Risk

BTX service challenge behavior, node availability, RPC shape, economics, and operational norms may change. Integrations should assume that network behavior is unstable until proven otherwise by long-running tests against the exact node software and deployment model being used.

Mitigation direction:

- Keep BTX-specific code isolated behind an adapter.
- Version the node-facing contract.
- Test against the target BTX node before changing gateway policy.
- Keep a rollback path to conventional access controls.

## Young Protocol Risk

MatMul service challenges may not yet have the same maturity as established authentication, authorization, or anti-abuse systems. Edge cases around challenge generation, proof verification, difficulty tuning, replay handling, and distributed redemption may still be undefined or under-tested.

Mitigation direction:

- Treat challenge verification as an additional friction layer, not identity.
- Keep API keys, OAuth/OIDC, mTLS, request signing, tenant authorization, and rate limits where they are already required.
- Avoid critical dependency on undocumented protocol behavior.

## RPC and Node Availability Risk

The gateway depends on BTX challenge issuance and proof redemption. If the node is down, slow, partitioned, or returning malformed responses, protected requests may fail or bypass policy depending on the chosen failure mode.

Mitigation direction:

- Set short, explicit timeout budgets.
- Use circuit breakers for repeated node failures.
- Monitor node latency and error rates.
- Define fail-closed, fail-open, or degraded behavior per endpoint.
- Prefer fail-closed for expensive or abuse-sensitive endpoints.

## Challenge Latency Overhead

Each successful protected request requires at least one challenge issuance path and one proof redemption path, plus local solve time. This adds latency and can increase retry pressure from AI agents and automation frameworks.

Mitigation direction:

- Measure issue, solve, and redeem latency separately.
- Tune difficulty per endpoint and client class.
- Avoid making challenges so expensive that legitimate clients time out.
- Return clear machine-readable error codes so agents do not retry blindly.

## Replay Risks

A valid proof can become a reusable bearer token if replay protection is weak. Replay risk is higher when gateways run across multiple processes, nodes, or regions without shared state.

Mitigation direction:

- Use unique challenge IDs.
- Use short TTLs.
- Mark challenges as spent on successful redemption.
- Bind proofs to subject, action, endpoint, method, and possibly request body hash.
- Reject unknown, expired, malformed, and already redeemed proofs.
- Make redemption idempotent only if the semantics are explicit and safe.

## Shared State Requirement for Distributed Gateways

The local mock implementation stores challenge state in process memory. That is only valid for a single local process. In a distributed gateway, each instance must agree on whether a challenge exists and whether it has already been redeemed.

Mitigation direction:

- Prefer node-level redemption guarantees when available.
- Otherwise use shared state such as Redis or another strongly consistent store for spent challenge IDs.
- Define TTL cleanup for challenge and redemption records.
- Test concurrent redemption attempts against multiple gateway instances.
- Avoid multi-region acceptance unless redemption state is globally consistent or region-partitioned.

## Cost Mismatch Risk

The intended control is real compute cost. If the challenge is too cheap, it will not materially slow abuse. If it is too expensive, it will harm legitimate clients and may increase infrastructure load through retries.

Mitigation direction:

- Benchmark across CPUs, GPUs, and expected agent runtimes.
- Track solve latency percentiles rather than averages only.
- Tune difficulty by action risk and endpoint cost.
- Keep conventional rate limits in place.

## Solver Outsourcing and Parallelism

Attackers can distribute challenge solving, use specialized hardware, or outsource solving. Compute-bound challenges add marginal cost, but they do not prove identity or intent.

Mitigation direction:

- Combine challenges with identity, quotas, reputation, and anomaly detection.
- Watch for high issuance volume with low protected-request completion.
- Treat challenge cost as friction, not a complete anti-abuse strategy.

## Metadata and Privacy Risk

Challenge requests may include subject, action, tenant, endpoint, or agent metadata. If logged carelessly, that data can expose customer behavior or sensitive system details.

Mitigation direction:

- Keep metadata minimal.
- Do not include prompts, secrets, tokens, or tenant data in challenge metadata.
- Avoid logging full proof payloads.
- Apply retention and access controls to gateway logs.

## False Confidence Risk

A valid MatMul proof only shows that someone computed the expected result for a challenge. It does not show that the caller is authorized, trusted, human, solvent, compliant, or safe.

Do not use BTX challenges as a standalone substitute for:

- API keys.
- OAuth or OIDC.
- mTLS.
- Tenant authorization.
- Request signing.
- Rate limiting.
- Abuse monitoring.
- Billing and quota enforcement.

## Critical Systems Warning

Do not rely on this toolkit for critical systems without audit. Critical systems include payment flows, account access, privileged administration, production trading, custody, healthcare, safety systems, and other workflows where bypass, outage, or false rejection can cause material harm.

Required preconditions for serious production evaluation:

- Independent security review.
- Threat model covering replay, concurrency, solver outsourcing, and node failure.
- Load test against expected agent traffic.
- Live node compatibility test.
- Incident response plan.
- Explicit fail policy per endpoint.

## No Investment Claims

This repository does not make investment claims. It does not evaluate token price, token value, expected returns, market demand, or economic upside. References to BTX are limited to the technical service challenge concept and integration testing.

Use neutral project language:

```text
This is an unofficial research toolkit for experimenting with BTX MatMul Service Challenges as an API access-control primitive. It is not affiliated with BTX maintainers, does not promote a token, and should not be treated as production security infrastructure without independent review.
```
