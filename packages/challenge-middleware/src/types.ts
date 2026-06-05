export type JsonPrimitive = string | number | boolean | null;
export type JsonValue = JsonPrimitive | JsonObject | JsonValue[];
export type JsonObject = { [key: string]: JsonValue };

export interface MatmulServiceChallengeRequest {
  domain: string;
  ttlSeconds: number;
  subject?: string;
  action?: string;
  difficulty?: string;
  metadata?: JsonObject;
}

export interface MatmulServiceChallenge {
  challengeId: string;
  algorithm: string;
  matrixA: number[][];
  matrixB: number[][];
  domain?: string;
  modulus?: number;
  expiresAt?: string;
  ttlSeconds?: number;
  difficulty?: string;
  metadata?: JsonObject;
  raw?: unknown;
}

export interface MatmulServiceProof {
  challengeId: string;
  result: number[][];
  domain?: string;
  solver?: string;
  metadata?: JsonObject;
  raw?: unknown;
}

export interface MatmulServiceProofDecision {
  ok: boolean;
  challengeId?: string;
  redeemedAt?: string;
  status?: string;
  reason?: string;
  metadata?: JsonObject;
  raw?: unknown;
}

export interface DifficultyHealth {
  ok: boolean;
  healthy?: boolean;
  status?: string;
  difficulty?: string | number | JsonObject;
  message?: string;
  metadata?: JsonObject;
  raw?: unknown;
}

export interface BtxChallengeClient {
  getMatmulServiceChallenge(request: MatmulServiceChallengeRequest): Promise<MatmulServiceChallenge>;
  verifyMatmulServiceProof(proof: MatmulServiceProof): Promise<MatmulServiceProofDecision>;
  redeemMatmulServiceProof(proof: MatmulServiceProof): Promise<MatmulServiceProofDecision>;
  getDifficultyHealth(params?: { domain?: string }): Promise<DifficultyHealth>;
}

export interface ReplayProtectionContext {
  domain: string;
  method: string;
  path: string;
  ttlSeconds: number;
}

export interface ReplayProtectionStore {
  /**
   * Production implementations must reserve atomically across all gateway
   * instances. A non-atomic in-memory implementation is not replay protection.
   */
  reserveProof(proof: MatmulServiceProof, context: ReplayProtectionContext): Promise<boolean>;
  releaseProof?(proof: MatmulServiceProof, context: ReplayProtectionContext): Promise<void>;
  markProofRedeemed?(proof: MatmulServiceProof, context: ReplayProtectionContext): Promise<void>;
}

export interface ChallengeValidationLimits {
  maxStringLength?: number;
  maxMetadataKeys?: number;
  maxProofHeaderBytes?: number;
  maxMatrixRows?: number;
  maxMatrixColumns?: number;
}

export interface BtxChallengeOptions {
  client: BtxChallengeClient;
  domain: string;
  ttlSeconds: number;
  defaultAction?: string;
  defaultDifficulty?: string;
  replayProtection?: ReplayProtectionStore;
  validation?: ChallengeValidationLimits;
}

export interface BtxChallengeMiddlewareOptions extends BtxChallengeOptions {
  headerName?: string;
  mode?: "redeem" | "verify";
}

export interface BtxProofLocals {
  btx?: {
    proof: MatmulServiceProof;
    decision: MatmulServiceProofDecision;
  };
}
