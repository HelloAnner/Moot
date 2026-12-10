"""Local account sign-in, password changes, and session renewal."""

import logging
from datetime import datetime, timezone
from typing import Optional

from fastapi import APIRouter, Depends, Header, Request
from pydantic import BaseModel, Field
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.access import extract_bearer
from app.database import get_db
from app.session_auth import (
    renew_workspace_session,
    verify_workspace_session,
    workspace_session_enabled,
)
from app.local_auth import (
    MAX_PASSWORD_LENGTH,
    MIN_PASSWORD_LENGTH,
    hash_password,
    local_sessions_enabled,
    login_limited,
    normalize_email,
    session_data,
    verify_password,
)
from app.models import User
from app.response import ResponseCode, json_response, success_response

logger = logging.getLogger(__name__)

router = APIRouter(prefix="/v1/auth", tags=["Auth"])


@router.post("/session/renew")
def renew_session(authorization: Optional[str] = Header(None)):
    if not workspace_session_enabled():
        return json_response(
            ResponseCode.INTERNAL_ERROR,
            "Workspace sessions are not enabled on this server",
            status_code=503,
        )

    bearer = None
    if authorization and authorization.lower().startswith("bearer "):
        bearer = authorization[7:].strip()
    renewed = renew_workspace_session(bearer) if bearer else None
    if not renewed:
        return json_response(
            ResponseCode.UNAUTHORIZED,
            "Session can no longer be renewed. Please sign in again.",
        )

    token, exp, claims = renewed
    logger.info("auth: renewed workspace session for %s", claims["email"])
    return success_response({
        "session_token": token,
        "expires_at": datetime.fromtimestamp(exp, tz=timezone.utc).isoformat(),
        "email": claims["email"],
        "display_name": claims.get("display_name"),
    })


class LocalLoginRequest(BaseModel):
    email: str = Field(max_length=254)
    password: str = Field(max_length=MAX_PASSWORD_LENGTH)


class ChangePasswordRequest(BaseModel):
    current: str = Field(max_length=MAX_PASSWORD_LENGTH)
    new: str = Field(min_length=MIN_PASSWORD_LENGTH, max_length=MAX_PASSWORD_LENGTH)


@router.post("/login")
def local_login(body: LocalLoginRequest, request: Request, db: Session = Depends(get_db)):
    if not local_sessions_enabled():
        return json_response(ResponseCode.INTERNAL_ERROR, "Local sessions are not configured", status_code=503)

    ip = request.client.host if request.client else "unknown"
    if login_limited(ip, body.email.strip().lower()):
        return json_response(ResponseCode.TOO_MANY_REQUESTS, "Too many login attempts. Try again later.")
    try:
        email = normalize_email(body.email)
    except ValueError:
        email = ""
    user = db.scalar(select(User).where(User.email == email)) if email else None
    if not verify_password(body.password, user.password_hash if user else None):
        return json_response(ResponseCode.UNAUTHORIZED, "Invalid email or password")

    user.last_login_at = datetime.now(timezone.utc)
    data = session_data(user)
    db.commit()
    return success_response(data)


@router.post("/password")
def change_password(
    body: ChangePasswordRequest,
    db: Session = Depends(get_db),
    authorization: Optional[str] = Header(None),
):
    bearer = extract_bearer(authorization)
    claims = verify_workspace_session(bearer) if bearer else None
    if not claims or claims.get("amr") != "pwd":
        return json_response(ResponseCode.UNAUTHORIZED, "Sign in to change your password")

    user = db.scalar(select(User).where(User.id == claims["local_uid"]).with_for_update())
    if user is None or user.session_epoch != claims["sep"] or not verify_password(body.current, user.password_hash):
        return json_response(ResponseCode.UNAUTHORIZED, "Invalid password or session")

    user.password_hash = hash_password(body.new)
    user.password_set_at = datetime.now(timezone.utc)
    user.session_epoch += 1
    data = session_data(user)
    db.commit()
    return success_response(data)
