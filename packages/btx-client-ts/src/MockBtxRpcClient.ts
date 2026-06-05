import type {
  DifficultyHealth,
  GetDifficultyHealthParams,
  GetMatmulServiceChallengeParams,
  MatmulServiceChallenge,
  MatmulServiceProof,
  MatmulServiceProofDecision,
  RedeemMatmulServiceProofParams,
  SolveMatmulServiceChallengeParams,
  VerifyMatmulServiceProofParams,
} from "./types.js";

const DEFAULT_MATRIX_SIZE = 2;
const DEFAULT_MODULUS = 997;
const DEFAULT_TTL_SECONDS = 300;

export interface MockBtxRpcClientOptions {
  matrixSize?: number;
  modulus?: number;
  now?: () => Date;
}

interface StoredChallenge {
  challenge: MatmulServiceChallenge;
  expiresAtMs: number;
  redeemed: boolean;
}

export class MockBtxRpcClient {
  private readonly matrixSize: number;
  private readonly modulus: number;
  private readonly now: () => Date;
  private sequence = 0;
  private readonly challenges = new Map<string, StoredChallenge>();

  constructor(options: MockBtxRpcClientOptions = {}) {
    this.matrixSize = readPositiveInteger(options.matrixSize ?? DEFAULT_MATRIX_SIZE, "matrixSize");
    this.modulus = readPositiveInteger(options.modulus ?? DEFAULT_MODULUS, "modulus");
    this.now = options.now ?? (() => new Date());
  }

  async getMatmulServiceChallenge(
    request: GetMatmulServiceChallengeParams,
  ): Promise<MatmulServiceChallenge> {
    const ttlSeconds = readPositiveInteger(request.ttlSeconds ?? DEFAULT_TTL_SECONDS, "ttlSeconds");
    const issuedAt = this.now();
    const challengeId = `mock-${issuedAt.getTime()}-${++this.sequence}`;
    const expiresAt = new Date(issuedAt.getTime() + ttlSeconds * 1_000);
    const challenge: MatmulServiceChallenge = {
      challengeId,
      algorithm: "matmul-v0",
      matrixA: makeMatrix(this.matrixSize, this.sequence, this.modulus),
      matrixB: makeMatrix(this.matrixSize, this.sequence + 17, this.modulus),
      domain: request.domain,
      modulus: this.modulus,
      expiresAt: expiresAt.toISOString(),
      ttlSeconds,
      difficulty: request.difficulty ?? `mock-${this.matrixSize}x${this.matrixSize}`,
      metadata: {
        mode: "mock",
        ...(request.metadata ?? {}),
      },
    };

    this.challenges.set(challengeId, {
      challenge,
      expiresAtMs: expiresAt.getTime(),
      redeemed: false,
    });

    return challenge;
  }

  async solveMatmulServiceChallenge(
    params: SolveMatmulServiceChallengeParams,
  ): Promise<MatmulServiceProof> {
    const challenge = resolveChallenge(params.challenge, params.challengeId, this.challenges);

    return {
      challengeId: challenge.challengeId,
      domain: challenge.domain,
      result: solveMatrixProduct(challenge.matrixA, challenge.matrixB, challenge.modulus),
      solver: "mock-btx-rpc-client",
      metadata: {
        mode: "mock",
        ...(params.metadata ?? {}),
      },
    };
  }

  async verifyMatmulServiceProof(
    proof: VerifyMatmulServiceProofParams,
  ): Promise<MatmulServiceProofDecision> {
    return this.checkProof(proof, false);
  }

  async redeemMatmulServiceProof(
    proof: RedeemMatmulServiceProofParams,
  ): Promise<MatmulServiceProofDecision> {
    return this.checkProof(proof, true);
  }

  async getDifficultyHealth(_params: GetDifficultyHealthParams = {}): Promise<DifficultyHealth> {
    return {
      ok: true,
      healthy: true,
      status: "mock",
      difficulty: {
        matrixSize: this.matrixSize,
        modulus: this.modulus,
      },
      metadata: {
        mode: "mock",
        activeChallenges: this.challenges.size,
      },
    };
  }

  private checkProof(proof: MatmulServiceProof, spend: boolean): MatmulServiceProofDecision {
    const stored = this.challenges.get(proof.challengeId);

    if (!stored) {
      return {
        ok: false,
        challengeId: proof.challengeId,
        status: "unknown",
        reason: "unknown-challenge",
      };
    }

    if (proof.domain && stored.challenge.domain && proof.domain !== stored.challenge.domain) {
      return {
        ok: false,
        challengeId: proof.challengeId,
        status: "invalid",
        reason: "domain-mismatch",
      };
    }

    if (stored.redeemed) {
      return {
        ok: false,
        challengeId: proof.challengeId,
        status: "replayed",
        reason: "already-redeemed",
      };
    }

    if (this.now().getTime() > stored.expiresAtMs) {
      return {
        ok: false,
        challengeId: proof.challengeId,
        status: "expired",
        reason: "expired-challenge",
      };
    }

    const expected = solveMatrixProduct(stored.challenge.matrixA, stored.challenge.matrixB, stored.challenge.modulus);

    if (!matricesEqual(proof.result, expected)) {
      return {
        ok: false,
        challengeId: proof.challengeId,
        status: "invalid",
        reason: "invalid-proof",
      };
    }

    if (spend) {
      stored.redeemed = true;
    }

    return {
      ok: true,
      challengeId: proof.challengeId,
      redeemedAt: spend ? this.now().toISOString() : undefined,
      status: spend ? "redeemed" : "valid",
      metadata: {
        mode: "mock",
      },
    };
  }
}

function resolveChallenge(
  challenge: SolveMatmulServiceChallengeParams["challenge"],
  challengeId: string | undefined,
  challenges: Map<string, StoredChallenge>,
): MatmulServiceChallenge {
  if (challenge && "challengeId" in challenge) {
    return challenge as MatmulServiceChallenge;
  }

  if (challengeId) {
    const stored = challenges.get(challengeId);

    if (stored) {
      return stored.challenge;
    }
  }

  throw new Error("Mock solver requires a known challenge or challengeId");
}

function makeMatrix(size: number, seed: number, modulus: number): number[][] {
  const matrix: number[][] = [];

  for (let row = 0; row < size; row += 1) {
    const outputRow: number[] = [];

    for (let column = 0; column < size; column += 1) {
      outputRow.push(((seed + 1) * (row + 2) + column + 3) % modulus);
    }

    matrix.push(outputRow);
  }

  return matrix;
}

function solveMatrixProduct(matrixA: number[][], matrixB: number[][], modulus: number | undefined): number[][] {
  const rows = matrixA.length;
  const shared = matrixB.length;
  const columns = matrixB[0]?.length ?? 0;
  const output: number[][] = [];

  for (let row = 0; row < rows; row += 1) {
    const outputRow: number[] = [];

    for (let column = 0; column < columns; column += 1) {
      let total = 0;

      for (let index = 0; index < shared; index += 1) {
        total += (matrixA[row]?.[index] ?? 0) * (matrixB[index]?.[column] ?? 0);
      }

      outputRow.push(modulus ? total % modulus : total);
    }

    output.push(outputRow);
  }

  return output;
}

function matricesEqual(left: number[][], right: number[][]): boolean {
  if (left.length !== right.length) {
    return false;
  }

  return left.every((row, rowIndex) => {
    const expectedRow = right[rowIndex];

    if (!expectedRow || row.length !== expectedRow.length) {
      return false;
    }

    return row.every((value, columnIndex) => value === expectedRow[columnIndex]);
  });
}

function readPositiveInteger(value: number, fieldName: string): number {
  if (!Number.isInteger(value) || value <= 0) {
    throw new Error(`${fieldName} must be a positive integer`);
  }

  return value;
}
