"""Signed workspace sessions issued by local account authentication."""

import logging
import secrets
import time
from typing import Optional

from app.config import config
from app.request_auth import request_cached

logger = logging.getLogger(__name__)
_SESSION_ISSUER = "openagents-workspace"
_SESSION_ALG = "HS256"


def workspace_session_enabled() -> bool:
    return bool(config.WORKSPACE_SESSION_SECRET)


def mint_workspace_session(claims: dict, auth_time: Optional[int] = None, ttl_seconds: Optional[int] = None) -> tuple:
    """Mint a workspace session JWT for verified identity claims.

    `auth_time` is when the user actually signed in (epoch seconds). A fresh
    sign-in leaves it unset and it becomes now; a renewal carries the original
    forward, which is what lets renew_workspace_session cap a session's total
    life.
    Returns (token, expires_at_epoch_seconds). Raises RuntimeError when no
    WORKSPACE_SESSION_SECRET is configured — callers must check
    workspace_session_enabled() first and respond 503 instead.
    """
    if not workspace_session_enabled():
        raise RuntimeError("WORKSPACE_SESSION_SECRET is not configured")
    import jwt

    now = int(time.time())
    exp = now + (ttl_seconds if ttl_seconds else max(1, config.WORKSPACE_SESSION_TTL_DAYS) * 86400)
    payload = {
        "iss": _SESSION_ISSUER,
        "sub": claims["email"],
        "email": claims["email"],
        "iat": now,
        "exp": exp,
        "auth_time": auth_time if auth_time is not None else now,
        "jti": secrets.token_urlsafe(16),
    }
    if claims.get("display_name"):
        payload["name"] = claims["display_name"]
    if claims.get("email_verified"):
        payload["email_verified"] = True
    if claims.get("amr") == "pwd":
        payload.update(amr="pwd", sep=claims["sep"], local_uid=claims["local_uid"])
    token = jwt.encode(payload, config.WORKSPACE_SESSION_SECRET, algorithm=_SESSION_ALG)
    return token, exp


def renew_workspace_session(token: str) -> Optional[tuple]:
    """Trade a still-valid workspace session for a fresh one.

    The new session carries the same identity and the original sign-in time,
    with a full TTL from now — so a client that renews while it is in use never
    reaches the expiry and never has to ask the user to sign in again.

    Returns (token, expires_at_epoch_seconds, claims), or None when the session
    is not ours, fails verification, has expired, or was started more than
    WORKSPACE_SESSION_MAX_AGE_DAYS ago.
    """
    decoded = _decode_workspace_session(token)
    if decoded is None:
        return None
    email = decoded["email"]

    # Sessions minted before auth_time existed fall back to their own iat.
    auth_time = decoded.get("auth_time") or decoded.get("iat")
    if not isinstance(auth_time, int):
        return None
    max_age = max(1, config.WORKSPACE_SESSION_MAX_AGE_DAYS) * 86400
    if int(time.time()) - auth_time > max_age:
        logger.info("session_auth: workspace session for %s is past its maximum age", email)
        return None

    claims = _workspace_session_claims(decoded)
    new_token, exp = mint_workspace_session(claims, auth_time=auth_time)
    return new_token, exp, claims


@request_cached
def _decode_workspace_session(token: str) -> Optional[dict]:
    if not workspace_session_enabled():
        return None
    try:
        import jwt

        decoded = jwt.decode(
            token,
            config.WORKSPACE_SESSION_SECRET,
            algorithms=[_SESSION_ALG],
            issuer=_SESSION_ISSUER,
            options={"require": ["exp", "iss", "email"]},
        )
    except Exception as e:
        logger.warning("session_auth: workspace session verification failed: %s", e)
        return None
    email = decoded.get("email") if isinstance(decoded, dict) else None
    if not isinstance(email, str) or not email.strip():
        return None

    email = email.strip().lower()
    if decoded.get("amr") == "pwd" or "sep" in decoded:
        from sqlalchemy import select
        from app.database import SessionLocal
        from app.models import User

        epoch = decoded.get("sep")
        user_id = decoded.get("local_uid")
        if type(epoch) is not int or not isinstance(user_id, str):
            return None
        with SessionLocal() as db:
            current_epoch = db.scalar(select(User.session_epoch).where(
                User.email == email,
                User.id == user_id,
                User.password_hash.is_not(None),
            ))
        if current_epoch != epoch:
            return None
    return {**decoded, "email": email}


def _workspace_session_claims(decoded: dict) -> dict:
    claims = {
        "provider": "workspace_session",
        "email": decoded["email"],
        "display_name": decoded.get("name"),
        "email_verified": decoded.get("email_verified") is True,
    }
    if decoded.get("amr") == "pwd":
        claims.update(amr="pwd", sep=decoded["sep"], local_uid=decoded["local_uid"])
    return claims


def verify_workspace_session(token: str) -> Optional[dict]:
    decoded = _decode_workspace_session(token)
    return _workspace_session_claims(decoded) if decoded is not None else None


def verify_identity_claims(token: str) -> Optional[dict]:
    return verify_workspace_session(token)


def verify_identity_token(token: str) -> Optional[str]:
    claims = verify_workspace_session(token)
    return claims["email"] if claims else None
