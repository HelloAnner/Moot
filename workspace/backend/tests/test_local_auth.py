import secrets
from datetime import datetime, timedelta, timezone

import pytest
from app.config import config
from app.local_auth import hash_password, verify_password
from app.models import User, Workspace, WorkspaceCollaborator, WorkspaceInvite, WorkspaceMembership
from app.scripts.local_auth import main
from sqlalchemy import select


@pytest.fixture(autouse=True)
def enable_local_auth(monkeypatch):
    from app import local_auth

    monkeypatch.setattr(config, "LOCAL_AUTH", True)
    monkeypatch.setattr(config, "WORKSPACE_SESSION_SECRET", secrets.token_urlsafe(48))
    monkeypatch.setattr(config, "FRONTEND_BASE_URL", "http://testserver")
    monkeypatch.setattr(local_auth, "_LOGIN_COUNTERS", local_auth.OrderedDict())


PASSWORD = "example-password"


def bearer(token):
    return {"Authorization": f"Bearer {token}"}


def bootstrap(capsys, name="Moot", email="owner@example.com"):
    main(["bootstrap", "--email", email, "--create-workspace", name])
    return capsys.readouterr().out.strip().rsplit("/", 1)[-1]


def register(client, token, password=PASSWORD):
    return client.post(f"/v1/invites/{token}/register", json={"password": password})


def login(client, email, password=PASSWORD):
    return client.post("/v1/auth/login", json={"email": email, "password": password})


def invite(client, owner, email, role="member"):
    response = client.post(
        f"/v1/workspaces/{owner['slug']}/invites",
        json={"email": email, "role": role},
        headers=bearer(owner["session_token"]),
    )
    assert response.status_code == 200
    return response.json()["data"]["url"].rsplit("/", 1)[-1]


def test_scrypt_hash():
    encoded = hash_password(PASSWORD)
    assert encoded.startswith("scrypt$32768$8$1$")
    assert encoded != hash_password(PASSWORD)
    assert verify_password(PASSWORD, encoded)
    assert not verify_password("incorrect-password", encoded)
    assert not verify_password(PASSWORD, None)
    assert not verify_password(PASSWORD, "scrypt$1048576$8$1$bad$bad")
    with pytest.raises(ValueError):
        hash_password("short")


def test_login_and_rate_limits(client, capsys):
    register(client, bootstrap(capsys)).raise_for_status()
    unknown = login(client, "unknown@example.com")
    wrong = login(client, "owner@example.com", "wrong-password")
    assert wrong.status_code == unknown.status_code == 401
    assert wrong.json() == unknown.json()
    assert login(client, " OWNER@EXAMPLE.COM ").status_code == 200
    for _ in range(7):
        assert login(client, "unknown@example.com").status_code == 401
    assert login(client, "another@example.com").status_code == 429


def test_rate_limit_is_also_per_email(monkeypatch):
    from app.local_auth import login_limited

    monkeypatch.setattr("app.local_auth.cache.increment_with_expiry", lambda *_: None)
    for number in range(10):
        assert not login_limited(f"ip-{number}", "someone@example.com")
    assert login_limited("new-ip", "someone@example.com")
    assert not login_limited("new-ip", "another@example.com")


def test_register_invited_owner_and_member(client, capsys, db):
    setup = bootstrap(capsys)
    preview = client.get(f"/v1/invites/{setup}").json()["data"]
    assert preview["accountState"] == "needs_password"
    owner = register(client, setup).json()["data"]
    assert owner["role"] == "owner"
    assert register(client, setup).status_code == 400

    member_email = "member@example.com"
    token = invite(client, owner, member_email)
    member = register(client, token).json()["data"]
    assert member["role"] == "member"
    assert member["slug"] == owner["slug"]
    same_email = invite(client, owner, member_email, "viewer")
    assert client.get(f"/v1/invites/{same_email}").json()["data"]["accountState"] == "has_password"
    assert register(client, same_email, "different-password").status_code == 409
    accepted = client.post(f"/v1/invites/{same_email}/accept", headers=bearer(member["session_token"]))
    assert accepted.json()["data"]["role"] == "member"
    assert client.post(f"/v1/invites/{same_email}/accept", headers=bearer(member["session_token"])).status_code == 400
    assert db.scalar(select(User).where(User.email == member_email)).password_hash != PASSWORD


def test_invites_and_workspace_require_personal_access(client, capsys, db):
    owner = register(client, bootstrap(capsys)).json()["data"]
    workspace = db.get(Workspace, owner["workspaceId"])
    headers = bearer(owner["session_token"])
    machine = {"X-Workspace-Token": workspace.password_hash}
    url = f"/v1/workspaces/{workspace.id}"
    assert client.post(f"{url}/invites", headers=headers, json={"role": "member"}).status_code == 400
    assert client.post(f"{url}/invites", headers=machine, json={"email": "x@example.com"}).status_code == 403
    assert client.post(f"{url}/claim", headers={**headers, **machine}).status_code == 404
    assert client.post("/v1/workspaces", json={"name": "Anonymous"}).status_code == 401
    assert client.get(url, headers=machine).status_code == 200
    assert client.post("/v1/auth/session", json={"custom_token": "unused"}).status_code == 404
    assert client.post("/v1/auth/apple-session", json={"identity_token": "unused"}).status_code == 404


def test_revoked_or_expired_invite_and_credential_redaction(client, capsys, db, caplog):
    owner = register(client, bootstrap(capsys)).json()["data"]
    token = invite(client, owner, "member@example.com")
    secret = "abc123"
    result = register(client, token, secret)
    assert result.status_code == 422
    assert secret not in result.text
    app_messages = [record.getMessage() for record in caplog.records if record.name.startswith("app.")]
    assert all(secret not in message and token not in message for message in app_messages)
    existing = db.scalar(select(WorkspaceInvite).where(WorkspaceInvite.token == token))
    existing.expires_at = datetime.now(timezone.utc) - timedelta(seconds=1)
    db.commit()
    assert register(client, token).status_code == 400


def test_password_change_and_cli_reset_revoke_sessions(client, capsys):
    email = "owner@example.com"
    owner = register(client, bootstrap(capsys)).json()["data"]
    previous = bearer(owner["session_token"])
    renewed = client.post("/v1/auth/session/renew", headers=previous).json()["data"]
    assert client.get("/v1/account/workspaces", headers=bearer(renewed["session_token"])).status_code == 200

    password = "a-different-password"
    change = client.post("/v1/auth/password", headers=previous, json={"current": PASSWORD, "new": password})
    assert change.status_code == 200
    changed = change.json()["data"]
    assert client.get("/v1/account/workspaces", headers=previous).status_code == 401
    assert client.post("/v1/auth/session/renew", headers=bearer(renewed["session_token"])).status_code == 401
    assert login(client, email, password).status_code == 200

    stale_invite = invite(client, changed | {"slug": owner["slug"]}, email, "viewer")
    main(["reset-password", "--email", email])
    reset = capsys.readouterr().out.strip().rsplit("/", 1)[-1]
    assert login(client, email, password).status_code == 401
    assert register(client, stale_invite).status_code == 400
    assert client.post("/v1/auth/session/renew", headers=bearer(changed["session_token"])).status_code == 401
    assert register(client, reset).json()["data"]["role"] == "owner"


def test_remove_member_clears_collaborator_reentry(client, capsys, db):
    owner = register(client, bootstrap(capsys)).json()["data"]
    email = "member@example.com"
    member = register(client, invite(client, owner, email)).json()["data"]
    headers = bearer(member["session_token"])
    prefix = f"/v1/workspaces/{owner['slug']}"
    assert client.get(prefix, headers=headers).status_code == 200
    assert client.get("/v1/account/workspaces", headers=headers).json()["data"][0]["token"] is None
    assert client.get(f"{prefix}/invites", headers=headers).status_code == 403
    stale_invite = invite(client, owner, email)
    db.add(WorkspaceCollaborator(workspace_id=owner["workspaceId"], email=email, role="editor"))
    db.commit()
    removed = client.delete(f"{prefix}/team/{email}", headers=bearer(owner["session_token"]))
    assert removed.status_code == 200
    assert db.scalar(select(WorkspaceCollaborator).where(WorkspaceCollaborator.email == email)) is None
    assert client.post(f"/v1/invites/{stale_invite}/accept", headers=headers).status_code == 400

    client.get("/v1/account/workspaces", headers=headers).raise_for_status()
    relogged = login(client, email).json()["data"]
    headers = bearer(relogged["session_token"])
    assert client.get("/v1/account/workspaces", headers=headers).json()["data"] == []
    assert client.get(prefix, headers=headers).status_code in (401, 403)


def test_remove_creator_transfers_legacy_marker(client, capsys, db):
    owner = register(client, bootstrap(capsys)).json()["data"]
    other_email = "second-owner@example.com"
    second = register(client, invite(client, owner, other_email)).json()["data"]
    prefix = f"/v1/workspaces/{owner['slug']}/team"
    assert (
        client.patch(
            f"{prefix}/{other_email}", headers=bearer(owner["session_token"]), json={"role": "owner"}
        ).status_code
        == 200
    )
    assert client.delete(f"{prefix}/owner@example.com", headers=bearer(second["session_token"])).status_code == 200
    workspace = db.get(Workspace, owner["workspaceId"])
    assert workspace.creator_email == other_email
    memberships = db.scalars(
        select(WorkspaceMembership).where(
            WorkspaceMembership.workspace_id == workspace.id,
        )
    ).all()
    assert len(memberships) == 1 and memberships[0].role == "owner"


@pytest.fixture()
def paired_member(client, capsys):
    owner = register(client, bootstrap(capsys)).json()["data"]
    email = "paired-member@example.com"
    member = register(client, invite(client, owner, email)).json()["data"]
    code = _pairing_code(client, owner, member)
    redeemed = client.post("/v1/nodes/redeem", json={"code": code, "node_key": "test-device"})
    redeemed.raise_for_status()
    return owner, member, redeemed.json()["data"]


def _pairing_code(client, owner, member):
    response = client.post(
        f"/v1/workspaces/{owner['slug']}/pairing-codes",
        headers=bearer(member["session_token"]),
    )
    response.raise_for_status()
    return response.json()["data"]["code"]


def _remove_paired_member(client, owner, member):
    response = client.delete(
        f"/v1/workspaces/{owner['slug']}/team/{member['email']}",
        headers=bearer(owner["session_token"]),
    )
    response.raise_for_status()


def test_revoked_member_device_loses_workspace_and_lifecycle_access(client, paired_member, db, monkeypatch):
    owner, member, device = paired_member
    token = device["token"]
    headers = {"X-Workspace-Token": token}
    workspace_url = f"/v1/workspaces/{owner['slug']}"
    node_heartbeat = {"node_id": device["nodeId"]}
    params = {"network": owner["slug"]}
    cached = {}
    monkeypatch.setattr("app.cache.get_bytes", cached.get)
    monkeypatch.setattr("app.cache.set_bytes", lambda key, value, ttl_seconds: cached.__setitem__(key, value))

    assert client.get(workspace_url, headers=headers).status_code == 200
    assert client.post("/v1/token/resolve", json={"token": token}).status_code == 200
    assert client.get("/v1/events", params=params, headers=headers).status_code == 200
    assert client.post("/v1/nodes/heartbeat", json=node_heartbeat, headers=headers).status_code == 200
    join = client.post("/v1/join", json={"token": token, "network": owner["slug"], "agent_name": "device-agent"})
    join.raise_for_status()
    heartbeat = {
        "network": owner["slug"],
        "agent_name": "device-agent",
        "session_id": join.json()["data"]["session_id"],
    }
    assert client.post("/v1/heartbeat", json=heartbeat, headers=headers).status_code == 200
    unused_code = _pairing_code(client, owner, member)

    _remove_paired_member(client, owner, member)
    db.add(WorkspaceCollaborator(workspace_id=owner["workspaceId"], email=member["email"], role="editor"))
    db.commit()

    assert client.get(workspace_url, headers=headers).status_code in (401, 403)
    assert client.post("/v1/token/resolve", json={"token": token}).status_code == 404
    assert client.get("/v1/events", params=params, headers=headers).status_code == 401
    assert client.post("/v1/nodes/heartbeat", json=node_heartbeat, headers=headers).status_code == 401
    assert client.post("/v1/heartbeat", json=heartbeat, headers=headers).status_code == 401
    assert client.post("/v1/heartbeat", json=heartbeat).status_code == 401
    assert (
        client.post(
            "/v1/join", json={"token": token, "network": owner["slug"], "agent_name": "device-agent"}
        ).status_code
        == 401
    )
    assert client.post("/v1/nodes/redeem", json={"code": unused_code, "node_key": "unused-device"}).status_code == 403


def test_device_token_works_again_after_owner_rejoins(client, paired_member):
    owner, member, device = paired_member
    headers = {"X-Workspace-Token": device["token"]}
    url = f"/v1/workspaces/{owner['slug']}"
    _remove_paired_member(client, owner, member)
    assert client.get(url, headers=headers).status_code in (401, 403)
    token = invite(client, owner, member["email"])
    response = client.post(f"/v1/invites/{token}/accept", headers=bearer(member["session_token"]))
    response.raise_for_status()
    assert client.get(url, headers=headers).status_code == 200
    assert client.post("/v1/token/resolve", json={"token": device["token"]}).status_code == 200
    assert client.post("/v1/nodes/heartbeat", json={"node_id": device["nodeId"]}, headers=headers).status_code == 200


def test_ownerless_device_and_shared_tokens_keep_access(client, capsys, db):
    from app.models import Node

    owner = register(client, bootstrap(capsys)).json()["data"]
    workspace = db.get(Workspace, owner["workspaceId"])
    device_token = secrets.token_urlsafe(32)
    db.add(Node(workspace_id=workspace.id, node_key="legacy", owner_email=None, token=device_token))
    db.commit()
    for token in (device_token, workspace.password_hash):
        headers = {"X-Workspace-Token": token}
        assert client.get(f"/v1/workspaces/{owner['slug']}", headers=headers).status_code == 200
        assert client.post("/v1/token/resolve", json={"token": token}).status_code == 200


@pytest.mark.asyncio
async def test_open_device_event_stream_stops_before_sending_an_event_after_revocation(
    client, paired_member, monkeypatch
):
    from types import SimpleNamespace
    from unittest.mock import AsyncMock

    from app.routers.events import stream_events

    async def events(_channel):
        yield b'{"id":"before-removal","type":"workspace.message.posted"}'
        yield b'{"id":"after-removal","type":"workspace.message.posted"}'

    owner, member, device = paired_member
    monkeypatch.setattr("app.cache.subscribe_events", events)
    request = SimpleNamespace(is_disconnected=AsyncMock(return_value=False))
    stream = await stream_events(
        request,
        network=owner["slug"],
        channel=None,
        token=None,
        access_token=None,
        x_workspace_token=device["token"],
        authorization=None,
    )
    body = stream.body_iterator
    assert "connected" in await anext(body)
    assert "before-removal" in await anext(body)
    _remove_paired_member(client, owner, member)
    with pytest.raises(StopAsyncIteration):
        await anext(body)
