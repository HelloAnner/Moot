"""Regressions for concurrent identity creation and idle SSE."""
import asyncio
from types import SimpleNamespace
from unittest.mock import AsyncMock, MagicMock

import pytest
from sqlalchemy import select
from sqlalchemy.exc import IntegrityError
from starlette.middleware.gzip import GZipMiddleware
from starlette.requests import Request

from app import access
from app.models import User
from app.routers import events


def _miss_first_lookup(db, monkeypatch):
    """Simulate a stale SELECT; the subsequent INSERT hits the real constraint."""
    execute = db.execute
    missed = False

    def execute_after_race(*args, **kwargs):
        nonlocal missed
        if not missed:
            missed = True
            return SimpleNamespace(scalar_one_or_none=lambda: None)
        return execute(*args, **kwargs)

    monkeypatch.setattr(db, "execute", execute_after_race)


@pytest.mark.parametrize("invite", [False, True])
def test_user_creation_race_preserves_outer_transaction(db, monkeypatch, invite):
    winner = User(email="race@example.com", display_name="Existing name")
    db.add(winner)
    db.commit()
    winner_id = winner.id
    pending = User(email="unrelated@example.com")
    db.add(pending)
    _miss_first_lookup(db, monkeypatch)
    if invite:
        user = access.get_or_create_user_by_email(db, " RACE@example.com ")
    else:
        user = access.get_or_create_user(db, {
            "email": " RACE@example.com ", "firebase_uid": "verified-uid",
            "email_verified": True, "display_name": "Do not overwrite",
        })
        assert user.firebase_uid == "verified-uid"
        assert user.email_verified_at is not None
        assert user.last_login_at is not None
    assert user.id == winner_id
    assert user.display_name == "Existing name"
    db.commit()
    assert db.execute(select(User).where(User.email == pending.email)).scalar_one().id == pending.id
    assert len(db.execute(select(User)).scalars().all()) == 2


def test_user_creation_does_not_swallow_other_constraints(db):
    winner = User(email="existing@example.com")
    db.add(winner)
    db.commit()
    candidate = User(id=winner.id, email="different@example.com")
    db.expunge(winner)
    with pytest.raises(IntegrityError):
        access._insert_user_or_get_winner(db, candidate)
    assert db.execute(select(User)).scalar_one().email == "existing@example.com"


@pytest.mark.parametrize("invite", [False, True])
def test_new_user_remains_owned_by_caller_transaction(db, invite):
    if invite:
        access.get_or_create_user_by_email(db, "rollback@example.com")
    else:
        access.get_or_create_user(db, {"email": "rollback@example.com"})
    db.rollback()
    assert db.execute(select(User)).scalar_one_or_none() is None


@pytest.mark.asyncio
async def test_idle_sse_flushes_200_before_waiting_for_events(monkeypatch):
    # No Redis message or idle tick is available. Exercise compression too:
    # it otherwise buffers response.start until the first body chunk.
    never = asyncio.Event()

    async def quiet_subscription(_):
        await never.wait()
        yield None

    monkeypatch.setattr(events.cache, "subscribe_events", quiet_subscription)
    monkeypatch.setattr(events, "_authorize_event_stream", lambda *_: (
        ("workspace", SimpleNamespace(kind="machine"), None, set()), None,
    ))
    scope = {"type": "http", "method": "GET", "path": "/v1/events/stream",
             "headers": [(b"accept-encoding", b"gzip")], "asgi": {"spec_version": "2.4"}}
    response = await events.stream_events(Request(scope), network="workspace", channel=None,
                                         token=None, access_token=None, x_workspace_token="test", authorization=None)
    messages = []
    first_chunk = asyncio.Event()

    async def send(message):
        messages.append(message)
        if message["type"] == "http.response.body" and message.get("body"):
            first_chunk.set()

    async def receive():
        await never.wait()

    task = asyncio.create_task(GZipMiddleware(response, minimum_size=1000)(scope, receive, send))
    try:
        await asyncio.wait_for(first_chunk.wait(), timeout=1)
        assert messages[0]["status"] == 200
        assert messages[1]["body"] == b": connected\n\n"
        assert not task.done()
    finally:
        task.cancel()
        with pytest.raises(asyncio.CancelledError):
            await task
