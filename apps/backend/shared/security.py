"""Shared Argon2 and JWT primitives used by the active authentication API."""
from __future__ import annotations

import os
from datetime import datetime, timedelta, timezone
from typing import Any
from uuid import uuid4

import jwt
from argon2 import PasswordHasher
from argon2.exceptions import InvalidHashError, VerificationError
from fastapi import Depends, HTTPException
from fastapi.security import HTTPAuthorizationCredentials, HTTPBearer
from sqlalchemy.exc import SQLAlchemyError
from sqlalchemy.ext.asyncio import AsyncSession

from apps.backend.data.db.base import AsyncSessionLocal
from apps.backend.services.account_access import authorize_account, authorize_admin
from apps.backend.services.token_revocation import is_revoked

ALGORITHM = "HS256"
ACCESS_TOKEN_EXPIRE_MINUTES = 60 * 24 * 7
PASSWORD_RESET_TOKEN_EXPIRE_MINUTES = 30
ph = PasswordHasher()
bearer_scheme = HTTPBearer(auto_error=False)


async def get_auth_db():
    """Share one authentication transaction per request; fail closed on DB errors."""
    if AsyncSessionLocal.kw.get("bind") is None:
        raise HTTPException(503, "Authentication database requires DATABASE_URL.")
    async with AsyncSessionLocal() as session:
        try:
            yield session
        except SQLAlchemyError:
            await session.rollback()
            raise HTTPException(503, "Authentication database unavailable; check configuration and migrations.") from None


def signing_key() -> str:
    # Resolve after dotenv has loaded, and never sign with a public fallback.
    key = os.environ.get("JWT_SECRET_KEY", "").strip()
    if not key or key == "your-secret-key-change-this-in-production":
        raise HTTPException(503, "JWT_SECRET_KEY must be configured.")
    return key


def unauthorized(detail: str = "Invalid or expired token.") -> HTTPException:
    return HTTPException(401, detail, headers={"WWW-Authenticate": "Bearer"})


def hash_password(password: str) -> str:
    return ph.hash(password)


def verify_password(plain_password: str, hashed_password: str) -> bool:
    try:
        return ph.verify(hashed_password, plain_password)
    except (VerificationError, InvalidHashError):
        return False


def _encode(data: dict[str, Any], expires_delta: timedelta) -> str:
    now = datetime.now(timezone.utc)
    payload = {**data, "iat": now, "exp": now + expires_delta, "jti": str(uuid4())}
    for claim, variable in (("iss", "JWT_ISSUER"), ("aud", "JWT_AUDIENCE")):
        if value := os.environ.get(variable, "").strip():
            payload[claim] = value
    return jwt.encode(payload, signing_key(), algorithm=ALGORITHM)


def create_access_token(data: dict[str, Any], expires_delta: timedelta | None = None) -> str:
    return _encode(
        {**data, "type": "access"},
        expires_delta if expires_delta is not None else timedelta(minutes=ACCESS_TOKEN_EXPIRE_MINUTES),
    )


def _decode(token: str) -> dict[str, Any]:
    issuer = os.environ.get("JWT_ISSUER", "").strip() or None
    audience = os.environ.get("JWT_AUDIENCE", "").strip() or None
    return jwt.decode(
        token, signing_key(), algorithms=[ALGORITHM], issuer=issuer, audience=audience,
        options={"require": ["exp", "sub"], "verify_aud": audience is not None},
    )


def decode_access_token(token: str) -> dict[str, Any]:
    try:
        payload = _decode(token)
        # Legacy login tokens have no type. Password-reset tokens are never credentials.
        if payload.get("type", "access") != "access" or not payload["sub"]:
            raise unauthorized()
        return payload
    except jwt.InvalidTokenError:
        raise unauthorized() from None


def bearer_token(
    credentials: HTTPAuthorizationCredentials | None = Depends(bearer_scheme),
) -> str:
    if credentials is None or credentials.scheme.lower() != "bearer":
        raise unauthorized("Bearer token required.")
    return credentials.credentials


def access_claims(token: str = Depends(bearer_token)) -> dict[str, Any]:
    return decode_access_token(token)


async def get_current_user(
    payload: dict = Depends(access_claims), token: str = Depends(bearer_token),
    db: AsyncSession = Depends(get_auth_db),
) -> dict[str, Any]:
    if await is_revoked(db, token):
        raise unauthorized("Token has been revoked.")
    account = await authorize_account(db, payload)
    return {**payload, "email": account["email"], "username": account["username"],
            "role": str(account["role"] or "user").lower()}


async def require_admin(
    current_user: dict = Depends(get_current_user), db: AsyncSession = Depends(get_auth_db),
) -> dict[str, Any]:
    return await authorize_admin(db, current_user)


def create_password_reset_token(email: str) -> str:
    return _encode({"sub": email, "type": "reset"}, timedelta(minutes=PASSWORD_RESET_TOKEN_EXPIRE_MINUTES))


def verify_reset_password_token(token: str) -> str | None:
    try:
        payload = _decode(token)
        return payload["sub"] if payload.get("type") == "reset" else None
    except jwt.InvalidTokenError:
        return None


verify_password_reset_token = verify_reset_password_token
