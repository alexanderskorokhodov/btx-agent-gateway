# Integration Guide

## Overview

`btx-agent-gateway` demonstrates an experimental compute challenge gate in front of API endpoints. The examples default to `BTX_USE_MOCK=true`, which uses local in-memory MatMul challenges and does not require a live BTX node.

Set `BTX_USE_MOCK=false` only after confirming that a BTX node or compatible adapter matches the assumptions in [BTX RPC assumptions](btx-rpc-assumptions.md).

## Standard Routes

Both examples expose:

```text
GET  /health
GET  /btx/health
POST /btx/challenge
POST /btx/challenge/redeem
GET  /protected/demo
```

Protected routes expect proof in the `x-btx-proof` header as base64url-encoded JSON.

See [examples/openapi.yaml](../examples/openapi.yaml) for a machine-readable summary of the standard routes.

## Run the Express Example

From the repository root:

```bash
pnpm install
pnpm dev:express
```

Health check:

```bash
curl -s http://localhost:3000/health
```

Issue a challenge:

```bash
curl -s http://localhost:3000/btx/challenge \
  -H 'content-type: application/json' \
  -d '{"subject":"agent:demo","action":"protected-demo"}'
```

The client must solve the returned matrices locally, then send proof to:

```text
GET /protected/demo
x-btx-proof: <base64url-json-proof>
```

## Run the FastAPI Example

From `examples/fastapi-gateway`:

```bash
python -m venv .venv
. .venv/bin/activate
pip install -r requirements.txt
uvicorn app.main:app --reload --port 8000
```

Health check:

```bash
curl -s http://localhost:8000/health
```

Issue a challenge:

```bash
curl -s http://localhost:8000/btx/challenge \
  -H 'content-type: application/json' \
  -d '{"subject":"agent:demo","action":"protected-demo"}'
```

## TypeScript API

The public TypeScript API is:

```ts
import { BtxRpcClient, MockBtxRpcClient } from "@btx-agent-gateway/btx-client-ts";
import {
  createBtxChallengeMiddleware,
  createBtxChallengeRouter,
} from "@btx-agent-gateway/challenge-middleware";
```

Express example:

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

## Live RPC Mode

Use these variables when `BTX_USE_MOCK=false`:

```dotenv
BTX_USE_MOCK=false
BTX_RPC_URL=http://127.0.0.1:8332
BTX_RPC_USER=
BTX_RPC_PASSWORD=
BTX_RPC_TIMEOUT_MS=5000
BTX_CHALLENGE_DOMAIN=btx-agent-gateway.local
BTX_CHALLENGE_TTL_SECONDS=300
```

The gateway controls `domain` and `ttlSeconds`; clients cannot choose a weaker challenge scope.

## Production Changes

Before using this pattern for valuable traffic, change or verify these areas:

- Confirm the exact BTX RPC contract and node or adapter version.
- Bind challenges to subject, action, endpoint, method, and optionally request body hash.
- Use short TTLs and one-time redemption.
- Store spent challenge IDs in shared, strongly consistent state if the BTX node does not enforce this.
- Rate limit challenge issuance separately from protected requests.
- Keep conventional authentication and authorization in front of tenant or account data.
- Add request body limits and proof header size limits.
- Add node retry limits, circuit breakers, metrics, and structured logs.
- Define fail-open, fail-closed, or degraded behavior per endpoint.
- Run security review and abuse testing before handling critical systems.

This repository is a starting point for integration testing, not a production security boundary by itself.
