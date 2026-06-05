import { spawn, type ChildProcessWithoutNullStreams } from "node:child_process";
import { once } from "node:events";
import { createServer as createNetServer } from "node:net";
import { dirname, resolve } from "node:path";
import { performance } from "node:perf_hooks";
import { fileURLToPath } from "node:url";
import { MockBtxRpcClient, type MatmulServiceChallenge, type MatmulServiceProof } from "../packages/btx-client-ts/src/index.js";

const iterations = readPositiveIntegerEnv("BENCHMARK_ITERATIONS", 20);
const warmupIterations = readPositiveIntegerEnv("BENCHMARK_WARMUP", 5);
const domain = readOptionalEnv("BTX_CHALLENGE_DOMAIN") ?? "benchmark.local";
const ttlSeconds = readPositiveIntegerEnv("BTX_CHALLENGE_TTL_SECONDS", 300);
const matrixSize = readPositiveIntegerEnv("BTX_MOCK_MATRIX_SIZE", 2);
const modulus = readPositiveIntegerEnv("BTX_MOCK_MODULUS", 997);
const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), "..");

await main();

async function main(): Promise<void> {
  const client = new MockBtxRpcClient({
    matrixSize,
    modulus,
  });
  const port = await reservePort();
  const baseUrl = `http://127.0.0.1:${port}`;
  const { child, logs } = startGatewayProcess(repoRoot, port);

  try {
    await waitForGatewayReady(baseUrl, child, logs);
    await warmup(baseUrl, client, warmupIterations);

    const issueSamples = await measureSeries(iterations, async () => {
      const started = performance.now();
      const response = await fetch(`${baseUrl}/btx/challenge`, {
        method: "POST",
        headers: {
          "content-type": "application/json",
        },
        body: JSON.stringify({
          subject: "benchmark:mock",
          action: "protected-demo",
        }),
      });
      await assertOk(response, "challenge issue");
      await response.json();
      return performance.now() - started;
    });

    const redeemSamples = await measureSeries(iterations, async () => {
      const challenge = await issueChallenge(baseUrl);
      const proof = await client.solveMatmulServiceChallenge({ challenge });
      const started = performance.now();
      const response = await fetch(`${baseUrl}/btx/challenge/redeem`, {
        method: "POST",
        headers: {
          "content-type": "application/json",
        },
        body: JSON.stringify(proof),
      });
      await assertOk(response, "challenge redeem");
      await response.json();
      return performance.now() - started;
    });

    const protectedSamples = await measureSeries(iterations, async () => {
      const challenge = await issueChallenge(baseUrl);
      const proof = await client.solveMatmulServiceChallenge({ challenge });
      const started = performance.now();
      const response = await fetch(`${baseUrl}/protected/demo`, {
        headers: {
          "x-btx-proof": encodeProofHeader(proof),
        },
      });
      await assertOk(response, "protected request");
      await response.json();
      return performance.now() - started;
    });

    const summary = {
      baseUrl,
      iterations,
      warmupIterations,
      samples: {
        challengeIssue: summarize(issueSamples),
        proofRedeem: summarize(redeemSamples),
        protectedRequest: summarize(protectedSamples),
      },
    };

    console.table([
      {
        step: "challenge issue",
        ...summary.samples.challengeIssue,
      },
      {
        step: "proof redeem",
        ...summary.samples.proofRedeem,
      },
      {
        step: "protected request",
        ...summary.samples.protectedRequest,
      },
    ]);
    console.log(JSON.stringify(summary, null, 2));
  } finally {
    await stopGatewayProcess(child);
  }
}

function startGatewayProcess(
  cwd: string,
  port: number,
): {
  child: ChildProcessWithoutNullStreams;
  logs: { stdout: string; stderr: string };
} {
  const child = spawn("pnpm", ["--filter", "@btx-agent-gateway/express-api-gateway", "dev"], {
    cwd,
    env: {
      ...process.env,
      PORT: String(port),
      BTX_USE_MOCK: "true",
      BTX_CHALLENGE_DOMAIN: domain,
      BTX_CHALLENGE_TTL_SECONDS: String(ttlSeconds),
      BTX_MOCK_MATRIX_SIZE: String(matrixSize),
      BTX_MOCK_MODULUS: String(modulus),
    },
    stdio: ["ignore", "pipe", "pipe"],
  });

  if (!child.stdout || !child.stderr) {
    throw new Error("Failed to start the benchmark server process");
  }

  const logs = {
    stdout: "",
    stderr: "",
  };

  child.stdout.on("data", (chunk) => {
    logs.stdout += chunk.toString("utf8");
  });
  child.stderr.on("data", (chunk) => {
    logs.stderr += chunk.toString("utf8");
  });

  return { child, logs };
}

async function waitForGatewayReady(
  baseUrl: string,
  child: ChildProcessWithoutNullStreams,
  logs: { stdout: string; stderr: string },
): Promise<void> {
  let spawnError: Error | null = null;
  child.once("error", (error) => {
    spawnError = error;
  });

  const deadline = performance.now() + 30_000;

  while (performance.now() < deadline) {
    if (spawnError) {
      throw augmentWithLogs(spawnError, logs);
    }

    if (child.exitCode !== null || child.signalCode !== null) {
      throw new Error(formatProcessFailure("benchmark server exited before it became ready", child, logs));
    }

    try {
      const response = await fetch(`${baseUrl}/health`);

      if (response.ok) {
        await response.json();
        return;
      }
    } catch {
      // The server is not ready yet.
    }

    await sleep(250);
  }

  throw new Error(formatProcessFailure("benchmark server did not become ready in time", child, logs));
}

async function stopGatewayProcess(child: ChildProcessWithoutNullStreams): Promise<void> {
  if (child.exitCode !== null || child.signalCode !== null) {
    return;
  }

  child.kill("SIGTERM");

  const exitPromise = once(child, "exit");
  const timeoutPromise = sleep(5_000).then(async () => {
    if (child.exitCode === null && child.signalCode === null) {
      child.kill("SIGKILL");
    }
    await once(child, "exit");
  });

  await Promise.race([exitPromise, timeoutPromise]);
}

async function warmup(baseUrl: string, client: MockBtxRpcClient, count: number): Promise<void> {
  for (let index = 0; index < count; index += 1) {
    await issueChallenge(baseUrl);

    const redeemChallenge = await issueChallenge(baseUrl);
    const redeemProof = await client.solveMatmulServiceChallenge({ challenge: redeemChallenge });
    const redeemResponse = await fetch(`${baseUrl}/btx/challenge/redeem`, {
      method: "POST",
      headers: {
        "content-type": "application/json",
      },
      body: JSON.stringify(redeemProof),
    });
    await assertOk(redeemResponse, "warmup redeem");
    await redeemResponse.json();

    const protectedChallenge = await issueChallenge(baseUrl);
    const protectedProof = await client.solveMatmulServiceChallenge({ challenge: protectedChallenge });
    const protectedResponse = await fetch(`${baseUrl}/protected/demo`, {
      headers: {
        "x-btx-proof": encodeProofHeader(protectedProof),
      },
    });
    await assertOk(protectedResponse, "warmup protected request");
    await protectedResponse.json();
  }
}

async function issueChallenge(baseUrl: string): Promise<MatmulServiceChallenge> {
  const response = await fetch(`${baseUrl}/btx/challenge`, {
    method: "POST",
    headers: {
      "content-type": "application/json",
    },
    body: JSON.stringify({
      subject: "benchmark:mock",
      action: "protected-demo",
    }),
  });
  await assertOk(response, "challenge issue");
  return (await response.json()) as MatmulServiceChallenge;
}

async function assertOk(response: Response, label: string): Promise<void> {
  if (response.ok) {
    return;
  }

  const body = await response.text();
  throw new Error(`${label} failed with HTTP ${response.status}: ${body}`);
}

async function measureSeries(count: number, fn: () => Promise<number>): Promise<number[]> {
  const samples: number[] = [];

  for (let index = 0; index < count; index += 1) {
    samples.push(await fn());
  }

  return samples;
}

function summarize(samples: number[]): {
  count: number;
  avgMs: number;
  p50Ms: number;
  p95Ms: number;
  minMs: number;
  maxMs: number;
} {
  const sorted = [...samples].sort((left, right) => left - right);
  const total = samples.reduce((sum, value) => sum + value, 0);

  return {
    count: samples.length,
    avgMs: roundToTwo(total / samples.length),
    p50Ms: percentile(sorted, 0.5),
    p95Ms: percentile(sorted, 0.95),
    minMs: roundToTwo(sorted[0] ?? 0),
    maxMs: roundToTwo(sorted[sorted.length - 1] ?? 0),
  };
}

function percentile(sortedSamples: number[], ratio: number): number {
  if (sortedSamples.length === 0) {
    return 0;
  }

  const index = Math.min(sortedSamples.length - 1, Math.max(0, Math.ceil(sortedSamples.length * ratio) - 1));
  return roundToTwo(sortedSamples[index] ?? 0);
}

function roundToTwo(value: number): number {
  return Math.round(value * 100) / 100;
}

function encodeProofHeader(proof: MatmulServiceProof): string {
  return Buffer.from(JSON.stringify(proof), "utf8").toString("base64url");
}

async function reservePort(): Promise<number> {
  const server = createNetServer();

  await new Promise<void>((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", resolve);
  });

  const address = server.address();

  if (!address || typeof address === "string") {
    throw new Error("Failed to reserve a benchmark port");
  }

  const port = address.port;

  await new Promise<void>((resolve, reject) => {
    server.close((error) => {
      if (error) {
        reject(error);
        return;
      }

      resolve();
    });
  });

  return port;
}

async function sleep(ms: number): Promise<void> {
  await new Promise<void>((resolve) => {
    setTimeout(resolve, ms);
  });
}

function augmentWithLogs(error: Error, logs: { stdout: string; stderr: string }): Error {
  const details = formatLogs(logs);
  error.message = `${error.message}\n${details}`;
  return error;
}

function formatProcessFailure(message: string, child: ChildProcessWithoutNullStreams, logs: { stdout: string; stderr: string }): string {
  const exitPart =
    child.exitCode !== null
      ? `exitCode=${child.exitCode}`
      : child.signalCode !== null
        ? `signal=${child.signalCode}`
        : "still-running";

  return `${message} (${exitPart})\n${formatLogs(logs)}`;
}

function formatLogs(logs: { stdout: string; stderr: string }): string {
  const stdout = logs.stdout.trim();
  const stderr = logs.stderr.trim();

  return [`stdout:\n${stdout || "<empty>"}`, `stderr:\n${stderr || "<empty>"}`].join("\n");
}

function readOptionalEnv(name: string): string | undefined {
  const value = process.env[name];
  return value && value.trim().length > 0 ? value : undefined;
}

function readPositiveIntegerEnv(name: string, fallback: number): number {
  const raw = process.env[name];

  if (!raw || raw.trim().length === 0) {
    return fallback;
  }

  const value = Number(raw);

  if (!Number.isInteger(value) || value <= 0) {
    throw new Error(`${name} must be a positive integer`);
  }

  return value;
}
