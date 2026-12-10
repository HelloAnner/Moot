# -*- coding: utf-8 -*-
"""
/v1/leave and /v1/heartbeat credential checks.

"""

import pytest



def _join(client, workspace, name="agent-life"):
    resp = client.post("/v1/join", json={
        "agent_name": name,
        "token": workspace["token"],
        "network": workspace["id"],
    })
    assert resp.status_code == 200
    return name



class TestLeaveAuth:
    def test_leave_with_valid_token(self, client, workspace):
        name = _join(client, workspace)
        resp = client.post(
            "/v1/leave",
            json={"agent_name": name, "network": workspace["id"]},
            headers={"X-Workspace-Token": workspace["token"]},
        )
        assert resp.status_code == 200
        assert resp.json()["data"]["status"] == "offline"

    def test_leave_without_token_is_denied(self, client, workspace):
        name = _join(client, workspace)
        response = client.post("/v1/leave", json={"agent_name": name, "network": workspace["id"]})
        assert response.status_code == 401

    def test_leave_with_bad_token_rejected_when_enforced(
        self, client, workspace
    ):
        name = _join(client, workspace)
        resp = client.post(
            "/v1/leave",
            json={"agent_name": name, "network": workspace["id"]},
            headers={"X-Workspace-Token": "definitely-wrong-token"},
        )
        assert resp.status_code == 401
        # And the agent was not marked offline by the rejected call.
        resp = client.post(
            "/v1/leave",
            json={"agent_name": name, "network": workspace["id"]},
            headers={"X-Workspace-Token": workspace["token"]},
        )
        assert resp.status_code == 200

    def test_leave_with_valid_token_still_works_when_enforced(
        self, client, workspace
    ):
        name = _join(client, workspace)
        resp = client.post(
            "/v1/leave",
            json={"agent_name": name, "network": workspace["id"]},
            headers={"X-Workspace-Token": workspace["token"]},
        )
        assert resp.status_code == 200


class TestHeartbeatAuth:
    def test_heartbeat_with_valid_token(self, client, workspace):
        name = _join(client, workspace)
        resp = client.post(
            "/v1/heartbeat",
            json={"agent_name": name, "network": workspace["id"]},
            headers={"X-Workspace-Token": workspace["token"]},
        )
        assert resp.status_code == 200

    def test_heartbeat_without_token_is_denied(self, client, workspace):
        name = _join(client, workspace)
        response = client.post("/v1/heartbeat", json={"agent_name": name, "network": workspace["id"]})
        assert response.status_code == 401

    def test_heartbeat_with_bad_token_rejected_when_enforced(
        self, client, workspace
    ):
        name = _join(client, workspace)
        resp = client.post(
            "/v1/heartbeat",
            json={"agent_name": name, "network": workspace["id"]},
            headers={"X-Workspace-Token": "definitely-wrong-token"},
        )
        assert resp.status_code == 401
