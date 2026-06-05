export type JsonPrimitive = string | number | boolean | null;
export type JsonValue = JsonPrimitive | JsonObject | JsonValue[];
export type JsonObject = { [key: string]: JsonValue };

export type RpcParamsMode = "single-object-array" | "named-object";

export interface BtxRpcMethodNames {
  getMatmulServiceChallenge: string;
  solveMatmulServiceChallenge: string;
  verifyMatmulServiceProof: string;
  redeemMatmulServiceProof: string;
  getDifficultyHealth: string;
}

export interface BtxRpcClientOptions {
  rpcUrl: string;
  rpcUser?: string;
  rpcPassword?: string;
  timeoutMs?: number;
  headers?: Record<string, string>;
  fetchImpl?: typeof fetch;
  methodNames?: Partial<BtxRpcMethodNames>;
  paramsMode?: RpcParamsMode;
}

export interface JsonRpcRequest {
  jsonrpc: "2.0";
  id: number | string;
  method: string;
  params: object | unknown[];
}

export interface JsonRpcErrorPayload {
  code: number;
  message: string;
  data?: JsonValue;
}

export interface JsonRpcResponse<T = unknown> {
  jsonrpc?: string;
  id?: number | string | null;
  result?: T;
  error?: JsonRpcErrorPayload | null;
}

export interface GetMatmulServiceChallengeParams {
  domain: string;
  ttlSeconds: number;
  subject?: string;
  action?: string;
  difficulty?: string;
  metadata?: JsonObject;
}

export interface SolveMatmulServiceChallengeParams {
  domain?: string;
  challengeId?: string;
  challenge?: MatmulServiceChallenge | JsonObject;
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

export interface VerifyMatmulServiceProofParams extends MatmulServiceProof {}
export interface RedeemMatmulServiceProofParams extends MatmulServiceProof {}

export interface MatmulServiceProofDecision {
  ok: boolean;
  challengeId?: string;
  redeemedAt?: string;
  status?: string;
  reason?: string;
  metadata?: JsonObject;
  raw?: unknown;
}

export interface GetDifficultyHealthParams {
  domain?: string;
  difficulty?: string;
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
