import test from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import type { AddressInfo } from "node:net";
import { createApp } from "../src/index.js";
import { closePool, dbQuery } from "../src/db/pool.js";
import { ensureDatabaseSchema, resetSchemaCacheForTests } from "../src/db/migrate.js";
import { ensureDemoSeed } from "../src/store/seed.js";
import { createProjectFolder, readTask, writeTaskMemo } from "../src/store/project-store.js";
import {
  areResourceKeysConflicting,
  listActiveProjectLocks,
} from "../src/store/lock-store.js";
import { setMootChatTestRunnerForTests } from "../src/agent/moot-runtime.js";

let server: http.Server;
let baseUrl = "";
const cleanupSlugs: string[] = [];
const cleanupUserIds: string[] = [];

async function apiJson(
  pathName: string,
  opts: {
    method?: string;
    token?: string;
    bearer?: string;
    headers?: Record<string, string>;
    body?: any;
  } = {}
) {
  const headers: Record<string, string> = {
    "Content-Type": "application/json",
    ...(opts.token ? { "x-moot-token": opts.token } : {}),
    ...(opts.bearer ? { Authorization: `Bearer ${opts.bearer}` } : {}),
    ...(opts.headers || {}),
  };
  const res = await fetch(`${baseUrl}${pathName}`, {
    method: opts.method || "GET",
    headers,
    body: opts.body !== undefined ? JSON.stringify(opts.body) : undefined,
  });
  const text = await res.text();
  let json: any = null;
  try {
    json = text ? JSON.parse(text) : null;
  } catch {
    json = text;
  }
  return { status: res.status, headers: res.headers, json };
}

async function mcpRpc(
  bearer: string | null,
  rpcBody: any,
  sessionId?: string
) {
  const headers: Record<string, string> = {
    "Content-Type": "application/json",
    ...(bearer ? { Authorization: `Bearer ${bearer}` } : {}),
    ...(sessionId ? { "Mcp-Session-Id": sessionId } : {}),
  };
  const res = await fetch(`${baseUrl}/mcp`, {
    method: "POST",
    headers,
    body: JSON.stringify(rpcBody),
  });
  const text = await res.text();
  let json: any = null;
  try {
    json = text ? JSON.parse(text) : null;
  } catch {
    json = text;
  }
  return {
    status: res.status,
    sessionId: res.headers.get("mcp-session-id"),
    json,
  };
}

function parseMcpToolPayload(rpcJson: any) {
  const txt = rpcJson?.result?.content?.[0]?.text || "{}";
  return {
    isError: Boolean(rpcJson?.result?.isError),
    data: JSON.parse(txt),
  };
}

test.before(async () => {
  assert.ok(
    process.env.DATABASE_URL,
    "DATABASE_URL must be set to a real PostgreSQL instance for invite/MCP/lock tests"
  );
  resetSchemaCacheForTests();
  await ensureDatabaseSchema(true);
  await ensureDemoSeed();

  const app = createApp();
  server = http.createServer(app);
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", () => resolve()));
  const addr = server.address() as AddressInfo;
  baseUrl = `http://127.0.0.1:${addr.port}`;
});

test.after(async () => {
  setMootChatTestRunnerForTests(null);
  for (const slug of cleanupSlugs) {
    await dbQuery("DELETE FROM projects WHERE slug = $1", [slug]).catch(() => {});
  }
  for (const uid of cleanupUserIds) {
    await dbQuery("DELETE FROM users WHERE id = $1", [uid]).catch(() => {});
  }
  if (server) {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
  await closePool();
});

test("Lock key hierarchy conflict matrix", () => {
  assert.equal(areResourceKeysConflicting("project:demo:global", "project:demo:task:T-001"), true);
  assert.equal(areResourceKeysConflicting("project:demo:task:T-001", "project:demo:global"), true);
  assert.equal(areResourceKeysConflicting("project:demo:tasks", "project:demo:task:T-001"), true);
  assert.equal(areResourceKeysConflicting("project:demo:dag:all", "project:demo:dag:root"), true);
  assert.equal(
    areResourceKeysConflicting("project:demo:architecture", "project:demo:dag:domain-order"),
    true
  );
  assert.equal(areResourceKeysConflicting("project:demo:task:T-001", "project:demo:task:T-002"), false);
  assert.equal(areResourceKeysConflicting("project:a:global", "project:b:global"), false);
});

test("Invite links, member sync, strict admin 403 permissions & 10-year passwordless session", async () => {
  const slug = `invite-test-${Date.now().toString(36)}`;
  cleanupSlugs.push(slug);

  await createProjectFolder({
    slug,
    name: "协作测试空间",
    createdBy: "Anner",
    members: [
      { id: "m-anner-sync", name: "Anner（测试）", role: "架构负责人", avatarColor: "#C46A4A" },
      { id: "m-levy-sync", name: "Levy（测试）", role: "后端引擎", avatarColor: "#4D7B62" },
      { id: "m-mira-sync", name: "Mira（测试）", role: "治理与测试", avatarColor: "#7c3aed" },
      { id: "m-noah-sync", name: "Noah", role: "前端架构", avatarColor: "#0891b2" },
    ],
  });

  // 1. Admin login (Anner)
  const adminLogin = await apiJson("/v1/auth/login", {
    method: "POST",
    body: { email: "anner@moot.studio", password: "moot1234" },
  });
  assert.equal(adminLogin.status, 200);
  assert.equal(adminLogin.json.user.isSuperAdmin, true);
  const adminToken = adminLogin.json.token as string;

  // 2. Admin lists invites -> syncs all 4 project members cleanly without duplicating u-anner / u-levy
  const invRes = await apiJson(`/v1/auth/invites?project=${encodeURIComponent(slug)}`, {
    token: adminToken,
  });
  assert.equal(invRes.status, 200);
  assert.equal(invRes.json.invites.length, 4);

  const annerInv = invRes.json.invites.find((i: any) => i.name === "Anner");
  const miraInv = invRes.json.invites.find((i: any) => i.name === "Mira");
  const noahInv = invRes.json.invites.find((i: any) => i.name === "Noah");
  assert.ok(annerInv && miraInv && noahInv);
  assert.equal(annerInv.userId, "u-anner", "Anner should reuse existing admin account");
  assert.equal(annerInv.isSuperAdmin, true, "Anner must retain isSuperAdmin=true");
  assert.equal(miraInv.isSuperAdmin, false, "Synced member must be non-admin");
  assert.match(miraInv.inviteToken, /^moot_inv_/);
  cleanupUserIds.push(miraInv.userId, noahInv.userId);

  // 3. Passwordless invite-login for Mira -> creates 10-year session in PG `sessions`
  const redeemRes = await apiJson("/v1/auth/invite-login", {
    method: "POST",
    body: { inviteToken: miraInv.inviteToken, projectSlug: slug },
  });
  assert.equal(redeemRes.status, 200);
  assert.equal(redeemRes.json.user.name, "Mira");
  assert.equal(redeemRes.json.user.isSuperAdmin, false);
  assert.equal(redeemRes.json.projectSlug, slug);
  const miraSessionToken = redeemRes.json.token as string;

  const sessRow = await dbQuery("SELECT expires_at FROM sessions WHERE token = $1", [
    miraSessionToken,
  ]);
  assert.equal(sessRow.rows.length, 1);
  const yearsRemaining =
    (new Date(sessRow.rows[0].expires_at).getTime() - Date.now()) / (365 * 24 * 3600 * 1000);
  assert.ok(yearsRemaining >= 9.5, `expected ~10y session, got ${yearsRemaining.toFixed(2)}y`);

  // Verify `/v1/auth/me` with Mira's persistent token
  const miraMe = await apiJson("/v1/auth/me", { token: miraSessionToken });
  assert.equal(miraMe.status, 200);
  assert.equal(miraMe.json.user.name, "Mira");

  // 4. Non-admin Mira MUST get 403 Forbidden on all admin invite / member management APIs
  const forbiddenList = await apiJson(`/v1/auth/invites?project=${encodeURIComponent(slug)}`, {
    token: miraSessionToken,
  });
  assert.equal(forbiddenList.status, 403);

  const forbiddenRotate = await apiJson(`/v1/auth/invites/${miraInv.userId}/rotate`, {
    method: "POST",
    token: miraSessionToken,
    body: { projectSlug: slug },
  });
  assert.equal(forbiddenRotate.status, 403);

  const forbiddenAddMember = await apiJson(`/v1/projects/${slug}/members`, {
    method: "POST",
    token: miraSessionToken,
    body: { name: "UnauthorizedGuy" },
  });
  assert.equal(forbiddenAddMember.status, 403);

  const forbiddenRotateOtherMcp = await apiJson("/v1/auth/mcp-token/rotate", {
    method: "POST",
    token: miraSessionToken,
    body: { userId: "u-anner" },
  });
  assert.equal(forbiddenRotateOtherMcp.status, 403);

  // 5. Mira CAN fetch and rotate her own MCP token
  const miraMcp1 = await apiJson("/v1/auth/mcp-config", { token: miraSessionToken });
  assert.equal(miraMcp1.status, 200);
  assert.match(miraMcp1.json.mcpToken, /^moot_mcp_/);

  const miraMcp2 = await apiJson("/v1/auth/mcp-token/rotate", {
    method: "POST",
    token: miraSessionToken,
    body: {},
  });
  assert.equal(miraMcp2.status, 200);
  assert.notEqual(miraMcp2.json.mcpToken, miraMcp1.json.mcpToken);

  // 6. Admin rotates Mira's invite token -> old token fails (401), new token succeeds
  const rotated = await apiJson(`/v1/auth/invites/${miraInv.userId}/rotate`, {
    method: "POST",
    token: adminToken,
    body: { projectSlug: slug },
  });
  assert.equal(rotated.status, 200);
  assert.notEqual(rotated.json.inviteToken, miraInv.inviteToken);

  const oldRedeem = await apiJson("/v1/auth/invite-login", {
    method: "POST",
    body: { inviteToken: miraInv.inviteToken },
  });
  assert.equal(oldRedeem.status, 401);

  const newRedeem = await apiJson("/v1/auth/invite-login", {
    method: "POST",
    body: { inviteToken: rotated.json.inviteToken },
  });
  assert.equal(newRedeem.status, 200);

  // 7. Admin adds a new member via invite panel API
  const added = await apiJson(`/v1/projects/${slug}/members`, {
    method: "POST",
    token: adminToken,
    body: { name: "Quinn", role: "QA 自动化" },
  });
  assert.equal(added.status, 201);
  assert.equal(added.json.invite.name, "Quinn");
  assert.match(added.json.invite.inviteToken, /^moot_inv_/);
  cleanupUserIds.push(added.json.invite.userId);
});

test("Streamable HTTP /mcp protocol, identity binding, full 22 tools & moot_chat orchestration", async () => {
  const slug = `mcp-test-${Date.now().toString(36)}`;
  cleanupSlugs.push(slug);

  await createProjectFolder({
    slug,
    name: "MCP 联调项目",
    createdBy: "Anner",
    members: [
      { id: "u-anner", name: "Anner", role: "架构与全栈", avatarColor: "#C46A4A" },
      { id: "u-levy", name: "Levy", role: "后端工程师", avatarColor: "#4D7B62" },
    ],
    prdContent: "# MCP 联调项目 PRD\n\n## 1. 核心目标 {#sec-goal}\n验证全功能 MCP 协议与检索关键字 `MOOT_SEARCH_NEEDLE`。\n",
  });

  // Get Anner & Levy real MCP tokens via /v1/auth/mcp-config
  const annerLogin = await apiJson("/v1/auth/login", {
    method: "POST",
    body: { email: "anner@moot.studio", password: "moot1234" },
  });
  const levyLogin = await apiJson("/v1/auth/login", {
    method: "POST",
    body: { email: "levy@moot.studio", password: "moot1234" },
  });
  const annerMcp = (await apiJson("/v1/auth/mcp-config", { token: annerLogin.json.token })).json
    .mcpToken as string;
  const levyMcp = (await apiJson("/v1/auth/mcp-config", { token: levyLogin.json.token })).json
    .mcpToken as string;

  // 1. Missing or invalid Bearer token -> 401
  const noAuth = await mcpRpc(null, { jsonrpc: "2.0", id: 1, method: "ping" });
  assert.equal(noAuth.status, 401);
  const badAuth = await mcpRpc("moot_mcp_invalid_token", { jsonrpc: "2.0", id: 1, method: "ping" });
  assert.equal(badAuth.status, 401);

  // 2. initialize -> notifications/initialized -> ping -> tools/list
  const initRes = await mcpRpc(annerMcp, {
    jsonrpc: "2.0",
    id: 1,
    method: "initialize",
    params: {
      protocolVersion: "2025-03-26",
      capabilities: {},
      clientInfo: { name: "test-client", version: "1.0.0" },
    },
  });
  assert.equal(initRes.status, 200);
  assert.ok(initRes.sessionId);
  assert.equal(initRes.json.result.serverInfo.name, "moot-mcp");

  const notifRes = await mcpRpc(
    annerMcp,
    { jsonrpc: "2.0", method: "notifications/initialized" },
    initRes.sessionId!
  );
  assert.equal(notifRes.status, 202);

  const pingRes = await mcpRpc(annerMcp, { jsonrpc: "2.0", id: 2, method: "ping" }, initRes.sessionId!);
  assert.equal(pingRes.status, 200);
  assert.deepEqual(pingRes.json.result, {});

  const listRes = await mcpRpc(annerMcp, { jsonrpc: "2.0", id: 3, method: "tools/list" }, initRes.sessionId!);
  const toolNames = (listRes.json.result.tools as Array<{ name: string }>).map((t) => t.name);
  assert.equal(toolNames.length, 22);
  for (const required of [
    "moot_whoami",
    "moot_list_projects",
    "moot_get_project_overview",
    "moot_get_dag",
    "moot_list_tasks",
    "moot_get_my_tasks",
    "moot_read_document",
    "moot_search_documents",
    "moot_list_mailbox",
    "moot_upsert_task",
    "moot_transition_task_status",
    "moot_upsert_dag_node",
    "moot_upsert_dag_edge",
    "moot_remove_dag_node",
    "moot_auto_layout",
    "moot_upload_document",
    "moot_save_domain_or_contract",
    "moot_send_mailbox",
    "moot_chat",
    "moot_acquire_lock",
    "moot_release_lock",
    "moot_list_locks",
  ]) {
    assert.ok(toolNames.includes(required), `Missing required MCP tool: ${required}`);
  }

  // 3. Different tokens resolve to different real identities in moot_whoami
  const whoAnner = parseMcpToolPayload(
    (
      await mcpRpc(annerMcp, {
        jsonrpc: "2.0",
        id: 4,
        method: "tools/call",
        params: { name: "moot_whoami", arguments: {} },
      })
    ).json
  );
  assert.equal(whoAnner.isError, false);
  assert.equal(whoAnner.data.user.name, "Anner");
  assert.equal(whoAnner.data.user.isSuperAdmin, true);

  const whoLevy = parseMcpToolPayload(
    (
      await mcpRpc(levyMcp, {
        jsonrpc: "2.0",
        id: 5,
        method: "tools/call",
        params: { name: "moot_whoami", arguments: {} },
      })
    ).json
  );
  assert.equal(whoLevy.isError, false);
  assert.equal(whoLevy.data.user.name, "Levy");
  assert.equal(whoLevy.data.user.isSuperAdmin, false);

  // 4. Write tools: upsert task -> transition -> search doc -> upsert DAG node -> auto layout -> send mailbox
  const upsertTask = parseMcpToolPayload(
    (
      await mcpRpc(levyMcp, {
        jsonrpc: "2.0",
        id: 6,
        method: "tools/call",
        params: {
          name: "moot_upsert_task",
          arguments: {
            projectSlug: slug,
            taskId: "T-001",
            handwrittenSummary: "由 Levy 通过 MCP 创建的任务",
            assignee: "Levy",
            status: "ready",
            ownedPaths: ["services/mcp/handler.ts"],
          },
        },
      })
    ).json
  );
  assert.equal(upsertTask.isError, false);
  assert.equal(upsertTask.data.actor, "Levy");
  assert.equal(upsertTask.data.task.id, "T-001");

  const myTasks = parseMcpToolPayload(
    (
      await mcpRpc(levyMcp, {
        jsonrpc: "2.0",
        id: 7,
        method: "tools/call",
        params: { name: "moot_get_my_tasks", arguments: { projectSlug: slug } },
      })
    ).json
  );
  assert.equal(myTasks.data.totalMyTasks, 1);

  const searchRes = parseMcpToolPayload(
    (
      await mcpRpc(annerMcp, {
        jsonrpc: "2.0",
        id: 8,
        method: "tools/call",
        params: {
          name: "moot_search_documents",
          arguments: { projectSlug: slug, query: "MOOT_SEARCH_NEEDLE" },
        },
      })
    ).json
  );
  assert.ok(searchRes.data.hitCount >= 1);

  const dagNode = parseMcpToolPayload(
    (
      await mcpRpc(annerMcp, {
        jsonrpc: "2.0",
        id: 9,
        method: "tools/call",
        params: {
          name: "moot_upsert_dag_node",
          arguments: {
            projectSlug: slug,
            id: "doc-mcp-spec",
            type: "document",
            title: "MCP 接入规格",
            autoLayout: true,
          },
        },
      })
    ).json
  );
  assert.equal(dagNode.isError, false);
  assert.equal(dagNode.data.node.id, "doc-mcp-spec");

  const layoutRes = parseMcpToolPayload(
    (
      await mcpRpc(annerMcp, {
        jsonrpc: "2.0",
        id: 10,
        method: "tools/call",
        params: { name: "moot_auto_layout", arguments: { projectSlug: slug } },
      })
    ).json
  );
  assert.equal(layoutRes.isError, false);
  assert.ok(layoutRes.data.updatedCount >= 6);

  const uploadDoc = parseMcpToolPayload(
    (
      await mcpRpc(levyMcp, {
        jsonrpc: "2.0",
        id: 11,
        method: "tools/call",
        params: {
          projectSlug: slug,
          name: "moot_upload_document",
          arguments: {
            projectSlug: slug,
            title: "支付重试方案",
            content: "# 支付重试方案\n\n## 1. 退避策略\n指数退避 1m / 5m / 15m。\n",
          },
        },
      })
    ).json
  );
  assert.equal(uploadDoc.isError, false);
  assert.ok(uploadDoc.data.document.sectionCount >= 2);

  const mailRes = parseMcpToolPayload(
    (
      await mcpRpc(levyMcp, {
        jsonrpc: "2.0",
        id: 12,
        method: "tools/call",
        params: {
          name: "moot_send_mailbox",
          arguments: {
            projectSlug: slug,
            recipient: "Anner",
            title: "MCP 接口已联调完成",
            body: "请 Anner 验收 T-001。",
          },
        },
      })
    ).json
  );
  assert.equal(mailRes.isError, false);
  assert.equal(mailRes.data.letter.from, "Levy");

  // 5. moot_chat verifies real identity & orchestration pipeline (via deterministic test runner)
  let capturedPrompt = "";
  let capturedSender = "";
  setMootChatTestRunnerForTests(async (input) => {
    capturedPrompt = input.text;
    capturedSender = input.senderName;
    return {
      jobId: "job-mcp-test-1",
      status: "completed",
      reply: "已完成全局架构评估并同步至看板。",
      toolCalls: [
        {
          toolName: "read_architecture",
          label: "读取架构",
          summary: "ok",
          isError: false,
          boardsAffected: ["architecture"],
        },
      ],
      mutatedBoards: ["architecture"],
      mutatedEntityIds: ["node-architecture"],
    };
  });

  const chatRes = parseMcpToolPayload(
    (
      await mcpRpc(levyMcp, {
        jsonrpc: "2.0",
        id: 13,
        method: "tools/call",
        params: {
          name: "moot_chat",
          arguments: {
            projectSlug: slug,
            message: "帮我检查我名下任务是否存在路径冲突",
          },
        },
      })
    ).json
  );
  setMootChatTestRunnerForTests(null);
  assert.equal(chatRes.isError, false);
  assert.equal(capturedSender, "Levy");
  assert.match(capturedPrompt, /Levy/);
  assert.match(capturedPrompt, /T-001/);
  assert.equal(chatRes.data.status, "completed");
  assert.equal(chatRes.data.actor.name, "Levy");

  // 6. Overview includes newly created task & doc
  const overview = parseMcpToolPayload(
    (
      await mcpRpc(annerMcp, {
        jsonrpc: "2.0",
        id: 14,
        method: "tools/call",
        params: { name: "moot_get_project_overview", arguments: { projectSlug: slug } },
      })
    ).json
  );
  assert.equal(overview.isError, false);
  assert.equal(overview.data.tasks.length, 1);
  assert.ok(overview.data.unreadMailboxCount >= 1);

  // 7. Resources list & read
  const resList = await mcpRpc(annerMcp, { jsonrpc: "2.0", id: 15, method: "resources/list" });
  assert.ok(
    resList.json.result.resources.some((r: any) => r.uri === `moot://projects/${slug}/overview`)
  );
  const resRead = await mcpRpc(annerMcp, {
    jsonrpc: "2.0",
    id: 16,
    method: "resources/read",
    params: { uri: `moot://projects/${slug}/overview` },
  });
  assert.equal(resRead.status, 200);
  assert.ok(resRead.json.result.contents[0].text.includes(slug));
});

test("Distributed exclusive locks: concurrent write stress test, cross-user 409 conflict, global exclusion & TTL expiry", async () => {
  const slug = `lock-stress-${Date.now().toString(36)}`;
  cleanupSlugs.push(slug);

  await createProjectFolder({
    slug,
    name: "并发锁压测项目",
    createdBy: "Anner",
  });
  await writeTaskMemo(slug, {
    id: "T-001",
    handwritten_summary: "热点并发任务 1",
    assignee: "Anner",
    status: "ready",
    domain_id: "general",
    wave: 1,
    prd_refs: [],
    depends_on: [],
    blocks: [],
    owned_paths: ["src/a.ts"],
    shared_touchpoints: [],
    out_of_scope: [],
    contract_refs: [],
    body: "base",
    fileName: "T-001.md",
    updated_at: new Date().toISOString(),
  });
  await writeTaskMemo(slug, {
    id: "T-002",
    handwritten_summary: "并行独立任务 2",
    assignee: "Levy",
    status: "ready",
    domain_id: "general",
    wave: 1,
    prd_refs: [],
    depends_on: [],
    blocks: [],
    owned_paths: ["src/b.ts"],
    shared_touchpoints: [],
    out_of_scope: [],
    contract_refs: [],
    body: "base",
    fileName: "T-002.md",
    updated_at: new Date().toISOString(),
  });

  const annerLogin = await apiJson("/v1/auth/login", {
    method: "POST",
    body: { email: "anner@moot.studio", password: "moot1234" },
  });
  const levyLogin = await apiJson("/v1/auth/login", {
    method: "POST",
    body: { email: "levy@moot.studio", password: "moot1234" },
  });
  const annerWebToken = annerLogin.json.token as string;
  const levyWebToken = levyLogin.json.token as string;
  const annerMcp = (await apiJson("/v1/auth/mcp-config", { token: annerWebToken })).json
    .mcpToken as string;
  const levyMcp = (await apiJson("/v1/auth/mcp-config", { token: levyWebToken })).json
    .mcpToken as string;

  // 1. Concurrent write stress test: 10 parallel MCP note appends to SAME task T-001 must serialize with ZERO lost writes!
  const markers = Array.from({ length: 10 }, (_, idx) => `CONCURRENT_MARKER_${idx + 1}`);
  const concurrentResults = await Promise.all(
    markers.map((marker, idx) =>
      mcpRpc(idx % 2 === 0 ? annerMcp : levyMcp, {
        jsonrpc: "2.0",
        id: 100 + idx,
        method: "tools/call",
        params: {
          name: "moot_transition_task_status",
          arguments: {
            projectSlug: slug,
            taskId: "T-001",
            status: "in_progress",
            note: marker,
          },
        },
      })
    )
  );
  for (const res of concurrentResults) {
    const parsed = parseMcpToolPayload(res.json);
    assert.equal(parsed.isError, false, `Concurrent serialized write should succeed: ${JSON.stringify(parsed.data)}`);
  }
  const taskAfterStress = await readTask(slug, "T-001");
  assert.ok(taskAfterStress);
  for (const marker of markers) {
    assert.ok(
      taskAfterStress.body.includes(marker),
      `Lost update detected! Missing ${marker} after 10 concurrent writes`
    );
  }

  // 2. Explicit lock acquired by Anner via MCP blocks Levy on Web (409) & MCP (LOCK_CONFLICT), AND blocks wrong leaseToken
  const lockAcq = parseMcpToolPayload(
    (
      await mcpRpc(annerMcp, {
        jsonrpc: "2.0",
        id: 201,
        method: "tools/call",
        params: {
          name: "moot_acquire_lock",
          arguments: {
            projectSlug: slug,
            taskId: "T-001",
            ttlSeconds: 30,
            reason: "Anner 正在拆分边界",
          },
        },
      })
    ).json
  );
  assert.equal(lockAcq.isError, false);
  const annerLease = lockAcq.data.leaseToken as string;
  assert.match(annerLease, /^lease_/);

  // Levy Web REST PATCH on T-001 -> HTTP 409 LOCK_CONFLICT with holder info
  const levyWebBlocked = await apiJson(`/v1/projects/${slug}/tasks/T-001`, {
    method: "PATCH",
    token: levyWebToken,
    body: { status: "done" },
  });
  assert.equal(levyWebBlocked.status, 409);
  assert.equal(levyWebBlocked.json.code, "LOCK_CONFLICT");
  assert.equal(levyWebBlocked.json.holderName, "Anner");
  assert.equal(levyWebBlocked.json.holderSource, "mcp");
  assert.equal(levyWebBlocked.json.reason, "Anner 正在拆分边界");
  assert.ok(levyWebBlocked.json.retryAfterSec >= 1);

  // Levy MCP write on T-001 -> structured LOCK_CONFLICT error
  const levyMcpBlocked = parseMcpToolPayload(
    (
      await mcpRpc(levyMcp, {
        jsonrpc: "2.0",
        id: 202,
        method: "tools/call",
        params: {
          name: "moot_upsert_task",
          arguments: {
            projectSlug: slug,
            taskId: "T-001",
            handwrittenSummary: "Levy 试图覆盖",
          },
        },
      })
    ).json
  );
  assert.equal(levyMcpBlocked.isError, true);
  assert.equal(levyMcpBlocked.data.code, "LOCK_CONFLICT");
  assert.equal(levyMcpBlocked.data.holderName, "Anner");

  // Same user Anner with WRONG leaseToken -> LOCK_CONFLICT
  const wrongLease = parseMcpToolPayload(
    (
      await mcpRpc(annerMcp, {
        jsonrpc: "2.0",
        id: 203,
        method: "tools/call",
        params: {
          name: "moot_transition_task_status",
          arguments: {
            projectSlug: slug,
            taskId: "T-001",
            status: "review_or_blocked",
            leaseToken: "lease_wrong_token",
          },
        },
      })
    ).json
  );
  assert.equal(wrongLease.isError, true);
  assert.equal(wrongLease.data.code, "LOCK_CONFLICT");

  // Same user Anner with MATCHING leaseToken -> SUCCEEDS
  const rightLease = parseMcpToolPayload(
    (
      await mcpRpc(annerMcp, {
        jsonrpc: "2.0",
        id: 204,
        method: "tools/call",
        params: {
          name: "moot_transition_task_status",
          arguments: {
            projectSlug: slug,
            taskId: "T-001",
            status: "review_or_blocked",
            leaseToken: annerLease,
          },
        },
      })
    ).json
  );
  assert.equal(rightLease.isError, false);

  // Sibling task T-002 is NOT blocked -> Levy can edit T-002 concurrently!
  const levySiblingOk = await apiJson(`/v1/projects/${slug}/tasks/T-002`, {
    method: "PATCH",
    token: levyWebToken,
    body: { status: "in_progress" },
  });
  assert.equal(levySiblingOk.status, 200);

  // Non-holder Levy CANNOT release Anner's lock
  const levyReleaseBlocked = parseMcpToolPayload(
    (
      await mcpRpc(levyMcp, {
        jsonrpc: "2.0",
        id: 205,
        method: "tools/call",
        params: {
          name: "moot_release_lock",
          arguments: { projectSlug: slug, resourceKey: `project:${slug}:task:T-001` },
        },
      })
    ).json
  );
  assert.equal(levyReleaseBlocked.isError, true);

  // Anner releases T-001 lock -> Levy immediately succeeds
  const released = parseMcpToolPayload(
    (
      await mcpRpc(annerMcp, {
        jsonrpc: "2.0",
        id: 206,
        method: "tools/call",
        params: { name: "moot_release_lock", arguments: { projectSlug: slug, leaseToken: annerLease } },
      })
    ).json
  );
  assert.equal(released.isError, false);
  assert.equal(released.data.releasedCount, 1);

  const levyAfterRelease = await apiJson(`/v1/projects/${slug}/tasks/T-001`, {
    method: "PATCH",
    token: levyWebToken,
    body: { status: "done" },
  });
  assert.equal(levyAfterRelease.status, 200);

  // 3. Project-wide global lock excludes sub-resources (task & DAG) AND recovers automatically after TTL expiry
  const globalAcq = parseMcpToolPayload(
    (
      await mcpRpc(annerMcp, {
        jsonrpc: "2.0",
        id: 207,
        method: "tools/call",
        params: {
          name: "moot_acquire_lock",
          arguments: {
            projectSlug: slug,
            scope: "global",
            ttlSeconds: 2,
            reason: "全盘重构",
          },
        },
      })
    ).json
  );
  assert.equal(globalAcq.isError, false);

  const dagBlockedByGlobal = await apiJson(`/v1/projects/${slug}/canvas/auto-layout`, {
    method: "POST",
    token: levyWebToken,
    body: { parentNodeId: null },
  });
  assert.equal(dagBlockedByGlobal.status, 409);
  assert.equal(dagBlockedByGlobal.json.code, "LOCK_CONFLICT");

  // Wait for 2s TTL lease to expire -> auto-purged and Levy's auto-layout succeeds!
  await new Promise((r) => setTimeout(r, 2300));
  const activeAfterExpiry = await listActiveProjectLocks(slug);
  assert.equal(activeAfterExpiry.length, 0);

  const dagAfterExpiry = await apiJson(`/v1/projects/${slug}/canvas/auto-layout`, {
    method: "POST",
    token: levyWebToken,
    body: { parentNodeId: null },
  });
  assert.equal(dagAfterExpiry.status, 200);
});
