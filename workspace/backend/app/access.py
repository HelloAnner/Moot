# -*- coding: utf-8 -*-
"""Workspace access through a member session or a machine credential."""

import logging
import secrets
import sqlite3
from datetime import datetime, timezone
from typing import Optional

from sqlalchemy import exists, func, or_, select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session
from sqlalchemy.orm import Session as SqlaSession

from app.config import config
from app.session_auth import verify_identity_claims
from app.request_auth import request_cached
from app.models import Node, User, Workspace, WorkspaceMembership

logger = logging.getLogger(__name__)

# Role hierarchy, highest to lowest. Token/machine access is treated as
# owner-equivalent for min-role checks (fully trusted credential).
ROLE_RANK = {"guest": 0, "viewer": 1, "member": 2, "admin": 3, "owner": 4}


def _now() -> datetime:
    return datetime.now(timezone.utc)


def extract_bearer(authorization: Optional[str]) -> Optional[str]:
    """Extract the token from an `Authorization: Bearer <id>` header."""
    if authorization and authorization.lower().startswith("bearer "):
        return authorization[7:].strip()
    return None


def repeats_machine_token(token: Optional[str], authorization: Optional[str]) -> bool:
    """Older machine clients repeat X-Workspace-Token as a Bearer header.

    This only identifies the wire format; callers must still validate the
    credential against the requested workspace or connection.
    """
    bearer = extract_bearer(authorization)
    return bool(token and bearer and secrets.compare_digest(token.encode(), bearer.encode()))


def role_at_least(role: Optional[str], min_role: Optional[str]) -> bool:
    """True if `role` meets or exceeds `min_role` (None min_role = any role)."""
    if min_role is None:
        return role is not None
    return ROLE_RANK.get(role or "", -1) >= ROLE_RANK.get(min_role, 99)


# ---------------------------------------------------------------------------
# User resolution
# ---------------------------------------------------------------------------

def _insert_user_or_get_winner(db: Session, candidate: User) -> tuple[User, bool]:
    """Recover a concurrent first-login/invite without rolling back the caller.

    The unique email constraint arbitrates across workers. Only the losing
    insert is rolled back; identity backfills still run on the winning row.
    """
    # begin_nested flushes pending caller writes. Keep that outside the handler
    # so failures in those writes are never mistaken for our insertion race.
    connection = db.connection()
    if connection.dialect.name == "sqlite" and not connection.connection.driver_connection.in_transaction:
        # SQLite's legacy transaction mode does not BEGIN for SELECT/SAVEPOINT.
        # Releasing a first savepoint must not commit the user behind the caller.
        connection.exec_driver_sql("BEGIN")
    savepoint = db.begin_nested()
    try:
        with savepoint:
            db.add(candidate)
            db.flush()
    except IntegrityError as exc:
        constraint = getattr(getattr(exc.orig, "diag", None), "constraint_name", None)
        email_conflict = constraint == "uq_users_email" or (
            isinstance(exc.orig, sqlite3.IntegrityError)
            and str(exc.orig) == "UNIQUE constraint failed: users.email"
        )
        if not email_conflict:
            raise
        winner = db.execute(select(User).where(User.email == candidate.email)).scalar_one_or_none()
        if winner is None:
            raise
        return winner, False
    return candidate, True


def get_or_create_user(db: Session, claims: dict) -> Optional[User]:
    """Resolve (or lazily create) the User row for a verified identity.

    Keyed by normalized email. Opportunistically backfills the provider uid /
    display name on an existing row, and stamps last_login_at. Does NOT commit —
    the caller owns the transaction.
    """
    email = (claims.get("email") or "").strip().lower()
    if not email:
        return None
    if email.endswith("@guest.invalid"):
        # A reserved domain: existing messages may carry guest addresses
        # under it. No sign-in may ever claim one of them.
        return None

    user = db.execute(select(User).where(User.email == email)).scalar_one_or_none()
    verified = bool(claims.get("email_verified"))
    if user is None:
        user = User(
            email=email,
            display_name=claims.get("display_name"),
            avatar_url=claims.get("avatar_url"),
            last_login_at=_now(),
            email_verified_at=_now() if verified else None,
        )
        user, created = _insert_user_or_get_winner(db, user)
        if created:
            return user

    # Keep user-edited profile fields.
    if claims.get("display_name") and not user.display_name:
        user.display_name = claims["display_name"]
    # Share the verified provider photo as the default across workspaces.
    # A photo explicitly saved in Profile always takes precedence.
    if claims.get("avatar_url") and not user.avatar_url:
        user.avatar_url = claims["avatar_url"]
    # Verification only ever ratchets on: a later unverified token (e.g. the
    # China session path) must not un-verify an address.
    if verified and not user.email_verified_at:
        user.email_verified_at = _now()
    user.last_login_at = _now()
    return user


def resolve_current_user(db: Session, authorization: Optional[str]) -> Optional[User]:
    """Verify the bearer and return the (created/refreshed) User, or None."""
    bearer = extract_bearer(authorization)
    if not bearer:
        return None
    claims = verify_identity_claims(bearer)
    if not claims:
        return None
    return get_or_create_user(db, claims)


def get_or_create_user_by_email(db: Session, email: str) -> User:
    """Resolve (or create) a User row by email alone — for inviting a teammate
    who hasn't logged in yet. The row starts with no provider uid; it's
    backfilled by get_or_create_user the first time they actually sign in.
    Does NOT commit.
    """
    email = email.strip().lower()
    user = db.execute(select(User).where(User.email == email)).scalar_one_or_none()
    if user is None:
        user, _created = _insert_user_or_get_winner(db, User(email=email))
    return user


# ---------------------------------------------------------------------------
# Workspace roles
# ---------------------------------------------------------------------------

@request_cached(database=True)
def resolve_user_role(db: Session, workspace: Workspace, authorization: Optional[str]) -> Optional[str]:
    """Resolve a member's role from their workspace session."""
    bearer = extract_bearer(authorization)
    if not bearer:
        return None
    claims = verify_identity_claims(bearer)
    if not claims:
        return None
    email = (claims.get("email") or "").strip().lower()
    if not email:
        return None

    from app.services.permission_cache import cached
    return cached(db, "role", workspace.id, [email], lambda: _role_for_email(db, workspace, email))


def _role_for_email(db: Session, workspace: Workspace, email: str) -> Optional[str]:
    user = db.execute(select(User).where(User.email == email)).scalar_one_or_none()
    if user is not None:
        membership = db.execute(
            select(WorkspaceMembership).where(
                WorkspaceMembership.workspace_id == workspace.id,
                WorkspaceMembership.user_id == user.id,
            )
        ).scalar_one_or_none()
        if membership is not None:
            return membership.role

    return None


def node_owner_allows_token():
    """SQL condition for device trust, evaluated against current membership."""
    email = func.lower(func.trim(Node.owner_email))
    still_member = (
        select(WorkspaceMembership.user_id)
        .join(User, User.id == WorkspaceMembership.user_id)
        .where(WorkspaceMembership.workspace_id == Node.workspace_id, User.email == email)
        .correlate(Node)
        .exists()
    )
    return or_(Node.owner_email.is_(None), email == "", still_member)


def resolve_machine_token(db: Session, token: str):
    """Map a machine token to (workspace, node) — the single source of truth.

    Two credential classes exist: the shared workspace token
    (workspaces.password_hash, legacy + manual connections) and per-node
    tokens (nodes.token, minted at pairing redeem). Both this lookup and
    verify_workspace_access check the device owner's current membership.

    Returns (workspace, node|None), or (None, None) when the token matches
    nothing. `node` is set only for node tokens — callers use it to attribute
    joins to a device.
    """
    if not token:
        return None, None
    ws = db.execute(
        select(Workspace).where(
            Workspace.password_hash == token,
            Workspace.status != "deleted",
        )
    ).scalar_one_or_none()
    if ws is not None:
        return ws, None
    node = db.execute(select(Node).where(Node.token == token, node_owner_allows_token())).scalar_one_or_none()
    if node is not None:
        ws = db.execute(
            select(Workspace).where(
                Workspace.id == node.workspace_id,
                Workspace.status != "deleted",
            )
        ).scalar_one_or_none()
        if ws is not None:
            return ws, node
    return None, None


def verify_workspace_access(
    workspace: Workspace,
    token: Optional[str],
    authorization: Optional[str],
    db: Optional[Session] = None,
    min_role: Optional[str] = None,
) -> bool:
    """The single access check. See module docstring for the rule order.

    `db` is optional — when omitted it is derived from the workspace's own
    session (`object_session`), so the thin router wrappers keep their existing
    3-arg signature and no call site has to change. `min_role`
    (owner|admin|member|viewer) gates identity-based access; token (machine)
    access is fully trusted and bypasses the role check.
    """
    # 0. Deleted: no credential opens it.
    if workspace.status == "deleted":
        return False
    # A presented person identity is authoritative, even with a workspace token.
    if authorization and not repeats_machine_token(token, authorization):
        if db is None:
            db = SqlaSession.object_session(workspace)
        role = resolve_user_role(db, workspace, authorization) if db is not None else None
        return role is not None and role_at_least(role, min_role)

    # 1. Machine / legacy workspace token — fully trusted.
    if workspace.password_hash and token and token == workspace.password_hash:
        return True

    if db is None:
        db = SqlaSession.object_session(workspace)

    # 1b. Per-node token belonging to THIS workspace — the machine credential
    # minted at pairing redeem. Same full trust as the workspace token, but
    # scoped: another workspace's node token does not pass.
    if token and db is not None:
        node = db.execute(
            select(Node).where(
                Node.token == token,
                Node.workspace_id == workspace.id,
                node_owner_allows_token(),
            )
        ).scalar_one_or_none()
        if node is not None:
            # A limited connection (scope_channel set) is never workspace-wide
            # trust. This server makes none; an existing one is refused.
            return not node.scope_channel

    # 2. Member identity (membership row or legacy email match).
    if db is not None:
        role = resolve_user_role(db, workspace, authorization)
        if role is not None:
            return role_at_least(role, min_role)

    return False
