"""Issue local account setup links from the server."""

import argparse
import secrets
from datetime import datetime, timedelta, timezone
from urllib.parse import urlsplit

from app.config import config
from app.database import SessionLocal
from app.local_auth import local_sessions_enabled, normalize_email
from app.models import User, Workspace, WorkspaceInvite, WorkspaceMembership
from app.services.legacy_ownership import workspace_owner_email
from sqlalchemy import select, update


def _issue_invite(db, workspace, email, role):
    invite = WorkspaceInvite(
        workspace_id=workspace.id,
        email=email,
        role=role,
        token=secrets.token_urlsafe(32),
        expires_at=datetime.now(timezone.utc) + timedelta(minutes=30),
    )
    db.add(invite)
    return f"{config.FRONTEND_BASE_URL.rstrip('/')}/invite/{invite.token}"


def _bootstrap(db, email, slug, name):
    if slug:
        workspace = db.scalar(
            select(Workspace)
            .where(
                Workspace.slug == slug,
                Workspace.status != "deleted",
            )
            .with_for_update()
        )
        if workspace is None:
            raise ValueError("Workspace not found")
        owner = workspace_owner_email(db, workspace)
        if owner and owner != email:
            raise ValueError("This workspace already has an owner")
        db.execute(
            update(WorkspaceInvite)
            .where(
                WorkspaceInvite.workspace_id == workspace.id,
                WorkspaceInvite.role == "owner",
                WorkspaceInvite.accepted_at.is_(None),
                WorkspaceInvite.revoked_at.is_(None),
            )
            .values(revoked_at=datetime.now(timezone.utc))
        )
    else:
        name = name.strip()
        if not name:
            raise ValueError("Workspace name is required")
        workspace = Workspace(
            name=name,
            slug=secrets.token_hex(4),
            password_hash=secrets.token_urlsafe(32),
            require_login=True,
        )
        db.add(workspace)
        db.flush()

    return _issue_invite(db, workspace, email, "owner")


def _reset_password(db, email, slug):
    query = (
        select(Workspace, WorkspaceMembership.role, User)
        .join(
            WorkspaceMembership,
            WorkspaceMembership.workspace_id == Workspace.id,
        )
        .join(User, User.id == WorkspaceMembership.user_id)
        .where(
            User.email == email,
            Workspace.status != "deleted",
        )
    )
    if slug:
        query = query.where(Workspace.slug == slug)
    rows = db.execute(query.limit(2).with_for_update(of=Workspace)).all()
    if not rows:
        raise ValueError("No active workspace membership for this email")
    if len(rows) != 1:
        raise ValueError("This account has multiple workspaces. Specify --workspace.")
    workspace, role, user = rows[0]

    # An older invitation must not become a password reset link.
    db.execute(
        update(WorkspaceInvite)
        .where(
            WorkspaceInvite.email == email,
            WorkspaceInvite.accepted_at.is_(None),
            WorkspaceInvite.revoked_at.is_(None),
        )
        .values(revoked_at=datetime.now(timezone.utc))
    )
    user = db.scalar(select(User).where(User.id == user.id).with_for_update().execution_options(populate_existing=True))
    user.password_hash = None
    user.password_set_at = None
    user.session_epoch += 1
    return _issue_invite(db, workspace, email, role)


def main(argv=None):
    parser = argparse.ArgumentParser(description=__doc__)
    commands = parser.add_subparsers(dest="command", required=True)
    bootstrap = commands.add_parser("bootstrap")
    bootstrap.add_argument("--email", required=True)
    target = bootstrap.add_mutually_exclusive_group(required=True)
    target.add_argument("--workspace", metavar="SLUG")
    target.add_argument("--create-workspace", metavar="NAME")
    reset = commands.add_parser("reset-password")
    reset.add_argument("--email", required=True)
    reset.add_argument("--workspace", metavar="SLUG")
    args = parser.parse_args(argv)

    if not config.LOCAL_AUTH or not local_sessions_enabled():
        parser.error("Set LOCAL_AUTH=1 and configure WORKSPACE_SESSION_SECRET")
    front = urlsplit(config.FRONTEND_BASE_URL)
    if (
        not front.netloc
        or front.scheme not in ("http", "https")
        or front.hostname
        in (
            "openagents.org",
            "workspace.openagents.org",
        )
    ):
        parser.error("Set FRONTEND_BASE_URL to the self-hosted workspace URL")
    try:
        email = normalize_email(args.email)
        with SessionLocal() as db:
            if args.command == "bootstrap":
                url = _bootstrap(db, email, args.workspace, args.create_workspace)
            else:
                url = _reset_password(db, email, args.workspace)
            db.commit()
    except ValueError as error:
        parser.error(str(error))
    print(url)


if __name__ == "__main__":
    main()
