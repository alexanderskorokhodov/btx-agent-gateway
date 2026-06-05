from __future__ import annotations

from typing import Any

from pydantic import BaseModel, ConfigDict, Field, model_validator

JsonObject = dict[str, Any]
Matrix = list[list[int]]


class ApiModel(BaseModel):
    model_config = ConfigDict(populate_by_name=True, extra="ignore")


class HealthResponse(ApiModel):
    ok: bool
    service: str
    btx_mode: str
    challenge_domain: str
    challenge_ttl_seconds: int


class BtxHealthResponse(ApiModel):
    ok: bool
    rpc_url: str
    method: str
    result: JsonObject = Field(default_factory=dict)


class ChallengeCreateRequest(ApiModel):
    subject: str | None = None
    action: str = "protected-demo"
    difficulty: str | None = None
    metadata: JsonObject = Field(default_factory=dict)


class BtxChallenge(ApiModel):
    challenge_id: str = Field(alias="challengeId")
    algorithm: str = "matmul-v0"
    matrix_a: Matrix = Field(alias="matrixA")
    matrix_b: Matrix = Field(alias="matrixB")
    modulus: int
    expires_at: str = Field(alias="expiresAt")
    metadata: JsonObject = Field(default_factory=dict)


class ChallengeRedeemRequest(ApiModel):
    challenge_id: str = Field(alias="challengeId", min_length=1)
    result: Matrix | None = None
    proof: JsonObject = Field(default_factory=dict)
    solver: str | None = None
    metadata: JsonObject = Field(default_factory=dict)

    @model_validator(mode="after")
    def require_result_or_proof(self) -> ChallengeRedeemRequest:
        if self.result is None and not self.proof:
            raise ValueError("Either result or proof must be provided.")
        return self


class ChallengeRedemption(ApiModel):
    ok: bool
    challenge_id: str = Field(alias="challengeId")
    redeemed_at: str | None = Field(default=None, alias="redeemedAt")
    reason: str | None = None
    metadata: JsonObject = Field(default_factory=dict)


class ProtectedDemoResponse(ApiModel):
    ok: bool
    message: str
    btx: ChallengeRedemption
