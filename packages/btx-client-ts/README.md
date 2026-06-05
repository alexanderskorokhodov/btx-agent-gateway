# @btx-agent-gateway/btx-client-ts

TypeScript client adapters for experimental BTX MatMul Service Challenges.

The package exposes:

- `BtxRpcClient`: JSON-RPC adapter for a BTX node or compatible gateway.
- `MockBtxRpcClient`: in-memory MatMul challenge client for local development.

This package does not define a BTX protocol standard. It provides a stable gateway-facing contract while the node-facing JSON-RPC method names and parameter shape remain configurable.

## Example

```ts
import { BtxRpcClient } from "@btx-agent-gateway/btx-client-ts";

const client = new BtxRpcClient({
  rpcUrl: "http://127.0.0.1:8332",
  rpcUser: process.env.BTX_RPC_USER,
  rpcPassword: process.env.BTX_RPC_PASSWORD,
});

const challenge = await client.getMatmulServiceChallenge({
  domain: "api.example.local",
  ttlSeconds: 300,
  subject: "agent:demo",
  action: "protected-demo",
});

const decision = await client.redeemMatmulServiceProof({
  challengeId: challenge.challengeId,
  domain: challenge.domain,
  result: [[19, 22], [43, 50]],
});
```

## Local Mock

```ts
import { MockBtxRpcClient } from "@btx-agent-gateway/btx-client-ts";

const client = new MockBtxRpcClient();
const challenge = await client.getMatmulServiceChallenge({
  domain: "api.example.local",
  ttlSeconds: 300,
});
const proof = await client.solveMatmulServiceChallenge({ challenge });
const decision = await client.redeemMatmulServiceProof(proof);
```
