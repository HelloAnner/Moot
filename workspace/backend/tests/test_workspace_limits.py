"""Caps on creating workspaces: per signed-in user, and per IP when anonymous."""
import pytest

from app.models import Workspace
from app.services import workspace_limits
from tests.test_people_messaging import people  # noqa: F401


@pytest.fixture
def limits(monkeypatch):
    monkeypatch.setattr(workspace_limits, "ANON_WORKSPACES_PER_HOUR", 3)
    monkeypatch.setattr(workspace_limits, "MAX_WORKSPACES_PER_USER", 2)
    monkeypatch.setattr(workspace_limits.cache, "_lazy_client", lambda: None)
    workspace_limits._local.clear()


def create(client, headers=None):
    return client.post("/v1/workspaces", json={"name": "w"}, headers=headers or {})


def test_signed_in_user_cap(client, db, workspace, people, limits):
    headers = {"Authorization": "Bearer mia"}
    owned_before = db.query(Workspace).filter(Workspace.creator_email == "mia@acme.test").count()
    for _ in range(2 - owned_before):
        assert create(client, headers).status_code == 200
    blocked = create(client, headers)
    assert blocked.status_code == 403
    assert blocked.json()["data"]["error_code"] == "workspace_limit_reached"
    # Signed-in users are not subject to the anonymous per-IP allowance.
    assert create(client, {"Authorization": "Bearer adam"}).status_code == 200


def test_archived_workspaces_do_not_count(client, db, workspace, people, limits):
    headers = {"Authorization": "Bearer vic"}
    for _ in range(2):
        assert create(client, headers).status_code == 200
    db.query(Workspace).filter(Workspace.creator_email == "vic@acme.test").update({"status": "archived"})
    db.commit()
    assert create(client, headers).status_code == 200
