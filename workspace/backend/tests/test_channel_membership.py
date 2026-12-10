# -*- coding: utf-8 -*-
"""
Tests for channel.join / channel.leave authorization + routine-channel lock.
"""


def _headers(workspace):
    return {"X-Workspace-Token": workspace["token"]}


def _post_event(client, workspace, *, etype, source, channel, agent_name):
    return client.post(
        "/v1/events",
        json={
            "type": etype,
            "source": source,
            "target": f"channel/{channel}",
            "network": workspace["id"],
            "payload": {"channel": channel, "agent_name": agent_name},
        },
        headers=_headers(workspace),
    )


class TestChannelJoinAuth:
    def test_human_can_invite(self, client, workspace):
        channel = workspace["channel"]["name"]
        resp = _post_event(
            client, workspace,
            etype="network.channel.join",
            source="human:user",
            channel=channel,
            agent_name="agent-alpha",
        )
        assert resp.status_code == 200, resp.text

    def test_unrelated_agent_cannot_invite(self, client, workspace):
        """Random openagents source can't add an agent to a channel they don't own."""
        channel = workspace["channel"]["name"]
        resp = _post_event(
            client, workspace,
            etype="network.channel.join",
            source="openagents:random-bystander",
            channel=channel,
            agent_name="agent-alpha",
        )
        assert resp.status_code == 403, resp.text
        assert "forbidden" in resp.json()["message"].lower()

    def test_agent_can_join_self(self, client, workspace):
        """An agent can join a channel as itself (the agent_name in payload)."""
        channel = workspace["channel"]["name"]
        resp = _post_event(
            client, workspace,
            etype="network.channel.join",
            source="openagents:agent-beta",
            channel=channel,
            agent_name="agent-beta",
        )
        assert resp.status_code == 200, resp.text

class TestChannelLeaveAuth:
    def test_human_can_remove(self, client, workspace):
        channel = workspace["channel"]["name"]
        resp = _post_event(
            client, workspace,
            etype="network.channel.leave",
            source="human:user",
            channel=channel,
            agent_name="agent-alpha",
        )
        assert resp.status_code == 200, resp.text

    def test_unrelated_agent_cannot_remove(self, client, workspace):
        channel = workspace["channel"]["name"]
        resp = _post_event(
            client, workspace,
            etype="network.channel.leave",
            source="openagents:random-bystander",
            channel=channel,
            agent_name="agent-alpha",
        )
        assert resp.status_code == 403, resp.text

    def test_agent_can_remove_self(self, client, workspace):
        channel = workspace["channel"]["name"]
        resp = _post_event(
            client, workspace,
            etype="network.channel.leave",
            source="openagents:agent-alpha",
            channel=channel,
            agent_name="agent-alpha",
        )
        assert resp.status_code == 200, resp.text
