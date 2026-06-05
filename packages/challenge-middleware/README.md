# @btx-agent-gateway/challenge-middleware

Express middleware and router for experimental BTX MatMul Service Challenge protected endpoints.

The package exposes:

- `createBtxChallengeRouter`: routes for `/health`, `/challenge`, and `/challenge/redeem` when mounted under `/btx`.
- `createBtxChallengeMiddleware`: middleware that redeems a proof before allowing a route handler to run.

## Example

```ts
import express from "express";
import { MockBtxRpcClient } from "@btx-agent-gateway/btx-client-ts";
import {
  createBtxChallengeMiddleware,
  createBtxChallengeRouter,
} from "@btx-agent-gateway/challenge-middleware";

const app = express();
const client = new MockBtxRpcClient();
const btxOptions = {
  client,
  domain: "express-api-gateway.local",
  ttlSeconds: 300,
  defaultAction: "protected-demo",
};

app.use(express.json({ limit: "64kb" }));
app.use("/btx", createBtxChallengeRouter(btxOptions));
app.get("/protected/demo", createBtxChallengeMiddleware(btxOptions), (_req, res) => {
  res.json({ ok: true, btx: res.locals.btx });
});
```
