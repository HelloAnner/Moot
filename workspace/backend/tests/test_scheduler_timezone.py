# -*- coding: utf-8 -*-
"""The scheduler must survive a database that stores datetimes without a zone.

SQLite has no timestamptz, so a dev database used to hand back naive values
while `_fire_due` compared them against an aware `datetime.now(timezone.utc)`.
The routines' atomic claim raised TypeError every cycle and the timer loop
swallowed it, so no routine ever fired locally. (Timers survived — they fire
earlier in the same pass and set status on the loaded row instead of running a
criteria UPDATE — which is why the failure looked routine-specific.) The API
also serialized those naive values without an offset, which browsers read as
local time, so a routine created a minute ago showed up as overdue.
"""

import asyncio
import uuid
from datetime import datetime, timedelta, timezone

from sqlalchemy import select

from app.models import EventRecord, TimerRecord


def _headers(workspace):
    return {"X-Workspace-Token": workspace["token"]}




def _run_fire_due(monkeypatch, session_factory):
    """Run the scheduler's firing pass against the test database."""
    import app.database as database
    from app.main import _fire_due

    monkeypatch.setattr(database, "SessionLocal", session_factory)
    asyncio.run(_fire_due())




class TestFireDue:

    def test_a_due_timer_actually_fires(self, client, workspace, db, monkeypatch):
        from tests.conftest import TestingSessionLocal

        timer = TimerRecord(
            id=str(uuid.uuid4()), workspace_id=workspace["id"],
            channel_name=workspace["channel"]["name"], created_by="openagents:agent-alpha",
            message="wake up", delay_seconds=60,
            fires_at=datetime.now(timezone.utc) - timedelta(minutes=1),
            status="active",
        )
        db.add(timer)
        db.commit()

        _run_fire_due(monkeypatch, TestingSessionLocal)

        db.expire_all()
        refreshed = db.execute(
            select(TimerRecord).where(TimerRecord.id == timer.id)
        ).scalar_one()
        assert refreshed.status == "fired"
