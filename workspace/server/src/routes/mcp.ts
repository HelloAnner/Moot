import crypto from "node:crypto";
import { Router, type Request, type Response } from "express";
import type { UserRecord } from "../types.js";
import { findUserByMcpToken } from "../store/user-store.js";
import {
  listProjects,
  loadProjectSnapshot,
  readContracts,
  readPrd,
} from "../store/project-store.js";
import { invokeMcpTool, listMcpToolDescriptors } from "../mcp/mcp-tools.js";

const SUPPORTED_PROTOCOL_VERSIONS = new Set(["2025-06-18", "2025-03-26", "2024-11-05"]);
const DEFAULT_PROTOCOL_VERSION = "2025-03-26";

interface McpSessionState {
  id: string;
  userId: string;
  createdAt: number;
  lastSeenAt: number;
}

const activeSessions = new Map<string, McpSessionState>();

function setMcpCorsHeaders(req: Request, res: Response): void {
  const origin = req.header("origin");
  res.setHeader("Access-Control-Allow-Origin", origin || "*");
  res.setHeader("Access-Control-Allow-Credentials", "true");
  res.setHeader("Access-Control-Allow-Methods", "POST, GET, DELETE, OPTIONS");
  res.setHeader(
    "Access-Control-Allow-Headers",
    "Authorization, Content-Type, Accept, Mcp-Session-Id, MCP-Protocol-Version, Last-Event-ID"
  );
  res.setHeader("Access-Control-Expose-Headers", "Mcp-Session-Id, MCP-Protocol-Version");
  res.setHeader("X-Accel-Buffering", "no");
}

function extractMcpBearerToken(req: Request): string | null {
  const auth = req.header("authorization")?.trim() || "";
  if (auth.toLowerCase().startsWith("bearer ")) {
    const token = auth.slice(7).trim();
    if (token) return token;
  }
  const queryToken = typeof req.query?.token === "string" ? req.query.token.trim() : "";
  if (queryToken) return queryToken;
  return null;
}

async function authenticateMcpRequest(req: Request, res: Response): Promise<UserRecord | null> {
  const token = extractMcpBearerToken(req);
  if (!token) {
    res.setHeader("WWW-Authenticate", 'Bearer realm="Moot MCP"');
    res.status(401).json({
      jsonrpc: "2.0",
      id: null,
      error: {
        code: -32001,
        message: "Unauthorized: missing Bearer MCP token (Authorization: Bearer <mcp_token>)",
      },
    });
    return null;
  }

  const user = await findUserByMcpToken(token);
  if (!user) {
    res.setHeader("WWW-Authenticate", 'Bearer realm="Moot MCP", error="invalid_token"');
    res.status(401).json({
      jsonrpc: "2.0",
      id: null,
      error: {
        code: -32001,
        message: "Unauthorized: invalid or rotated MCP token",
      },
    });
    return null;
  }
  return user;
}

async function listMcpResources() {
  const projects = await listProjects();
  const resources: Array<{
    uri: string;
    name: string;
    description: string;
    mimeType: string;
  }> = [
    {
      uri: "moot://projects",
      name: "Moot 项目总览清单",
      description: "当前 Moot 平台上的全部协作项目清单",
      mimeType: "application/json",
    },
  ];
  for (const p of projects) {
    resources.push(
      {
        uri: `moot://projects/${p.slug}/overview`,
        name: `${p.name} · 全局态势`,
        description: `项目 ${p.slug} 的架构域、任务分工、冲突与活跃排他锁`,
        mimeType: "application/json",
      },
      {
        uri: `moot://projects/${p.slug}/contracts`,
        name: `${p.name} · 共享接口与数据契约`,
        description: `项目 ${p.slug} 的跨领域共享契约 Markdown`,
        mimeType: "text/markdown",
      },
      {
        uri: `moot://projects/${p.slug}/prd`,
        name: `${p.name} · PRD 需求文档`,
        description: `项目 ${p.slug} 的主 PRD 文档内容`,
        mimeType: "text/markdown",
      }
    );
  }
  return resources;
}

async function readMcpResource(user: UserRecord, uri: string) {
  if (uri === "moot://projects") {
    const projects = await listProjects();
    return {
      contents: [
        {
          uri,
          mimeType: "application/json",
          text: JSON.stringify(projects, null, 2),
        },
      ],
    };
  }

  const match = uri.match(/^moot:\/\/projects\/([^/]+)\/(overview|contracts|prd)$/);
  if (!match) {
    throw new Error(`Unsupported resource URI: ${uri}`);
  }
  const [, slug, kind] = match;
  if (kind === "overview") {
    const snap = await loadProjectSnapshot(slug, user.name);
    if (!snap) throw new Error(`Project not found: ${slug}`);
    return {
      contents: [
        {
          uri,
          mimeType: "application/json",
          text: JSON.stringify(
            {
              meta: snap.meta,
              architecture: snap.architecture,
              tasks: snap.tasks,
              conflicts: snap.conflicts,
              activeLocks: snap.activeLocks || [],
            },
            null,
            2
          ),
        },
      ],
    };
  }
  if (kind === "contracts") {
    const md = await readContracts(slug);
    return {
      contents: [{ uri, mimeType: "text/markdown", text: md }],
    };
  }
  const prd = await readPrd(slug, 150_000);
  return {
    contents: [{ uri, mimeType: "text/markdown", text: prd }],
  };
}

interface JsonRpcRequest {
  jsonrpc?: string;
  id?: string | number | null;
  method?: string;
  params?: Record<string, any>;
}

async function handleSingleRpc(
  user: UserRecord,
  rpc: JsonRpcRequest,
  sessionId: string
): Promise<{ isNotification: boolean; response?: Record<string, any> }> {
  const method = String(rpc?.method || "").trim();
  const hasId = rpc && Object.prototype.hasOwnProperty.call(rpc, "id") && rpc.id !== undefined;
  const id = rpc?.id ?? null;

  if (!method) {
    return {
      isNotification: false,
      response: {
        jsonrpc: "2.0",
        id,
        error: { code: -32600, message: "Invalid JSON-RPC request: missing method" },
      },
    };
  }

  // Notifications (e.g. `notifications/initialized`, `notifications/cancelled`) require no JSON-RPC reply
  if (!hasId || method.startsWith("notifications/")) {
    return { isNotification: true };
  }

  try {
    if (method === "initialize") {
      const requestedVersion = String(rpc.params?.protocolVersion || "");
      const protocolVersion = SUPPORTED_PROTOCOL_VERSIONS.has(requestedVersion)
        ? requestedVersion
        : DEFAULT_PROTOCOL_VERSION;

      activeSessions.set(sessionId, {
        id: sessionId,
        userId: user.id,
        createdAt: Date.now(),
        lastSeenAt: Date.now(),
      });

      return {
        isNotification: false,
        response: {
          jsonrpc: "2.0",
          id,
          result: {
            protocolVersion,
            capabilities: {
              tools: { listChanged: false },
              resources: { subscribe: false, listChanged: false },
            },
            serverInfo: {
              name: "moot-mcp",
              version: "1.0.0",
            },
            instructions: `当前已以实名身份「${user.name}」（${user.role}${
              user.isSuperAdmin ? " · 管理员" : ""
            }）接入 Moot 产研协同空间。所有写操作均受分布式排他锁保护并实时同步到在线协作者看板；执行多步变更前建议先调用 moot_acquire_lock，完成后调用 moot_release_lock。`,
          },
        },
      };
    }

    if (method === "ping") {
      return {
        isNotification: false,
        response: { jsonrpc: "2.0", id, result: {} },
      };
    }

    if (method === "tools/list") {
      return {
        isNotification: false,
        response: {
          jsonrpc: "2.0",
          id,
          result: { tools: listMcpToolDescriptors() },
        },
      };
    }

    if (method === "tools/call") {
      const toolName = String(rpc.params?.name || "").trim();
      const toolArgs =
        rpc.params?.arguments && typeof rpc.params.arguments === "object"
          ? rpc.params.arguments
          : {};
      if (!toolName) {
        return {
          isNotification: false,
          response: {
            jsonrpc: "2.0",
            id,
            error: { code: -32602, message: "Invalid params: missing tool name" },
          },
        };
      }
      const result = await invokeMcpTool(user, toolName, toolArgs);
      return {
        isNotification: false,
        response: {
          jsonrpc: "2.0",
          id,
          result,
        },
      };
    }

    if (method === "resources/list") {
      const resources = await listMcpResources();
      return {
        isNotification: false,
        response: {
          jsonrpc: "2.0",
          id,
          result: { resources },
        },
      };
    }

    if (method === "resources/read") {
      const uri = String(rpc.params?.uri || "").trim();
      if (!uri) {
        return {
          isNotification: false,
          response: {
            jsonrpc: "2.0",
            id,
            error: { code: -32602, message: "Invalid params: missing resource uri" },
          },
        };
      }
      const result = await readMcpResource(user, uri);
      return {
        isNotification: false,
        response: { jsonrpc: "2.0", id, result },
      };
    }

    return {
      isNotification: false,
      response: {
        jsonrpc: "2.0",
        id,
        error: { code: -32601, message: `Method not found: ${method}` },
      },
    };
  } catch (err: any) {
    return {
      isNotification: false,
      response: {
        jsonrpc: "2.0",
        id,
        error: {
          code: -32603,
          message: err?.message || "Internal MCP server error",
        },
      },
    };
  }
}

export const mcpRouter = Router();

mcpRouter.options("/", (req, res) => {
  setMcpCorsHeaders(req, res);
  res.status(204).end();
});

mcpRouter.post("/", async (req, res) => {
  setMcpCorsHeaders(req, res);
  const user = await authenticateMcpRequest(req, res);
  if (!user) return;

  const incomingSessionId = req.header("mcp-session-id")?.trim();
  const sessionId = incomingSessionId || crypto.randomUUID();
  const existingSession = activeSessions.get(sessionId);
  if (existingSession) {
    existingSession.lastSeenAt = Date.now();
  }
  res.setHeader("Mcp-Session-Id", sessionId);

  const body = req.body;
  if (!body || (typeof body !== "object" && !Array.isArray(body))) {
    res.status(400).json({
      jsonrpc: "2.0",
      id: null,
      error: { code: -32700, message: "Parse error: expected JSON-RPC object or batch array" },
    });
    return;
  }

  if (Array.isArray(body)) {
    const replies: Array<Record<string, any>> = [];
    for (const item of body) {
      const handled = await handleSingleRpc(user, item, sessionId);
      if (!handled.isNotification && handled.response) {
        replies.push(handled.response);
      }
    }
    if (replies.length === 0) {
      res.status(202).end();
      return;
    }
    res.status(200).json(replies);
    return;
  }

  const handled = await handleSingleRpc(user, body as JsonRpcRequest, sessionId);
  if (handled.isNotification) {
    res.status(202).end();
    return;
  }
  res.status(200).json(handled.response);
});

mcpRouter.get("/", async (req, res) => {
  setMcpCorsHeaders(req, res);
  const user = await authenticateMcpRequest(req, res);
  if (!user) return;

  const accept = String(req.header("accept") || "").toLowerCase();
  if (!accept.includes("text/event-stream")) {
    res.setHeader("Allow", "POST, GET, DELETE, OPTIONS");
    res.status(405).json({
      error: "Streamable HTTP MCP endpoint expects POST with JSON-RPC 2.0 or GET with Accept: text/event-stream",
    });
    return;
  }

  const sessionId = req.header("mcp-session-id")?.trim() || crypto.randomUUID();
  res.setHeader("Mcp-Session-Id", sessionId);
  res.setHeader("Content-Type", "text/event-stream");
  res.setHeader("Cache-Control", "no-cache, no-transform");
  res.setHeader("Connection", "keep-alive");
  res.flushHeaders();

  res.write(`: connected user=${user.name} session=${sessionId}\n\n`);
  const keepalive = setInterval(() => {
    try {
      res.write(`: keepalive ${Date.now()}\n\n`);
    } catch {
      clearInterval(keepalive);
    }
  }, 20_000);

  req.on("close", () => {
    clearInterval(keepalive);
  });
});

mcpRouter.delete("/", async (req, res) => {
  setMcpCorsHeaders(req, res);
  const user = await authenticateMcpRequest(req, res);
  if (!user) return;

  const sessionId = req.header("mcp-session-id")?.trim();
  if (sessionId) {
    activeSessions.delete(sessionId);
  }
  res.status(200).json({ ok: true, terminatedSessionId: sessionId || null });
});
