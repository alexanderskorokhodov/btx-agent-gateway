import express, { type ErrorRequestHandler } from "express";
import { BtxRpcClient, MockBtxRpcClient } from "../../../packages/btx-client-ts/src/index.js";
import {
  createBtxChallengeMiddleware,
  createBtxChallengeRouter,
  type BtxChallengeOptions,
} from "../../../packages/challenge-middleware/src/index.js";

const app = express();
const port = readPort();
const challengeOptions = createChallengeOptions();

app.use(express.json({ limit: "64kb" }));

app.get("/health", (_req, res) => {
  res.json({
    ok: true,
    service: "express-api-gateway",
    btxMode: readUseMock() ? "mock" : "rpc",
    btxChallengeDomain: challengeOptions.domain,
    btxChallengeTtlSeconds: challengeOptions.ttlSeconds,
  });
});

app.use("/btx", createBtxChallengeRouter(challengeOptions));

app.get("/protected/demo", createBtxChallengeMiddleware(challengeOptions), (_req, res) => {
  res.json({
    ok: true,
    message: "BTX proof accepted",
    acceptedAt: new Date().toISOString(),
    btx: res.locals.btx,
  });
});

const errorHandler: ErrorRequestHandler = (error, _req, res, _next) => {
  res.status(500).json({
    ok: false,
    code: "INTERNAL_ERROR",
    message: error instanceof Error ? error.message : "Unexpected error",
  });
};

app.use(errorHandler);

app.listen(port, () => {
  console.log(`Express BTX gateway listening on http://localhost:${port}`);
});

function createChallengeOptions(): BtxChallengeOptions {
  const domain = readOptionalEnv("BTX_CHALLENGE_DOMAIN") ?? "express-api-gateway.local";
  const ttlSeconds = readPositiveIntegerEnv("BTX_CHALLENGE_TTL_SECONDS", 300);
  const client = readUseMock() ? createMockClient() : createRpcClient();

  return {
    client,
    domain,
    ttlSeconds,
    defaultAction: "protected-demo",
    validation: {
      maxProofHeaderBytes: 8_192,
      maxMatrixRows: 128,
      maxMatrixColumns: 128,
    },
    // No private keys are read or handled by this gateway. Production use still
    // needs durable replay protection, authn/authz, rate limits, metrics, and a
    // reviewed failure policy around BTX node outages.
  };
}

function createMockClient(): MockBtxRpcClient {
  return new MockBtxRpcClient({
    matrixSize: readPositiveIntegerEnv("BTX_MOCK_MATRIX_SIZE", 2),
    modulus: readPositiveIntegerEnv("BTX_MOCK_MODULUS", 997),
  });
}

function createRpcClient(): BtxRpcClient {
  const rpcUrl = readRequiredEnv("BTX_RPC_URL");
  const rpcUser = readOptionalEnv("BTX_RPC_USER");
  const rpcPassword = readOptionalEnv("BTX_RPC_PASSWORD");
  const timeoutMs = readPositiveIntegerEnv("BTX_RPC_TIMEOUT_MS", 5_000);

  if ((rpcUser && !rpcPassword) || (!rpcUser && rpcPassword)) {
    throw new Error("BTX_RPC_USER and BTX_RPC_PASSWORD must be provided together");
  }

  return new BtxRpcClient({
    rpcUrl,
    rpcUser,
    rpcPassword,
    timeoutMs,
    // Assumption: BTX-compatible JSON-RPC accepts a single request object in
    // the params array. Override BtxRpcClient options in production if your
    // node expects named params or different method names.
    paramsMode: "single-object-array",
  });
}

function readUseMock(): boolean {
  return process.env.BTX_USE_MOCK !== "false";
}

function readRequiredEnv(name: string): string {
  const value = process.env[name];

  if (!value || value.trim().length === 0) {
    throw new Error(`${name} is required`);
  }

  return value;
}

function readOptionalEnv(name: string): string | undefined {
  const value = process.env[name];
  return value && value.trim().length > 0 ? value : undefined;
}

function readPositiveIntegerEnv(name: string, fallback?: number): number {
  const raw = process.env[name];

  if ((!raw || raw.trim().length === 0) && fallback !== undefined) {
    return fallback;
  }

  if (!raw) {
    throw new Error(`${name} is required`);
  }

  const value = Number(raw);

  if (!Number.isInteger(value) || value <= 0) {
    throw new Error(`${name} must be a positive integer`);
  }

  return value;
}

function readPort(): number {
  return readPositiveIntegerEnv("PORT", 3000);
}
