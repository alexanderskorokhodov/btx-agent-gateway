# FastAPI Gateway Example

Minimal FastAPI API protected by BTX MatMul Service Challenges.

The example runs in mock mode by default. No BTX node is required unless `BTX_USE_MOCK=false`.

## Run

```bash
cd examples/fastapi-gateway
python -m venv .venv
. .venv/bin/activate
pip install -r requirements.txt
uvicorn app.main:app --reload --port 8000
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
curl -s http://localhost:8000/btx/challenge \
  -H 'content-type: application/json' \
  -d '{"subject":"agent:demo","action":"protected-demo"}'
```

Solve the returned matrices client-side and call the protected endpoint with `x-btx-proof`.

```bash
curl -s http://localhost:8000/protected/demo \
  -H "x-btx-proof: <base64url-json-proof>"
```

## BTX RPC Assumptions

Exact BTX service challenge RPC schemas may differ by node, adapter, or release. Keep `BTX_USE_MOCK=true` for local development, and read `docs/btx-rpc-assumptions.md` before connecting a live node.

## Replay Protection

`app/replay_store.py` is deliberately process-local. It is useful for showing the gateway control flow, but it is not production replay protection. A real gateway should use shared TTL state such as Redis or a database with unique constraints.
