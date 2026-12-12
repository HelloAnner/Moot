# -*- coding: utf-8 -*-
"""End-to-end tests for Moot Hub: All-Hands, Subjects, Router dispatch, Agent sovereignty, and Decision Inbox."""

from app.config import config
from app.models import EventRecord, User, WorkspaceMember, WorkspaceMembership
from app.session_auth import mint_workspace_session


def _auth_header(email: str, display_name: str = "User") -> dict:
    config.WORKSPACE_SESSION_SECRET = "test-secret-key-at-least-32-bytes-long!"
    token, _ = mint_workspace_session({"email": email, "display_name": display_name, "email_verified": True})
    return {"Authorization": f"Bearer {token}"}


def _add_member(db, workspace_id: str, email: str, display_name: str, role: str = "member"):
    user = User(email=email, display_name=display_name)
    db.add(user)
    db.flush()
    db.add(WorkspaceMembership(workspace_id=workspace_id, user_id=user.id, role=role))
    db.commit()


def test_all_hands_bootstrap_and_subject_sovereignty_flow(client, db, workspace):
    ws = workspace["slug"]
    _add_member(db, workspace["id"], "levy@example.com", "Levy")

    # Add two personal local agents owned by different humans.
    db.add(WorkspaceMember(workspace_id=workspace["id"], agent_name="anner-cc", display_name="Anner CC", owner_email="test@example.com", status="online"))
    db.add(WorkspaceMember(workspace_id=workspace["id"], agent_name="levy-codex", display_name="Levy Codex", owner_email="levy@example.com", status="online"))
    db.commit()

    anner_h = _auth_header("test@example.com", "Anner")
    levy_h = _auth_header("levy@example.com", "Levy")

    # 1. Both users automatically land in the default All-Hands subject with product guide announcement.
    boot_anner = client.get(f"/v1/moot/bootstrap?network={ws}", headers=anner_h)
    assert boot_anner.status_code == 200
    data_a = boot_anner.json()["data"]
    assert len(data_a["subjects"]) == 1
    all_hands = data_a["subjects"][0]
    assert all_hands["isAllHands"] is True
    assert all_hands["routerType"] == "all_hands"
    assert "收件箱" in all_hands["announcement"]

    # 2. Sovereignty check: Anner cannot bind Levy's local agent when creating a Subject.
    forbid = client.post(
        "/v1/moot/subjects",
        headers=anner_h,
        json={
            "network": ws,
            "title": "PR #142 鉴权改造",
            "router_type": "pr_review",
            "member_emails": ["levy@example.com"],
            "my_agent_name": "levy-codex",
        },
    )
    assert forbid.status_code == 403

    # 3. Anner creates PR Review Subject, inviting Levy (human only) and binding Anner's own local agent.
    created = client.post(
        "/v1/moot/subjects",
        headers=anner_h,
        json={
            "network": ws,
            "title": "PR #142 鉴权改造",
            "router_type": "pr_review",
            "member_emails": ["levy@example.com"],
            "my_agent_name": "anner-cc",
            "my_agent_policy": "confirm_before_act",
        },
    )
    assert created.status_code == 200
    subj = created.json()["data"]["subject"]
    ch_name = subj["channelName"]
    assert subj["routerType"] == "pr_review"
    assert "PR 评审流程说明书" in subj["announcement"]
    assert created.json()["data"]["invitedCount"] == 1

    # 4. Levy sees the Subject invitation in their Decision Inbox and accepts while binding their own local agent.
    boot_levy = client.get(f"/v1/moot/bootstrap?network={ws}", headers=levy_h).json()["data"]
    invites = [i for i in boot_levy["inbox"] if i["kind"] == "subject_invite" and i["status"] == "pending"]
    assert len(invites) == 1
    invite_id = invites[0]["id"]

    resp_join = client.post(
        f"/v1/moot/inbox/{invite_id}/respond-invite",
        headers=levy_h,
        json={
            "network": ws,
            "accept": True,
            "bound_agent_name": "levy-codex",
            "agent_policy": "confirm_before_act",
        },
    )
    assert resp_join.status_code == 200
    assert resp_join.json()["data"]["boundAgentName"] == "levy-codex"

    # 5. Human chat posts a PR URL: local coding agents stay insulated, Router returns a passive suggestion.
    msg_resp = client.post(
        f"/v1/moot/subjects/{ch_name}/messages",
        headers=anner_h,
        json={"network": ws, "content": "看下这个 PR https://bitbucket.org/team/repo/pull-requests/142"},
    )
    assert msg_resp.status_code == 200
    assert msg_resp.json()["data"]["dispatched"] is None
    assert msg_resp.json()["data"]["suggestion"] is not None

    # 6. Explicit `@Router` triggers isolated dispatch to both members' bound local agents & creates Decision Forms.
    trigger_resp = client.post(
        f"/v1/moot/subjects/{ch_name}/messages",
        headers=anner_h,
        json={"network": ws, "content": "@Router 重点审查鉴权续期边界 https://bitbucket.org/team/repo/pull-requests/142"},
    )
    assert trigger_resp.status_code == 200
    dispatched = trigger_resp.json()["data"]["dispatched"]
    assert dispatched is not None
    assert len(dispatched["dispatched"]) == 2

    # Verify isolated direct envelopes were emitted to each personal agent (not dumped into group chat).
    direct_envelopes = db.query(EventRecord).filter(
        EventRecord.network_id == workspace["id"],
        EventRecord.visibility == "direct",
    ).all()
    assert len(direct_envelopes) == 2

    # 7. Levy finds the Decision Form in pending Inbox and approves selected items.
    boot_levy2 = client.get(f"/v1/moot/bootstrap?network={ws}", headers=levy_h).json()["data"]
    forms = [i for i in boot_levy2["inbox"] if i["kind"] == "decision_form" and i["status"] == "pending"]
    assert len(forms) == 1
    form = forms[0]
    first_item_id = form["payload"]["items"][0]["id"]

    decided = client.post(
        f"/v1/moot/inbox/{form['id']}/decide",
        headers=levy_h,
        json={
            "network": ws,
            "decision": "approve",
            "selected_item_ids": [first_item_id],
            "note": "只发第一条高风险评论",
        },
    )
    assert decided.status_code == 200
    assert decided.json()["data"]["status"] == "archived"

    # 8. Announcement update works for members.
    ann = client.put(
        f"/v1/moot/subjects/{ch_name}/announcement",
        headers=anner_h,
        json={"network": ws, "announcement": "自定义 PR 评审说明书 v2"},
    )
    assert ann.status_code == 200
    assert ann.json()["data"]["announcement"] == "自定义 PR 评审说明书 v2"

    # 9. Precise invite link allows a third registered human to preview and join with self-managed policy.
    _add_member(db, workspace["id"], "bob@example.com", "Bob")
    bob_h = _auth_header("bob@example.com", "Bob")
    token = subj["inviteToken"]

    preview = client.get(f"/v1/moot/join/{token}?network={ws}", headers=bob_h)
    assert preview.status_code == 200
    assert preview.json()["data"]["title"] == "PR #142 鉴权改造"

    # Bob cannot bind Anner's agent when accepting by link.
    bad_join = client.post(
        f"/v1/moot/join/{token}",
        headers=bob_h,
        json={"network": ws, "accept": True, "bound_agent_name": "anner-cc"},
    )
    assert bad_join.status_code == 403

    good_join = client.post(
        f"/v1/moot/join/{token}",
        headers=bob_h,
        json={"network": ws, "accept": True, "bound_agent_name": None, "agent_policy": "human_only"},
    )
    assert good_join.status_code == 200
    assert good_join.json()["data"]["channelName"] == ch_name
