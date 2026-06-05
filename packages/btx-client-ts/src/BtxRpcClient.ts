import type {
  BtxRpcClientOptions,
  BtxRpcMethodNames,
  DifficultyHealth,
  GetDifficultyHealthParams,
  GetMatmulServiceChallengeParams,
  JsonObject,
  JsonRpcErrorPayload,
  JsonRpcRequest,
  JsonRpcResponse,
  JsonValue,
  MatmulServiceChallenge,
  MatmulServiceProof,
  MatmulServiceProofDecision,
  RedeemMatmulServiceProofParams,
  RpcParamsMode,
  SolveMatmulServiceChallengeParams,
  VerifyMatmulServiceProofParams,
} from "./types.js";

const DEFAULT_TIMEOUT_MS = 5_000;

export const DEFAULT_BTX_RPC_METHOD_NAMES: BtxRpcMethodNames = {
  // Assumption: a compatible BTX node exposes camelCase JSON-RPC method names
  // matching this client wrapper. If your node uses Bitcoin-style lowercase
  // names, override these through BtxRpcClientOptions.methodNames.
  getMatmulServiceChallenge: "getMatmulServiceChallenge",
  solveMatmulServiceChallenge: "solveMatmulServiceChallenge",
  verifyMatmulServiceProof: "verifyMatmulServiceProof",
  redeemMatmulServiceProof: "redeemMatmulServiceProof",
  getDifficultyHealth: "getDifficultyHealth",
};

export class BtxRpcClientError extends Error {
  readonly status?: number;
  readonly code?: number;
  readonly rpcError?: JsonRpcErrorPayload;
  readonly payload?: unknown;

  constructor(
    message: string,
    options: { status?: number; code?: number; rpcError?: JsonRpcErrorPayload; payload?: unknown } = {},
  ) {
    super(message);
    this.name = "BtxRpcClientError";
    this.status = options.status;
    this.code = options.code;
    this.rpcError = options.rpcError;
    this.payload = options.payload;
  }
}

export class BtxRpcClient {
  private readonly rpcUrl: string;
  private readonly rpcUser?: string;
  private readonly rpcPassword?: string;
  private readonly timeoutMs: number;
  private readonly headers: Record<string, string>;
  private readonly fetchImpl: typeof fetch;
  private readonly methodNames: BtxRpcMethodNames;
  private readonly paramsMode: RpcParamsMode;
  private requestId = 0;

  constructor(options: BtxRpcClientOptions) {
    assertNonEmptyString(options.rpcUrl, "rpcUrl");
    validateRpcUrl(options.rpcUrl);

    if ((options.rpcUser && !options.rpcPassword) || (!options.rpcUser && options.rpcPassword)) {
      throw new BtxRpcClientError("BTX RPC basic auth requires both rpcUser and rpcPassword");
    }

    if (options.timeoutMs !== undefined && (!Number.isInteger(options.timeoutMs) || options.timeoutMs <= 0)) {
      throw new BtxRpcClientError("timeoutMs must be a positive integer");
    }

    const fetchImpl = options.fetchImpl ?? globalThis.fetch;

    if (typeof fetchImpl !== "function") {
      throw new BtxRpcClientError("No fetch implementation is available");
    }

    this.rpcUrl = options.rpcUrl;
    this.rpcUser = options.rpcUser;
    this.rpcPassword = options.rpcPassword;
    this.timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS;
    this.headers = options.headers ?? {};
    this.fetchImpl = fetchImpl;
    this.methodNames = { ...DEFAULT_BTX_RPC_METHOD_NAMES, ...(options.methodNames ?? {}) };
    this.paramsMode = options.paramsMode ?? "single-object-array";
  }

  async getMatmulServiceChallenge(
    params: GetMatmulServiceChallengeParams,
  ): Promise<MatmulServiceChallenge> {
    validateChallengeRequest(params);
    const result = await this.callMethod<unknown>("getMatmulServiceChallenge", params);
    return normalizeChallenge(result, params);
  }

  async solveMatmulServiceChallenge(
    params: SolveMatmulServiceChallengeParams,
  ): Promise<MatmulServiceProof> {
    if (!params.challengeId && !params.challenge) {
      throw new BtxRpcClientError("solveMatmulServiceChallenge requires challengeId or challenge");
    }

    const result = await this.callMethod<unknown>("solveMatmulServiceChallenge", params);
    return normalizeProof(result, params.challengeId);
  }

  async verifyMatmulServiceProof(
    params: VerifyMatmulServiceProofParams,
  ): Promise<MatmulServiceProofDecision> {
    validateProof(params);
    const result = await this.callMethod<unknown>("verifyMatmulServiceProof", params);
    return normalizeProofDecision(result, params.challengeId);
  }

  async redeemMatmulServiceProof(
    params: RedeemMatmulServiceProofParams,
  ): Promise<MatmulServiceProofDecision> {
    validateProof(params);
    const result = await this.callMethod<unknown>("redeemMatmulServiceProof", params);
    return normalizeProofDecision(result, params.challengeId);
  }

  async getDifficultyHealth(params: GetDifficultyHealthParams = {}): Promise<DifficultyHealth> {
    const result = await this.callMethod<unknown>("getDifficultyHealth", params);
    return normalizeDifficultyHealth(result);
  }

  async call<T = unknown>(method: string, params?: object | unknown[]): Promise<T> {
    assertNonEmptyString(method, "method");
    return this.postJsonRpc<T>(method, this.formatParams(params));
  }

  private callMethod<T>(methodKey: keyof BtxRpcMethodNames, params?: object): Promise<T> {
    return this.call<T>(this.methodNames[methodKey], params);
  }

  private formatParams(params: object | unknown[] | undefined): object | unknown[] {
    if (params === undefined) {
      return this.paramsMode === "named-object" ? {} : [];
    }

    if (this.paramsMode === "named-object") {
      if (Array.isArray(params)) {
        throw new BtxRpcClientError("named-object paramsMode requires object params");
      }

      return params;
    }

    return Array.isArray(params) ? params : [params];
  }

  private async postJsonRpc<T>(method: string, params: object | unknown[]): Promise<T> {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), this.timeoutMs);
    const request: JsonRpcRequest = {
      jsonrpc: "2.0",
      id: this.nextRequestId(),
      method,
      params,
    };

    try {
      const response = await this.fetchImpl(this.rpcUrl, {
        method: "POST",
        headers: {
          "content-type": "application/json",
          accept: "application/json",
          ...this.authHeaders(),
          ...this.headers,
        },
        body: JSON.stringify(request),
        signal: controller.signal,
      });

      const payload = await readJsonResponse(response);

      if (!response.ok) {
        throw new BtxRpcClientError(`BTX RPC returned HTTP ${response.status}`, {
          status: response.status,
          payload,
        });
      }

      return unwrapJsonRpcResponse<T>(payload);
    } catch (error) {
      if (error instanceof BtxRpcClientError) {
        throw error;
      }

      if (error instanceof Error && error.name === "AbortError") {
        throw new BtxRpcClientError(`BTX RPC request timed out after ${this.timeoutMs}ms`);
      }

      throw new BtxRpcClientError("BTX RPC request failed", { payload: error });
    } finally {
      clearTimeout(timeout);
    }
  }

  private nextRequestId(): number {
    this.requestId += 1;
    return this.requestId;
  }

  private authHeaders(): Record<string, string> {
    if (!this.rpcUser || !this.rpcPassword) {
      return {};
    }

    return {
      authorization: `Basic ${base64EncodeUtf8(`${this.rpcUser}:${this.rpcPassword}`)}`,
    };
  }
}

async function readJsonResponse(response: Response): Promise<unknown> {
  const text = await response.text();

  if (!text) {
    return null;
  }

  try {
    return JSON.parse(text) as unknown;
  } catch {
    throw new BtxRpcClientError("BTX RPC returned non-JSON response", {
      status: response.status,
      payload: text,
    });
  }
}

function unwrapJsonRpcResponse<T>(payload: unknown): T {
  if (!isRecord(payload)) {
    throw new BtxRpcClientError("BTX RPC response must be a JSON object", { payload });
  }

  const response = payload as JsonRpcResponse<T>;

  if (response.error) {
    throw new BtxRpcClientError(response.error.message, {
      code: response.error.code,
      rpcError: response.error,
      payload,
    });
  }

  if (!("result" in response)) {
    throw new BtxRpcClientError("BTX RPC response is missing result", { payload });
  }

  return response.result as T;
}

function normalizeChallenge(payload: unknown, request: GetMatmulServiceChallengeParams): MatmulServiceChallenge {
  // Assumption: the RPC result is either the challenge object itself or wraps it
  // under one of these common keys. Adapt this function if the node returns a
  // different envelope.
  const record = requireRecord(unwrapPayload(payload, ["challenge", "serviceChallenge", "matmulChallenge"]), "challenge");
  const challengeId = readString(record, ["challengeId", "challenge_id", "id"], "challengeId");
  const matrixA = readMatrix(record, ["matrixA", "matrix_a", "a", "leftMatrix"]);
  const matrixB = readMatrix(record, ["matrixB", "matrix_b", "b", "rightMatrix"]);
  const metadata = readOptionalRecord(record, ["metadata", "meta"]);

  return {
    challengeId,
    algorithm: readOptionalString(record, ["algorithm", "type"]) ?? "matmul",
    matrixA,
    matrixB,
    domain: readOptionalString(record, ["domain"]) ?? request.domain,
    modulus: readOptionalInteger(record, ["modulus", "mod"]),
    expiresAt: readOptionalString(record, ["expiresAt", "expires_at", "expiry"]),
    ttlSeconds: readOptionalInteger(record, ["ttlSeconds", "ttl_seconds"]) ?? request.ttlSeconds,
    difficulty: readOptionalString(record, ["difficulty"]) ?? request.difficulty,
    ...(metadata ? { metadata } : {}),
    raw: payload,
  };
}

function normalizeProof(payload: unknown, fallbackChallengeId?: string): MatmulServiceProof {
  const record = requireRecord(unwrapPayload(payload, ["proof", "solution", "serviceProof"]), "proof");
  const challengeId =
    readOptionalString(record, ["challengeId", "challenge_id", "id"]) ?? fallbackChallengeId;

  if (!challengeId) {
    throw new BtxRpcClientError("BTX RPC proof response is missing challengeId", { payload });
  }

  const metadata = readOptionalRecord(record, ["metadata", "meta"]);

  return {
    challengeId,
    result: readMatrix(record, ["result", "solution", "answer", "matrix", "product"]),
    domain: readOptionalString(record, ["domain"]),
    solver: readOptionalString(record, ["solver"]),
    ...(metadata ? { metadata } : {}),
    raw: payload,
  };
}

function normalizeProofDecision(payload: unknown, fallbackChallengeId: string): MatmulServiceProofDecision {
  const record = requireRecord(
    unwrapPayload(payload, ["verification", "redemption", "decision", "proof"]),
    "proof decision",
  );
  const status = readOptionalString(record, ["status", "state"]);
  const ok = readOptionalBoolean(record, ["ok", "valid", "accepted", "redeemed"]) ?? statusImpliesOk(status);

  if (typeof ok !== "boolean") {
    throw new BtxRpcClientError("BTX RPC proof decision response is missing ok/valid status", { payload });
  }

  const metadata = readOptionalRecord(record, ["metadata", "meta"]);

  return {
    ok,
    challengeId: readOptionalString(record, ["challengeId", "challenge_id", "id"]) ?? fallbackChallengeId,
    redeemedAt: readOptionalString(record, ["redeemedAt", "redeemed_at"]),
    status,
    reason: readOptionalString(record, ["reason", "error", "message"]),
    ...(metadata ? { metadata } : {}),
    raw: payload,
  };
}

function normalizeDifficultyHealth(payload: unknown): DifficultyHealth {
  const record = isRecord(payload) ? unwrapPayload(payload, ["health", "difficultyHealth"]) : payload;

  if (!isRecord(record)) {
    return {
      ok: true,
      raw: payload,
    };
  }

  const healthy = readOptionalBoolean(record, ["healthy"]);
  const ok = readOptionalBoolean(record, ["ok", "available"]) ?? healthy ?? true;
  const metadata = readOptionalRecord(record, ["metadata", "meta"]);
  const difficulty = readFirst(record, ["difficulty", "currentDifficulty", "current_difficulty"]);

  return {
    ok,
    healthy,
    status: readOptionalString(record, ["status", "state"]),
    difficulty: isDifficultyValue(difficulty) ? difficulty : undefined,
    message: readOptionalString(record, ["message", "reason"]),
    ...(metadata ? { metadata } : {}),
    raw: payload,
  };
}

function validateChallengeRequest(params: GetMatmulServiceChallengeParams): void {
  assertNonEmptyString(params.domain, "domain");

  if (!Number.isInteger(params.ttlSeconds) || params.ttlSeconds <= 0) {
    throw new BtxRpcClientError("ttlSeconds must be a positive integer");
  }

  validateOptionalString(params.subject, "subject");
  validateOptionalString(params.action, "action");
  validateOptionalString(params.difficulty, "difficulty");
}

function validateProof(params: MatmulServiceProof): void {
  assertNonEmptyString(params.challengeId, "challengeId");
  validateOptionalString(params.domain, "domain");
  validateOptionalString(params.solver, "solver");
  assertMatrix(params.result, "result");
}

function validateOptionalString(value: string | undefined, fieldName: string): void {
  if (value !== undefined && (typeof value !== "string" || value.length === 0)) {
    throw new BtxRpcClientError(`${fieldName} must be a non-empty string when provided`);
  }
}

function assertNonEmptyString(value: unknown, fieldName: string): asserts value is string {
  if (typeof value !== "string" || value.trim().length === 0) {
    throw new BtxRpcClientError(`${fieldName} must be a non-empty string`);
  }
}

function validateRpcUrl(value: string): void {
  let url: URL;

  try {
    url = new URL(value);
  } catch {
    throw new BtxRpcClientError("rpcUrl must be a valid URL");
  }

  if (url.protocol !== "http:" && url.protocol !== "https:") {
    throw new BtxRpcClientError("rpcUrl must use http or https");
  }
}

function readMatrix(record: Record<string, unknown>, keys: string[]): number[][] {
  const value = readFirst(record, keys);
  assertMatrix(value, keys[0] ?? "matrix");
  return value;
}

function assertMatrix(value: unknown, fieldName: string): asserts value is number[][] {
  if (!Array.isArray(value) || value.length === 0) {
    throw new BtxRpcClientError(`${fieldName} must be a non-empty numeric matrix`);
  }

  const firstRow = value[0];

  if (!Array.isArray(firstRow) || firstRow.length === 0) {
    throw new BtxRpcClientError(`${fieldName} must be a non-empty numeric matrix`);
  }

  const columnCount = firstRow.length;

  for (const row of value) {
    if (!Array.isArray(row) || row.length !== columnCount) {
      throw new BtxRpcClientError(`${fieldName} must be a rectangular matrix`);
    }

    for (const cell of row) {
      if (!Number.isFinite(cell)) {
        throw new BtxRpcClientError(`${fieldName} must contain only finite numbers`);
      }
    }
  }
}

function unwrapPayload(payload: unknown, keys: string[]): unknown {
  if (!isRecord(payload)) {
    return payload;
  }

  for (const key of keys) {
    if (key in payload) {
      return payload[key];
    }
  }

  return payload;
}

function readString(record: Record<string, unknown>, keys: string[], fieldName: string): string {
  const value = readOptionalString(record, keys);

  if (!value) {
    throw new BtxRpcClientError(`BTX RPC response is missing ${fieldName}`, { payload: record });
  }

  return value;
}

function readOptionalString(record: Record<string, unknown>, keys: string[]): string | undefined {
  const value = readFirst(record, keys);
  return typeof value === "string" && value.length > 0 ? value : undefined;
}

function readOptionalInteger(record: Record<string, unknown>, keys: string[]): number | undefined {
  const value = readFirst(record, keys);
  return typeof value === "number" && Number.isInteger(value) ? value : undefined;
}

function readOptionalBoolean(record: Record<string, unknown>, keys: string[]): boolean | undefined {
  const value = readFirst(record, keys);
  return typeof value === "boolean" ? value : undefined;
}

function readOptionalRecord(record: Record<string, unknown>, keys: string[]): JsonObject | undefined {
  const value = readFirst(record, keys);
  return isRecord(value) ? (value as JsonObject) : undefined;
}

function readFirst(record: Record<string, unknown>, keys: string[]): unknown {
  for (const key of keys) {
    if (key in record) {
      return record[key];
    }
  }

  return undefined;
}

function requireRecord(value: unknown, label: string): Record<string, unknown> {
  if (!isRecord(value)) {
    throw new BtxRpcClientError(`BTX RPC ${label} response must be a JSON object`, { payload: value });
  }

  return value;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function statusImpliesOk(status: string | undefined): boolean | undefined {
  if (!status) {
    return undefined;
  }

  const normalized = status.toLowerCase();

  if (["ok", "valid", "accepted", "redeemed", "success"].includes(normalized)) {
    return true;
  }

  if (["invalid", "expired", "replayed", "rejected", "failed", "error"].includes(normalized)) {
    return false;
  }

  return undefined;
}

function isDifficultyValue(value: unknown): value is string | number | JsonObject {
  return typeof value === "string" || typeof value === "number" || isRecord(value);
}

function base64EncodeUtf8(value: string): string {
  const bytes = new TextEncoder().encode(value);
  let binary = "";

  for (const byte of bytes) {
    binary += String.fromCharCode(byte);
  }

  return btoa(binary);
}
