import assert from "node:assert/strict";
import test from "node:test";

import { MockBtxRpcClient } from "../packages/btx-client-ts/dist/index.js";
import {
  createBtxChallengeMiddleware,
  createBtxChallengeRouter,
} from "../packages/challenge-middleware/dist/index.js";

test("MockBtxRpcClient issues, solves, and redeems a challenge once", async () => {
  const client = new MockBtxRpcClient();
  const challenge = await client.getMatmulServiceChallenge({
    domain: "test.local",
    ttlSeconds: 300,
    subject: "agent:test",
    action: "protected-demo",
  });
  const proof = await client.solveMatmulServiceChallenge({ challenge });

  const firstDecision = await client.redeemMatmulServiceProof(proof);
  const secondDecision = await client.redeemMatmulServiceProof(proof);

  assert.equal(challenge.algorithm, "matmul-v0");
  assert.equal(firstDecision.ok, true);
  assert.equal(secondDecision.ok, false);
  assert.equal(secondDecision.reason, "already-redeemed");
});

test("createBtxChallengeRouter exposes the standardized BTX routes", () => {
  const router = createBtxChallengeRouter({
    client: new MockBtxRpcClient(),
    domain: "test.local",
    ttlSeconds: 300,
  });
  const routes = router.stack
    .filter((layer) => layer.route)
    .map((layer) => ({
      path: layer.route.path,
      methods: Object.keys(layer.route.methods).sort(),
    }));

  assert.deepEqual(routes, [
    { path: "/health", methods: ["get"] },
    { path: "/challenge", methods: ["post"] },
    { path: "/challenge/redeem", methods: ["post"] },
  ]);
});

test("createBtxChallengeMiddleware accepts a valid mock proof", async () => {
  const client = new MockBtxRpcClient();
  const challenge = await client.getMatmulServiceChallenge({
    domain: "test.local",
    ttlSeconds: 300,
    action: "protected-demo",
  });
  const proof = await client.solveMatmulServiceChallenge({ challenge });
  const middleware = createBtxChallengeMiddleware({
    client,
    domain: "test.local",
    ttlSeconds: 300,
  });
  const req = {
    method: "GET",
    originalUrl: "/protected/demo",
    url: "/protected/demo",
    header(name) {
      return name.toLowerCase() === "x-btx-proof" ? encodeProofHeader(proof) : undefined;
    },
  };
  const res = makeResponse();
  let nextCalled = false;

  await middleware(req, res, () => {
    nextCalled = true;
  });

  assert.equal(nextCalled, true);
  assert.equal(res.statusCode, 200);
  assert.equal(res.locals.btx.decision.ok, true);
});

function makeResponse() {
  return {
    locals: {},
    statusCode: 200,
    body: undefined,
    status(code) {
      this.statusCode = code;
      return this;
    },
    json(payload) {
      this.body = payload;
      return this;
    },
  };
}

function encodeProofHeader(proof) {
  return Buffer.from(JSON.stringify(proof), "utf8").toString("base64url");
}
