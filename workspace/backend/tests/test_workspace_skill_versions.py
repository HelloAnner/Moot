"""Private skill versions stay available within their workspace."""

from app.models import WorkspaceSkillVersion


VALID_SKILL = b"""---
name: Release Notes Helper
description: Draft concise release notes from a git diff.
---
# Release Notes Helper
Summarize a change set and produce Markdown release notes.
"""


def _headers(workspace, bearer=None):
    headers = {"X-Workspace-Token": workspace["token"]}
    if bearer:
        headers["Authorization"] = f"Bearer {bearer}"
    return headers


def _upload_and_register(client, workspace, content=VALID_SKILL, suffix="md", slug="release-notes-helper"):
    content_type = "text/markdown" if suffix == "md" else "application/zip"
    uploaded = client.post(
        "/v1/files",
        files={"file": (f"release-notes.{suffix}", content, content_type)},
        data={"network": workspace["id"]},
        headers=_headers(workspace),
    )
    assert uploaded.status_code == 200, uploaded.text
    file_id = uploaded.json()["data"]["id"]
    registered = client.post(
        f"/v1/workspaces/{workspace['id']}/skills/custom",
        json={
            "file_id": file_id,
            "id": slug,
            "name": "Release Notes Helper",
            "description": "Draft concise release notes from a git diff.",
            "filename": f"release-notes.{suffix}",
        },
        headers=_headers(workspace),
    )
    assert registered.status_code == 200, registered.text
    return registered.json()["data"]


def _join_agent(client, workspace, name="claude", agent_type="claude"):
    response = client.post("/v1/join", json={
        "agent_name": name,
        "token": workspace["token"],
        "network": workspace["id"],
        "agent_type": agent_type,
    })
    assert response.status_code == 200, response.text


def test_new_private_version_is_the_one_sent_to_launcher(client, workspace, db):
    local = _upload_and_register(client, workspace, slug="release_notes_helper")
    v2_content = VALID_SKILL.replace(b"concise release notes", b"detailed release notes")
    uploaded = client.post(
        "/v1/files",
        files={"file": ("release-notes-v2.md", v2_content, "text/markdown")},
        data={"network": workspace["id"]},
        headers=_headers(workspace),
    )
    assert uploaded.status_code == 200, uploaded.text
    v2_file_id = uploaded.json()["data"]["id"]
    created = client.post(
        f"/v1/workspaces/{workspace['id']}/skills/custom/{local['workspace_skill_id']}/versions",
        json={"file_id": v2_file_id, "changelog": "Second private version"},
        headers=_headers(workspace),
    )
    assert created.status_code == 200, created.text
    v2 = created.json()["data"]
    assert v2["version"] == "2.0.0"

    _join_agent(client, workspace)
    installed = client.post(
        f"/v1/workspaces/{workspace['id']}/members/claude/skills/install",
        json={"skill_id": "release_notes_helper"},
        headers=_headers(workspace),
    )
    assert installed.status_code == 200, installed.text
    assert installed.json()["data"]["versionId"] == v2["version_id"]

    events = client.get(
        "/v1/events",
        params={
            "network": workspace["id"], "type": "workspace.agent.control",
            "target": "openagents:claude",
        },
        headers=_headers(workspace),
    ).json()["data"]["events"]
    payload = next(e for e in events if e["payload"].get("action") == "skill.install")["payload"]["skill"]
    assert payload["file_id"] == v2_file_id
    assert payload["version_id"] == v2["version_id"]
    latest = db.get(WorkspaceSkillVersion, v2["version_id"])
    assert latest.file_id == v2_file_id


def test_private_version_timeline_is_listable(client, workspace):
    local = _upload_and_register(client, workspace)
    uploaded = client.post(
        "/v1/files",
        files={"file": ("v2.md", VALID_SKILL.replace(b"concise", b"detailed"), "text/markdown")},
        data={"network": workspace["id"]},
        headers=_headers(workspace),
    )
    v2_file_id = uploaded.json()["data"]["id"]
    client.post(
        f"/v1/workspaces/{workspace['id']}/skills/custom/{local['workspace_skill_id']}/versions",
        json={"file_id": v2_file_id, "changelog": "Sharper wording"},
        headers=_headers(workspace),
    )

    listed = client.get(
        f"/v1/workspaces/{workspace['id']}/skills/custom/{local['workspace_skill_id']}/versions",
        headers=_headers(workspace),
    )
    assert listed.status_code == 200, listed.text
    data = listed.json()["data"]
    assert [v["version"] for v in data["versions"]] == ["2.0.0", "1.0.0"]
    assert data["versions"][0]["changelog"] == "Sharper wording"
    assert data["versions"][0]["file_id"] == v2_file_id
    assert data["latest_version_id"] == data["versions"][0]["version_id"]
