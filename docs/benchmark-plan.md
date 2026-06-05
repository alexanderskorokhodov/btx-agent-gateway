# Benchmark Plan

## Purpose

This plan defines how to measure BTX MatMul Service Challenges as an API access-control layer for AI agents and other automated clients.

The benchmark should answer practical gateway questions:

- How much latency does the challenge flow add?
- How much compute does solving require on expected clients?
- How does the gateway behave when the BTX node is slow or unavailable?
- How does throughput change under concurrent agent traffic?
- How does the cost profile compare with classic rate limits?

The benchmark should not make token price, investment, or production-readiness claims.

## Test Topology

Use the same logical path as the repository architecture:

```text
AI Agent / Client -> Gateway -> BTX Node or Mock Adapter -> Protected API
```

Run separate profiles for:

- Local mock mode.
- Single BTX node or compatible adapter.
- Distributed gateway with shared redemption state, if implemented.
- Node degradation scenarios.

Keep each run reproducible:

- Record commit SHA.
- Record gateway config.
- Record BTX node or adapter version.
- Record hardware, CPU model, memory, OS, and container limits.
- Record network placement between client, gateway, node, and protected API.
- Record challenge difficulty parameters.

## What to Measure

### Challenge Issue Latency

Measure the time from client request to gateway response for challenge issuance.

Metrics:

- p50, p90, p95, p99 latency.
- Gateway processing time.
- BTX node request time.
- HTTP status distribution.
- Timeout count.

Notes:

- Measure `/btx/challenge` separately from protected endpoint latency.
- Split mock mode results from live node results.
- Track payload size as matrix dimensions change.

### Solve Latency

Measure the time the client spends solving the MatMul challenge.

Metrics:

- p50, p90, p95, p99 solve time.
- CPU time if available.
- Wall-clock time.
- Memory use.
- Battery or power impact for mobile or edge clients, if relevant.
- Failure rate by matrix size and modulus.

Client classes:

- Commodity laptop CPU.
- Server CPU.
- Container with CPU limits.
- AI-agent runtime environment.
- GPU or specialized hardware, if part of the threat model.

Report solve latency by client class. Averages alone are not enough because tail latency determines timeout behavior.

### Redeem Latency

Measure the time from protected request arrival to proof redemption decision.

Metrics:

- p50, p90, p95, p99 latency.
- BTX node redemption time.
- Gateway proof parsing time.
- Success rate.
- Invalid proof rate.
- Expired proof rate.
- Already redeemed or unknown challenge rate.
- Timeout count.

Notes:

- Test redemption both through `/btx/challenge/redeem` and through protected routes using `x-btx-proof`.
- Include concurrent redemption attempts for the same challenge to test replay behavior.

### End-to-End Protected Request Latency

Measure full client-perceived time:

```text
issue challenge + solve challenge + protected request + redeem proof + protected API response
```

Metrics:

- p50, p90, p95, p99 total latency.
- Percentage of requests completed within target SLO.
- Breakdown by issue, solve, redeem, and protected API handling.

### Error Rate

Track all failure categories separately:

- Missing proof.
- Malformed proof.
- Invalid proof.
- Expired challenge.
- Unknown challenge.
- Already redeemed challenge.
- BTX node timeout.
- BTX node 4xx.
- BTX node 5xx.
- Gateway internal error.
- Protected API error.

The benchmark should not collapse all failures into a single non-200 count. The mitigation differs by failure type.

### Node Downtime Behavior

Test gateway behavior when the BTX node or adapter is unavailable.

Scenarios:

- Node unreachable before challenge issuance.
- Node unreachable during proof redemption.
- Node returns 500.
- Node returns malformed JSON.
- Node responds slowly beyond timeout.
- Node intermittently fails under load.

Record:

- Whether the gateway fails open, fails closed, or degrades.
- Error codes returned to clients.
- Recovery time after node becomes healthy.
- Circuit breaker behavior, if implemented.
- Whether clients retry and amplify load.

For expensive protected APIs, verify that downtime does not silently bypass proof verification unless that policy is explicit.

### Throughput Under Concurrent Agents

Simulate concurrent clients requesting challenges, solving them, and calling protected endpoints.

Load profiles:

- Fixed concurrency: 1, 10, 50, 100, 500 agents.
- Ramp-up load.
- Burst load.
- Retry-heavy agent behavior.
- Mixed valid and invalid proofs.
- Mixed endpoint difficulty levels, if supported.

Metrics:

- Requests per second for challenge issuance.
- Requests per second for proof redemption.
- Protected requests accepted per second.
- Protected requests rejected per second.
- Gateway CPU and memory.
- BTX node CPU and memory.
- Queue depth or event loop delay.
- Timeout and retry rate.

Also test replay pressure:

- Multiple agents redeeming the same proof.
- Same agent replaying a proof after success.
- Proof replay across gateway instances.
- Proof replay after TTL expiry.

## Cost Comparison With Classic Rate Limits

Compare the challenge gate against classic controls such as API key quotas, IP rate limits, and token buckets.

Measure:

- Gateway CPU and memory cost per accepted request.
- BTX node cost per issued challenge.
- BTX node cost per redemption.
- Client compute time per accepted request.
- Additional network round trips.
- Rejection cost for abusive traffic.
- Operational cost of shared redemption state.
- Complexity cost: new dependencies, monitoring, incident paths, and failure policy.

Compare scenarios:

- Baseline API key plus rate limit only.
- BTX challenge plus existing rate limit.
- BTX challenge with higher difficulty for expensive endpoints.
- BTX node unavailable with fail-closed policy.
- BTX node unavailable with fail-open or degraded policy.

The comparison should be expressed in engineering terms: latency, infrastructure cost, abuse resistance, and operational complexity. Do not express it as token value or investment upside.

## Suggested Benchmark Procedure

1. Establish baseline protected API latency with no BTX challenge.
2. Run mock mode with small matrices to validate instrumentation.
3. Run live node or adapter mode with the lowest intended difficulty.
4. Increase difficulty until solve latency approaches the endpoint budget.
5. Run concurrent-agent tests at each difficulty level.
6. Run replay tests with single and distributed gateways.
7. Run node downtime and slow-node scenarios.
8. Compare results against classic rate-limit-only baseline.
9. Document the endpoint-specific fail policy and recommended difficulty.

## Reporting Template

For each benchmark run, record:

```text
Run ID:
Date:
Commit:
Gateway mode: mock | node
BTX node or adapter version:
Gateway instances:
Shared state: none | redis | node-level | other
Client profile:
Concurrency:
Challenge difficulty:
Challenge TTL:
Protected endpoint:
Failure policy:
```

Report:

- Challenge issue latency: p50, p90, p95, p99.
- Solve latency: p50, p90, p95, p99.
- Redeem latency: p50, p90, p95, p99.
- End-to-end latency: p50, p90, p95, p99.
- Error rate by category.
- Throughput under concurrency.
- Node downtime behavior.
- Replay test result.
- Cost comparison with baseline rate limiting.

## Acceptance Criteria for Further Evaluation

This project should only move from local experiment to controlled production evaluation if:

- Replay attempts are rejected consistently.
- Distributed gateways share redemption state or rely on node-level one-time redemption.
- Node failures produce the documented fail behavior.
- Challenge difficulty creates measurable cost without exceeding latency budgets.
- Error rates remain acceptable under expected concurrency.
- Monitoring distinguishes invalid clients from infrastructure failure.
- Existing authentication, authorization, and rate limits remain in place.
