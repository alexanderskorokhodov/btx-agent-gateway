from __future__ import annotations

import os
import uuid
from dataclasses import dataclass
from datetime import datetime, timedelta, timezone
from typing import Any

import httpx

from .schemas import (
    BtxChallenge,
    BtxHealthResponse,
    ChallengeCreateRequest,
    ChallengeRedeemRequest,
    ChallengeRedemption,
    JsonObject,
    Matrix,
)

# Assumed BTX JSON-RPC methods. If a BTX node or adapter exposes different
# method names or parameter shapes, this file is the intended adaptation point.
BTX_HEALTH_METHOD = "getblockchaininfo"
BTX_CREATE_CHALLENGE_METHOD = "btx_createServiceChallenge"
BTX_REDEEM_CHALLENGE_METHOD = "btx_redeemServiceChallenge"
DEFAULT_TIMEOUT_SECONDS = 5.0


class BtxClientError(Exception):
    def __init__(self, message: str, *, status_code: int | None = None, payload: Any = None) -> None:
        super().__init__(message)
        self.status_code = status_code
        self.payload = payload


class BtxClientTimeout(BtxClientError):
    pass


@dataclass(frozen=True)
class BtxSettings:
    use_mock: bool
    rpc_url: str
    rpc_user: str | None
    rpc_password: str | None
    challenge_domain: str
    challenge_ttl_seconds: int
    timeout_seconds: float = DEFAULT_TIMEOUT_SECONDS
    mock_matrix_size: int = 2
    mock_modulus: int = 997

    @classmethod
    def from_env(cls) -> BtxSettings:
        return cls(
            use_mock=os.getenv("BTX_USE_MOCK", "true").lower() != "false",
            rpc_url=os.getenv("BTX_RPC_URL", "http://127.0.0.1:8332"),
            rpc_user=os.getenv("BTX_RPC_USER") or None,
            rpc_password=os.getenv("BTX_RPC_PASSWORD") or None,
            challenge_domain=os.getenv("BTX_CHALLENGE_DOMAIN", "fastapi-gateway.local"),
            challenge_ttl_seconds=read_positive_int("BTX_CHALLENGE_TTL_SECONDS", default=300),
            timeout_seconds=read_positive_int("BTX_RPC_TIMEOUT_MS", default=5000) / 1000,
            mock_matrix_size=read_positive_int("BTX_MOCK_MATRIX_SIZE", default=2),
            mock_modulus=read_positive_int("BTX_MOCK_MODULUS", default=997),
        )


class BtxRpcClient:
    def __init__(self, settings: BtxSettings) -> None:
        self.settings = settings

    async def health(self) -> BtxHealthResponse:
        result = await self.call(BTX_HEALTH_METHOD, [])
        return BtxHealthResponse(
            ok=True,
            rpc_url=self.settings.rpc_url,
            method=BTX_HEALTH_METHOD,
            result=result if isinstance(result, dict) else {"result": result},
        )

    async def create_challenge(self, request: ChallengeCreateRequest) -> BtxChallenge:
        params = drop_none(
            {
                "domain": self.settings.challenge_domain,
                "ttlSeconds": self.settings.challenge_ttl_seconds,
                "subject": request.subject,
                "action": request.action,
                "difficulty": request.difficulty,
                "metadata": request.metadata,
            }
        )
        result = await self.call(BTX_CREATE_CHALLENGE_METHOD, params)
        return normalize_challenge(result, ttl_seconds=self.settings.challenge_ttl_seconds)

    async def redeem_challenge(self, request: ChallengeRedeemRequest) -> ChallengeRedemption:
        params = drop_none(
            {
                "domain": self.settings.challenge_domain,
                "challengeId": request.challenge_id,
                "proof": build_proof_payload(request),
                "solver": request.solver,
                "metadata": request.metadata,
            }
        )
        result = await self.call(BTX_REDEEM_CHALLENGE_METHOD, params)
        return normalize_redemption(result, fallback_challenge_id=request.challenge_id)

    async def call(self, method: str, params: JsonObject | list[Any]) -> Any:
        payload = {
            "jsonrpc": "2.0",
            "id": str(uuid.uuid4()),
            "method": method,
            "params": params,
        }

        auth = None
        if self.settings.rpc_user is not None or self.settings.rpc_password is not None:
            auth = httpx.BasicAuth(self.settings.rpc_user or "", self.settings.rpc_password or "")

        try:
            async with httpx.AsyncClient(timeout=self.settings.timeout_seconds, auth=auth) as client:
                response = await client.post(self.settings.rpc_url, json=payload)
        except httpx.TimeoutException as exc:
            raise BtxClientTimeout(f"BTX RPC request timed out after {self.settings.timeout_seconds:.1f}s") from exc
        except httpx.HTTPError as exc:
            raise BtxClientError("BTX RPC request failed", payload=str(exc)) from exc

        try:
            body = response.json()
        except ValueError as exc:
            raise BtxClientError(
                "BTX RPC returned a non-JSON response",
                status_code=response.status_code,
                payload=response.text[:500],
            ) from exc

        if response.is_error:
            raise BtxClientError(
                f"BTX RPC returned HTTP {response.status_code}",
                status_code=response.status_code,
                payload=body,
            )

        if not isinstance(body, dict):
            raise BtxClientError("BTX RPC response must be a JSON object", payload=body)

        if body.get("error"):
            raise BtxClientError(f"BTX RPC error: {format_rpc_error(body['error'])}", payload=body["error"])

        if "result" not in body:
            raise BtxClientError("BTX RPC response did not include a result field", payload=body)

        return body["result"]


class MockBtxRpcClient:
    def __init__(self, settings: BtxSettings) -> None:
        self.settings = settings
        self._sequence = 0
        self._challenges: dict[str, tuple[BtxChallenge, bool]] = {}

    async def health(self) -> BtxHealthResponse:
        return BtxHealthResponse(
            ok=True,
            rpc_url="mock://local",
            method="mock",
            result={
                "mode": "mock",
                "matrixSize": self.settings.mock_matrix_size,
                "modulus": self.settings.mock_modulus,
                "activeChallenges": len(self._challenges),
            },
        )

    async def create_challenge(self, request: ChallengeCreateRequest) -> BtxChallenge:
        self._sequence += 1
        challenge_id = f"mock-{int(datetime.now(timezone.utc).timestamp() * 1000)}-{self._sequence}"
        challenge = BtxChallenge(
            challengeId=challenge_id,
            algorithm="matmul-v0",
            matrixA=make_matrix(self.settings.mock_matrix_size, self._sequence, self.settings.mock_modulus),
            matrixB=make_matrix(self.settings.mock_matrix_size, self._sequence + 17, self.settings.mock_modulus),
            modulus=self.settings.mock_modulus,
            expiresAt=default_expires_at(self.settings.challenge_ttl_seconds),
            metadata={
                "mode": "mock",
                **request.metadata,
            },
        )
        self._challenges[challenge_id] = (challenge, False)
        return challenge

    async def redeem_challenge(self, request: ChallengeRedeemRequest) -> ChallengeRedemption:
        stored = self._challenges.get(request.challenge_id)

        if stored is None:
            return ChallengeRedemption(ok=False, challengeId=request.challenge_id, reason="unknown-challenge")

        challenge, redeemed = stored

        if redeemed:
            return ChallengeRedemption(ok=False, challengeId=request.challenge_id, reason="already-redeemed")

        if datetime.fromisoformat(challenge.expires_at) < datetime.now(timezone.utc):
            return ChallengeRedemption(ok=False, challengeId=request.challenge_id, reason="expired-challenge")

        expected = solve_matrix_product(challenge.matrix_a, challenge.matrix_b, challenge.modulus)
        proof = build_proof_payload(request)
        result = proof.get("result")

        if result != expected:
            return ChallengeRedemption(ok=False, challengeId=request.challenge_id, reason="invalid-proof")

        self._challenges[request.challenge_id] = (challenge, True)

        return ChallengeRedemption(
            ok=True,
            challengeId=request.challenge_id,
            redeemedAt=datetime.now(timezone.utc).isoformat(),
            metadata={"mode": "mock"},
        )


def normalize_challenge(payload: Any, *, ttl_seconds: int) -> BtxChallenge:
    record = unwrap_object(payload, preferred_key="challenge")

    return BtxChallenge(
        challengeId=read_required_string(record, ["challengeId", "challenge_id", "id"]),
        algorithm=read_optional_string(record, ["algorithm", "type"]) or "matmul-v0",
        matrixA=read_matrix(record, ["matrixA", "matrix_a", "a"]),
        matrixB=read_matrix(record, ["matrixB", "matrix_b", "b"]),
        modulus=read_required_int(record, ["modulus", "mod"]),
        expiresAt=read_optional_string(record, ["expiresAt", "expires_at"]) or default_expires_at(ttl_seconds),
        metadata=read_optional_object(record, ["metadata", "meta"]) or {},
    )


def normalize_redemption(payload: Any, *, fallback_challenge_id: str) -> ChallengeRedemption:
    if isinstance(payload, bool):
        return ChallengeRedemption(ok=payload, challengeId=fallback_challenge_id)

    record = unwrap_object(payload, preferred_key="redemption")

    return ChallengeRedemption(
        ok=read_bool(record, ["ok", "valid", "accepted"]),
        challengeId=read_optional_string(record, ["challengeId", "challenge_id", "id"]) or fallback_challenge_id,
        redeemedAt=read_optional_string(record, ["redeemedAt", "redeemed_at"]),
        reason=read_optional_string(record, ["reason", "error", "message"]),
        metadata=read_optional_object(record, ["metadata", "meta"]) or {},
    )


def build_proof_payload(request: ChallengeRedeemRequest) -> JsonObject:
    proof = dict(request.proof)

    if request.result is not None:
        proof.setdefault("result", request.result)

    return proof


def unwrap_object(payload: Any, *, preferred_key: str) -> JsonObject:
    if not isinstance(payload, dict):
        raise BtxClientError("Expected BTX RPC result to be a JSON object", payload=payload)

    nested = payload.get(preferred_key)
    if isinstance(nested, dict):
        return nested

    return payload


def read_required_string(record: JsonObject, keys: list[str]) -> str:
    value = read_value(record, keys)
    if not isinstance(value, str) or not value:
        raise BtxClientError(f"Expected string field: {' | '.join(keys)}", payload=record)
    return value


def read_optional_string(record: JsonObject, keys: list[str]) -> str | None:
    value = read_value(record, keys)
    return value if isinstance(value, str) and value else None


def read_required_int(record: JsonObject, keys: list[str]) -> int:
    value = read_value(record, keys)
    if isinstance(value, bool) or not isinstance(value, int):
        raise BtxClientError(f"Expected integer field: {' | '.join(keys)}", payload=record)
    return value


def read_bool(record: JsonObject, keys: list[str]) -> bool:
    value = read_value(record, keys)

    if isinstance(value, bool):
        return value

    if isinstance(value, str):
        return value.lower() in {"true", "valid", "accepted", "ok"}

    return False


def read_matrix(record: JsonObject, keys: list[str]) -> Matrix:
    value = read_value(record, keys)

    if not isinstance(value, list) or not value:
        raise BtxClientError(f"Expected matrix field: {' | '.join(keys)}", payload=record)

    column_count: int | None = None
    matrix: Matrix = []

    for row in value:
        if not isinstance(row, list) or not row:
            raise BtxClientError("Matrix rows must be non-empty arrays", payload=record)

        if column_count is None:
            column_count = len(row)
        elif len(row) != column_count:
            raise BtxClientError("Matrix must be rectangular", payload=record)

        output_row: list[int] = []
        for item in row:
            if isinstance(item, bool) or not isinstance(item, int):
                raise BtxClientError("Matrix values must be integers", payload=record)
            output_row.append(item)

        matrix.append(output_row)

    return matrix


def read_optional_object(record: JsonObject, keys: list[str]) -> JsonObject | None:
    value = read_value(record, keys)
    return value if isinstance(value, dict) else None


def read_value(record: JsonObject, keys: list[str]) -> Any:
    for key in keys:
        if key in record:
            return record[key]
    return None


def read_positive_int(name: str, *, default: int) -> int:
    raw = os.getenv(name)

    if raw is None:
        return default

    try:
        value = int(raw)
    except ValueError as exc:
        raise RuntimeError(f"{name} must be a positive integer") from exc

    if value <= 0:
        raise RuntimeError(f"{name} must be a positive integer")

    return value


def drop_none(payload: JsonObject) -> JsonObject:
    return {key: value for key, value in payload.items() if value is not None}


def default_expires_at(ttl_seconds: int) -> str:
    expires_at = datetime.now(timezone.utc) + timedelta(seconds=ttl_seconds)
    return expires_at.isoformat()


def make_matrix(size: int, seed: int, modulus: int) -> Matrix:
    return [
        [((seed + 1) * (row + 2) + column + 3) % modulus for column in range(size)]
        for row in range(size)
    ]


def solve_matrix_product(matrix_a: Matrix, matrix_b: Matrix, modulus: int) -> Matrix:
    return [
        [
            sum(matrix_a[row][index] * matrix_b[index][column] for index in range(len(matrix_b))) % modulus
            for column in range(len(matrix_b[0]))
        ]
        for row in range(len(matrix_a))
    ]


def format_rpc_error(error: Any) -> str:
    if isinstance(error, dict):
        message = error.get("message")
        code = error.get("code")
        if message and code is not None:
            return f"{code}: {message}"
        if message:
            return str(message)
    return str(error)
