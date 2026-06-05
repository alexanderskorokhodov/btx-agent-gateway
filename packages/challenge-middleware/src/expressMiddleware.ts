import express, { type NextFunction, type Request, type RequestHandler, type Response, type Router } from "express";
import type {
  BtxChallengeOptions,
  BtxProofLocals,
  ChallengeValidationLimits,
  JsonObject,
  MatmulServiceChallengeRequest,
  MatmulServiceProof,
  MatmulServiceProofDecision,
  ReplayProtectionContext,
  BtxChallengeMiddlewareOptions,
} from "./types.js";

const DEFAULT_MAX_STRING_LENGTH = 512;
const DEFAULT_MAX_METADATA_KEYS = 32;
const DEFAULT_MAX_PROOF_HEADER_BYTES = 8_192;
const DEFAULT_MAX_MATRIX_ROWS = 128;
const DEFAULT_MAX_MATRIX_COLUMNS = 128;

function btxHealthHandler(options: BtxChallengeOptions): RequestHandler {
  validateOptions(options);

  return async (_req, res) => {
    try {
      const health = await options.client.getDifficultyHealth({ domain: options.domain });
      res.status(health.ok ? 200 : 503).json(health);
    } catch (error) {
      res.status(503).json({
        ok: false,
        code: "BTX_RPC_UNAVAILABLE",
        message: safeErrorMessage(error),
      });
    }
  };
}

function issueChallengeHandler(options: BtxChallengeOptions): RequestHandler {
  validateOptions(options);

  return async (req, res) => {
    try {
      const body = parseChallengeRequestBody(req.body, options.validation);
      const challengeRequest: MatmulServiceChallengeRequest = {
        domain: options.domain,
        ttlSeconds: options.ttlSeconds,
        action: body.action ?? options.defaultAction,
        difficulty: body.difficulty ?? options.defaultDifficulty,
        subject: body.subject,
        metadata: body.metadata,
      };
      const challenge = await options.client.getMatmulServiceChallenge(challengeRequest);

      res.status(201).json(challenge);
    } catch (error) {
      sendKnownErrorOrUnavailable(res, error, "BTX_CHALLENGE_UNAVAILABLE");
    }
  };
}

function redeemChallengeHandler(options: BtxChallengeOptions): RequestHandler {
  validateOptions(options);

  return async (req, res) => {
    try {
      const proof = withServerDomain(parseProofBody(req.body, options.validation), options.domain);
      const context = replayContext(req, options);
      const decision = await redeemWithReplayProtection(options, proof, context);

      res.status(decision.ok ? 200 : 403).json(decision);
    } catch (error) {
      sendKnownErrorOrUnavailable(res, error, "BTX_REDEMPTION_UNAVAILABLE");
    }
  };
}

function btxProofMiddleware(options: BtxChallengeMiddlewareOptions): RequestHandler {
  validateOptions(options);
  const headerName = (options.headerName ?? "x-btx-proof").toLowerCase();
  const mode = options.mode ?? "redeem";

  return async (req, res, next) => {
    const rawProof = req.header(headerName);

    if (!rawProof) {
      res.status(401).json({
        ok: false,
        code: "BTX_PROOF_REQUIRED",
        message: `Missing ${headerName} header`,
      });
      return;
    }

    try {
      assertProofHeaderSize(rawProof, options.validation);
      const proof = withServerDomain(parseProofHeader(rawProof, options.validation), options.domain);
      const context = replayContext(req, options);
      const decision =
        mode === "verify"
          ? await verifyWithReplayProtection(options, proof, context)
          : await redeemWithReplayProtection(options, proof, context);

      if (!decision.ok) {
        res.status(403).json({
          ok: false,
          code: "BTX_PROOF_INVALID",
          challengeId: proof.challengeId,
          reason: decision.reason ?? decision.status ?? "invalid-proof",
        });
        return;
      }

      (res.locals as BtxProofLocals).btx = {
        proof,
        decision,
      };

      next();
    } catch (error) {
      if (error instanceof RequestValidationError) {
        res.status(error.status).json({
          ok: false,
          code: error.code,
          message: error.message,
        });
        return;
      }

      res.status(503).json({
        ok: false,
        code: "BTX_VERIFICATION_UNAVAILABLE",
        message: safeErrorMessage(error),
      });
    }
  };
}

export function createBtxChallengeMiddleware(options: BtxChallengeMiddlewareOptions): RequestHandler {
  return btxProofMiddleware(options);
}

export function createBtxChallengeRouter(options: BtxChallengeOptions): Router {
  validateOptions(options);
  const router = express.Router();

  router.get("/health", btxHealthHandler(options));
  router.post("/challenge", issueChallengeHandler(options));
  router.post("/challenge/redeem", redeemChallengeHandler(options));

  return router;
}

function encodeProofHeader(proof: MatmulServiceProof): string {
  return Buffer.from(JSON.stringify(proof), "utf8").toString("base64url");
}

function parseProofHeader(value: string, limits?: ChallengeValidationLimits): MatmulServiceProof {
  const trimmed = value.trim();

  if (trimmed.length === 0) {
    throw new RequestValidationError(400, "BTX_PROOF_MALFORMED", "Proof header is empty");
  }

  const json = trimmed.startsWith("{") ? trimmed : Buffer.from(trimmed, "base64url").toString("utf8");
  const parsed = parseJson(json, "Proof header is not valid JSON");
  return parseProofBody(parsed, limits);
}

function parseChallengeRequestBody(
  value: unknown,
  limits?: ChallengeValidationLimits,
): Partial<MatmulServiceChallengeRequest> {
  if (value === undefined || value === null) {
    return {};
  }

  const record = requirePlainObject(value, "Challenge request body must be a JSON object");
  assertAllowedKeys(record, ["subject", "action", "difficulty", "metadata"]);
  const metadata = readOptionalMetadata(record, limits);

  return {
    subject: readOptionalString(record, "subject", limits),
    action: readOptionalString(record, "action", limits),
    difficulty: readOptionalString(record, "difficulty", limits),
    ...(metadata ? { metadata } : {}),
  };
}

function parseProofBody(value: unknown, limits?: ChallengeValidationLimits): MatmulServiceProof {
  const candidate =
    value && typeof value === "object" && !Array.isArray(value) && "proof" in value
      ? (value as { proof: unknown }).proof
      : value;
  const record = requirePlainObject(candidate, "Proof must be a JSON object");
  assertAllowedKeys(record, ["challengeId", "challenge_id", "id", "domain", "result", "solution", "answer", "solver", "metadata"]);

  const challengeId =
    readOptionalString(record, "challengeId", limits) ??
    readOptionalString(record, "challenge_id", limits) ??
    readOptionalString(record, "id", limits);

  if (!challengeId) {
    throw new RequestValidationError(400, "BTX_PROOF_MALFORMED", "Proof requires a non-empty challengeId");
  }

  const result = record.result ?? record.solution ?? record.answer;
  assertMatrix(result, "result", limits);

  const metadata = readOptionalMetadata(record, limits);

  return {
    challengeId,
    result,
    domain: readOptionalString(record, "domain", limits),
    solver: readOptionalString(record, "solver", limits),
    ...(metadata ? { metadata } : {}),
  };
}

function withServerDomain(proof: MatmulServiceProof, domain: string): MatmulServiceProof {
  if (proof.domain && proof.domain !== domain) {
    throw new RequestValidationError(400, "BTX_PROOF_DOMAIN_MISMATCH", "Proof domain does not match this gateway");
  }

  return {
    ...proof,
    domain,
  };
}

async function redeemWithReplayProtection(
  options: BtxChallengeOptions,
  proof: MatmulServiceProof,
  context: ReplayProtectionContext,
): Promise<MatmulServiceProofDecision> {
  const reserved = await reserveProof(options, proof, context);

  if (!reserved) {
    return {
      ok: false,
      challengeId: proof.challengeId,
      reason: "replayed-proof",
      status: "replayed",
    };
  }

  const decision = await options.client.redeemMatmulServiceProof(proof);

  if (decision.ok) {
    await options.replayProtection?.markProofRedeemed?.(proof, context);
  } else {
    await options.replayProtection?.releaseProof?.(proof, context);
  }

  return decision;
}

async function verifyWithReplayProtection(
  options: BtxChallengeOptions,
  proof: MatmulServiceProof,
  context: ReplayProtectionContext,
): Promise<MatmulServiceProofDecision> {
  // Verification may not spend the proof at the BTX node. Keep the default
  // protected-route mode as "redeem" unless your RPC guarantees one-time use.
  const reserved = await reserveProof(options, proof, context);

  if (!reserved) {
    return {
      ok: false,
      challengeId: proof.challengeId,
      reason: "replayed-proof",
      status: "replayed",
    };
  }

  const decision = await options.client.verifyMatmulServiceProof(proof);

  if (decision.ok) {
    await options.replayProtection?.markProofRedeemed?.(proof, context);
  } else {
    await options.replayProtection?.releaseProof?.(proof, context);
  }

  return decision;
}

async function reserveProof(
  options: BtxChallengeOptions,
  proof: MatmulServiceProof,
  context: ReplayProtectionContext,
): Promise<boolean> {
  if (!options.replayProtection) {
    return true;
  }

  return options.replayProtection.reserveProof(proof, context);
}

function replayContext(req: Request, options: BtxChallengeOptions): ReplayProtectionContext {
  return {
    domain: options.domain,
    method: req.method,
    path: req.originalUrl || req.url,
    ttlSeconds: options.ttlSeconds,
  };
}

function validateOptions(options: BtxChallengeOptions): void {
  if (!options.client) {
    throw new RequestValidationError(500, "BTX_CLIENT_MISSING", "BTX client is required");
  }

  assertConfiguredString(options.domain, "BTX challenge domain");

  if (!Number.isInteger(options.ttlSeconds) || options.ttlSeconds <= 0) {
    throw new RequestValidationError(500, "BTX_TTL_INVALID", "BTX challenge TTL must be a positive integer");
  }
}

function assertProofHeaderSize(value: string, limits?: ChallengeValidationLimits): void {
  const maxBytes = limits?.maxProofHeaderBytes ?? DEFAULT_MAX_PROOF_HEADER_BYTES;
  const bytes = new TextEncoder().encode(value).byteLength;

  if (bytes > maxBytes) {
    throw new RequestValidationError(413, "BTX_PROOF_TOO_LARGE", "Proof header is too large");
  }
}

function assertMatrix(value: unknown, fieldName: string, limits?: ChallengeValidationLimits): asserts value is number[][] {
  if (!Array.isArray(value) || value.length === 0) {
    throw new RequestValidationError(400, "BTX_PROOF_MALFORMED", `${fieldName} must be a non-empty matrix`);
  }

  const maxRows = limits?.maxMatrixRows ?? DEFAULT_MAX_MATRIX_ROWS;
  const maxColumns = limits?.maxMatrixColumns ?? DEFAULT_MAX_MATRIX_COLUMNS;

  if (value.length > maxRows) {
    throw new RequestValidationError(413, "BTX_PROOF_TOO_LARGE", `${fieldName} has too many rows`);
  }

  const firstRow = value[0];

  if (!Array.isArray(firstRow) || firstRow.length === 0 || firstRow.length > maxColumns) {
    throw new RequestValidationError(400, "BTX_PROOF_MALFORMED", `${fieldName} has an invalid first row`);
  }

  const columns = firstRow.length;

  for (const row of value) {
    if (!Array.isArray(row) || row.length !== columns) {
      throw new RequestValidationError(400, "BTX_PROOF_MALFORMED", `${fieldName} must be rectangular`);
    }

    for (const cell of row) {
      if (!Number.isFinite(cell)) {
        throw new RequestValidationError(400, "BTX_PROOF_MALFORMED", `${fieldName} must contain finite numbers`);
      }
    }
  }
}

function readOptionalString(
  record: Record<string, unknown>,
  key: string,
  limits?: ChallengeValidationLimits,
): string | undefined {
  const value = record[key];

  if (value === undefined) {
    return undefined;
  }

  if (typeof value !== "string" || value.trim().length === 0) {
    throw new RequestValidationError(400, "BTX_REQUEST_INVALID", `${key} must be a non-empty string`);
  }

  const maxLength = limits?.maxStringLength ?? DEFAULT_MAX_STRING_LENGTH;

  if (value.length > maxLength) {
    throw new RequestValidationError(413, "BTX_REQUEST_TOO_LARGE", `${key} is too long`);
  }

  return value;
}

function readOptionalMetadata(record: Record<string, unknown>, limits?: ChallengeValidationLimits): JsonObject | undefined {
  const value = record.metadata;

  if (value === undefined) {
    return undefined;
  }

  if (!isPlainObject(value)) {
    throw new RequestValidationError(400, "BTX_REQUEST_INVALID", "metadata must be a JSON object");
  }

  const maxKeys = limits?.maxMetadataKeys ?? DEFAULT_MAX_METADATA_KEYS;

  if (Object.keys(value).length > maxKeys) {
    throw new RequestValidationError(413, "BTX_REQUEST_TOO_LARGE", "metadata has too many keys");
  }

  return value as JsonObject;
}

function assertAllowedKeys(record: Record<string, unknown>, allowedKeys: string[]): void {
  const allowed = new Set(allowedKeys);
  const unexpected = Object.keys(record).filter((key) => !allowed.has(key));

  if (unexpected.length > 0) {
    throw new RequestValidationError(
      400,
      "BTX_REQUEST_INVALID",
      `Unexpected request field: ${unexpected[0]}`,
    );
  }
}

function requirePlainObject(value: unknown, message: string): Record<string, unknown> {
  if (!isPlainObject(value)) {
    throw new RequestValidationError(400, "BTX_REQUEST_INVALID", message);
  }

  return value;
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function parseJson(value: string, message: string): unknown {
  try {
    return JSON.parse(value) as unknown;
  } catch {
    throw new RequestValidationError(400, "BTX_PROOF_MALFORMED", message);
  }
}

function assertConfiguredString(value: unknown, fieldName: string): asserts value is string {
  if (typeof value !== "string" || value.trim().length === 0) {
    throw new RequestValidationError(500, "BTX_CONFIG_INVALID", `${fieldName} is required`);
  }
}

function sendKnownErrorOrUnavailable(res: Response, error: unknown, fallbackCode: string): void {
  if (error instanceof RequestValidationError) {
    res.status(error.status).json({
      ok: false,
      code: error.code,
      message: error.message,
    });
    return;
  }

  res.status(503).json({
    ok: false,
    code: fallbackCode,
    message: safeErrorMessage(error),
  });
}

function safeErrorMessage(error: unknown): string {
  return error instanceof Error ? error.message : "BTX RPC request failed";
}

class RequestValidationError extends Error {
  readonly status: number;
  readonly code: string;

  constructor(status: number, code: string, message: string) {
    super(message);
    this.name = "RequestValidationError";
    this.status = status;
    this.code = code;
  }
}

function asyncRoute(handler: (req: Request, res: Response, next: NextFunction) => Promise<void> | void): RequestHandler {
  return (req, res, next) => {
    Promise.resolve(handler(req, res, next)).catch(next);
  };
}
