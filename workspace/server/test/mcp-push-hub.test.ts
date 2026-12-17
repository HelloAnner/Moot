import test from "node:test";
import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import { mcpPushHub } from "../src/mcp/mcp-push-hub.js";
import { listMcpToolDescriptors } from "../src/mcp/mcp-tools.js";

test("MCP tool catalog exposes task updates, notifications, mailbox ack and PR eval tools", () => {
  const names = new Set(listMcpToolDescriptors().map((t) => t.name));
  for (const required of [
    "moot_upsert_task",
    "moot_transition_task_status",
    "moot_send_mailbox",
    "moot_mark_mailbox_read",
    "moot_poll_notifications",
    "moot_list_prs",
    "moot_trigger_pr_eval",
    "moot_get_pr_eval_status",
  ]) {
    assert.ok(names.has(required), `Missing expected MCP tool: ${required}`);
  }
});

test("mcpPushHub proactively pushes JSON-RPC notifications/message and resources/updated to targeted MCP streams", () => {
  const chunksAnner: string[] = [];
  const chunksLevy: string[] = [];

  const mockRes = (sink: string[]) => {
    const emitter = new EventEmitter() as any;
    emitter.write = (chunk: string) => {
      sink.push(chunk);
      return true;
    };
    return emitter;
  };

  const resA = mockRes(chunksAnner);
  const resL = mockRes(chunksLevy);

  mcpPushHub.attachStream("sess-anner", { id: "u-anner", name: "Anner" }, resA);
  mcpPushHub.attachStream("sess-levy", { id: "u-levy", name: "Levy" }, resL);
  mcpPushHub.subscribeResource("sess-anner", "moot://projects/fx-agent/tasks");

  mcpPushHub.broadcastNotification({
    id: 42,
    projectSlug: "fx-agent",
    kind: "task_status_changed",
    severity: "info",
    actor: "Levy",
    recipient: "Anner",
    title: "T-014 状态变更为 done",
    summary: "Levy 已完成 T-014",
    resourceUris: ["moot://projects/fx-agent/tasks"],
    entityIds: ["T-014"],
    payload: { taskId: "T-014", status: "done" },
    ackedBy: [],
    createdAt: new Date().toISOString(),
  });

  // Anner receives both notifications/message (with SSE id: 42) and notifications/resources/updated
  assert.equal(chunksAnner.length, 2);
  assert.ok(chunksAnner[0].includes("id: 42"));
  assert.ok(chunksAnner[0].includes('"method":"notifications/message"'));
  assert.ok(chunksAnner[0].includes("T-014"));
  assert.ok(chunksAnner[1].includes('"method":"notifications/resources/updated"'));
  assert.ok(chunksAnner[1].includes("moot://projects/fx-agent/tasks"));

  // Levy does NOT receive a private notification addressed solely to Anner
  assert.equal(chunksLevy.length, 0);

  mcpPushHub.detachSession("sess-anner");
  mcpPushHub.detachSession("sess-levy");
});
