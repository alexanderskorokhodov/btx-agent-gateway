# Express API Gateway Example

Minimal Express API protected by BTX MatMul Service Challenge middleware.

The example runs in mock mode by default. No BTX node is required unless `BTX_USE_MOCK=false`.

## Run

```bash
pnpm install
pnpm --filter @btx-agent-gateway/express-api-gateway dev
```

## Endpoints

- `GET /health`
- `GET /btx/health`
- `POST /btx/challenge`
- `POST /btx/challenge/redeem`
- `GET /protected/demo`

Machine-readable route spec: [../openapi.yaml](../openapi.yaml)

## Local Flow

Request a challenge:

```bash
curl -s http://localhost:3000/btx/challenge \
  -H 'content-type: application/json' \
  -d '{"subject":"agent:demo","action":"protected-demo"}'
```

Solve the returned matrices client-side and call the protected endpoint with `x-btx-proof`.

```bash
curl -s http://localhost:3000/protected/demo \
  -H "x-btx-proof: <base64url-json-proof>"
```

The mock client is for local development only. A live integration should use a reviewed BTX node or compatible adapter and keep conventional authentication, authorization, and rate limits in place.
