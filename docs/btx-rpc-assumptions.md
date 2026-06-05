# BTX RPC Assumptions

This repository does not define a BTX protocol standard. It provides a small gateway-facing contract and adapts it to assumed JSON-RPC methods through `BtxRpcClient`.

Use `BTX_USE_MOCK=true` for local development. Set `BTX_USE_MOCK=false` only after you have a BTX node or compatible adapter that exposes the required MatMul Service Challenge operations.

## Gateway-Facing Contract

The TypeScript middleware expects a client with these methods:

```ts
getMatmulServiceChallenge(request)
verifyMatmulServiceProof(proof)
redeemMatmulServiceProof(proof)
getDifficultyHealth(params)
```

`BtxRpcClient` implements that contract over JSON-RPC. `MockBtxRpcClient` implements the same contract in memory for local development.

## Default JSON-RPC Methods

`BtxRpcClient` assumes these default JSON-RPC method names:

```text
getMatmulServiceChallenge
solveMatmulServiceChallenge
verifyMatmulServiceProof
redeemMatmulServiceProof
getDifficultyHealth
```

If a node or adapter uses different names, pass `methodNames` to `BtxRpcClient`.

## Parameter Shape

By default, `BtxRpcClient` sends a single object inside the JSON-RPC `params` array:

```json
{
  "jsonrpc": "2.0",
  "id": 1,
  "method": "getMatmulServiceChallenge",
  "params": [
    {
      "domain": "btx-agent-gateway.local",
      "ttlSeconds": 300,
      "subject": "agent:demo",
      "action": "protected-demo"
    }
  ]
}
```

If a node expects named object params instead, set `paramsMode: "named-object"`.

## Response Normalization

The client accepts common response envelope variants. For challenges, it looks for the challenge object directly or under:

```text
challenge
serviceChallenge
matmulChallenge
```

For proof decisions, it looks for the decision directly or under:

```text
verification
redemption
decision
proof
```

This flexibility is for integration testing only. For serious evaluation, pin and document the exact node or adapter version being tested.

## Authentication and Timeouts

`BtxRpcClient` supports optional JSON-RPC basic auth through `BTX_RPC_USER` and `BTX_RPC_PASSWORD`. It also uses an explicit request timeout through `BTX_RPC_TIMEOUT_MS`.

Do not treat transport success as proof success. The gateway decision must come from the normalized proof decision `ok` field.

## Production Evaluation Warning

This repository is not audited security infrastructure. Before using a live node with valuable traffic, independently verify challenge uniqueness, proof redemption semantics, replay behavior, failure modes, and response schemas for the exact BTX node or adapter version in use.
