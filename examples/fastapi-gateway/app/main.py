from __future__ import annotations

import base64
import binascii
import json
from typing import Annotated, Any

from fastapi import FastAPI, Header, HTTPException, status
from pydantic import ValidationError

from .btx_client import BtxClientError, BtxClientTimeout, BtxRpcClient, BtxSettings, MockBtxRpcClient
from .replay_store import InMemoryReplayStore
from .schemas import (
    BtxChallenge,
    BtxHealthResponse,
    ChallengeCreateRequest,
    ChallengeRedeemRequest,
    ChallengeRedemption,
    HealthResponse,
    ProtectedDemoResponse,
)

settings = BtxSettings.from_env()
btx_client = MockBtxRpcClient(settings) if settings.use_mock else BtxRpcClient(settings)
replay_store = InMemoryReplayStore()

app = FastAPI(
    title="BTX FastAPI Gateway Example",
    version="0.1.0",
    description="Minimal FastAPI API protected by BTX MatMul Service Challenges.",
)


@app.get("/health", response_model=HealthResponse)
async def health() -> HealthResponse:
    return HealthResponse(
        ok=True,
        service="fastapi-gateway",
        btx_mode="mock" if settings.use_mock else "rpc",
        challenge_domain=settings.challenge_domain,
        challenge_ttl_seconds=settings.challenge_ttl_seconds,
    )


@app.get("/btx/health", response_model=BtxHealthResponse)
async def btx_health() -> BtxHealthResponse:
    try:
        return await btx_client.health()
    except BtxClientTimeout as exc:
        raise HTTPException(
            status_code=status.HTTP_504_GATEWAY_TIMEOUT,
            detail={
                "ok": False,
                "code": "BTX_RPC_TIMEOUT",
                "message": str(exc),
            },
        ) from exc
    except BtxClientError as exc:
        raise HTTPException(
            status_code=status.HTTP_502_BAD_GATEWAY,
            detail={
                "ok": False,
                "code": "BTX_RPC_ERROR",
                "message": str(exc),
            },
        ) from exc


@app.post("/btx/challenge", response_model=BtxChallenge, status_code=status.HTTP_201_CREATED)
async def create_challenge(request: ChallengeCreateRequest) -> BtxChallenge:
    try:
        return await btx_client.create_challenge(request)
    except BtxClientTimeout as exc:
        raise_btx_timeout(exc)
    except BtxClientError as exc:
        raise_btx_error(exc)


@app.post("/btx/challenge/redeem", response_model=ChallengeRedemption)
async def redeem_challenge(request: ChallengeRedeemRequest) -> ChallengeRedemption:
    return await redeem_or_reject(request)


@app.get("/protected/demo", response_model=ProtectedDemoResponse)
async def protected_demo(
    x_btx_proof: Annotated[str | None, Header(alias="x-btx-proof")] = None,
) -> ProtectedDemoResponse:
    if not x_btx_proof:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail={
                "ok": False,
                "code": "BTX_PROOF_REQUIRED",
                "message": "Missing x-btx-proof header.",
            },
        )

    redemption = await redeem_or_reject(decode_proof_header(x_btx_proof))

    return ProtectedDemoResponse(
        ok=True,
        message="BTX proof accepted; protected work would run here.",
        btx=redemption,
    )


async def redeem_or_reject(request: ChallengeRedeemRequest) -> ChallengeRedemption:
    if replay_store.has(request.challenge_id):
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail={
                "ok": False,
                "code": "BTX_REPLAY_DETECTED",
                "message": "This challenge has already been redeemed by this gateway process.",
                "challengeId": request.challenge_id,
            },
        )

    try:
        redemption = await btx_client.redeem_challenge(request)
    except BtxClientTimeout as exc:
        raise_btx_timeout(exc)
    except BtxClientError as exc:
        raise_btx_error(exc)

    if not redemption.ok:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail={
                "ok": False,
                "code": "BTX_PROOF_INVALID",
                "message": redemption.reason or "BTX RPC rejected the proof.",
                "challengeId": request.challenge_id,
            },
        )

    if not replay_store.mark_seen(request.challenge_id, ttl_seconds=settings.challenge_ttl_seconds):
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail={
                "ok": False,
                "code": "BTX_REPLAY_DETECTED",
                "message": "This challenge was redeemed concurrently.",
                "challengeId": request.challenge_id,
            },
        )

    return redemption


def decode_proof_header(value: str) -> ChallengeRedeemRequest:
    try:
        payload = parse_json_or_base64url_json(value)
        return ChallengeRedeemRequest.model_validate(payload)
    except (binascii.Error, json.JSONDecodeError, UnicodeDecodeError, UnicodeEncodeError, ValidationError) as exc:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail={
                "ok": False,
                "code": "BTX_PROOF_MALFORMED",
                "message": "x-btx-proof must be JSON or base64url-encoded JSON matching ChallengeRedeemRequest.",
            },
        ) from exc


def parse_json_or_base64url_json(value: str) -> Any:
    stripped = value.strip()

    if stripped.startswith("{"):
        return json.loads(stripped)

    padded = stripped + "=" * (-len(stripped) % 4)
    decoded = base64.urlsafe_b64decode(padded.encode("ascii")).decode("utf-8")
    return json.loads(decoded)


def raise_btx_timeout(exc: BtxClientTimeout) -> None:
    raise HTTPException(
        status_code=status.HTTP_504_GATEWAY_TIMEOUT,
        detail={
            "ok": False,
            "code": "BTX_RPC_TIMEOUT",
            "message": str(exc),
        },
    ) from exc


def raise_btx_error(exc: BtxClientError) -> None:
    raise HTTPException(
        status_code=status.HTTP_502_BAD_GATEWAY,
        detail={
            "ok": False,
            "code": "BTX_RPC_ERROR",
            "message": str(exc),
        },
    ) from exc
