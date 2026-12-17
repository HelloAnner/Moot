import type { Response } from "express";
import { getPool } from "../db/pool.js";
import { ensureDatabaseSchema } from "../db/migrate.js";
import { sseHub } from "../sse/hub.js";
import { namesMatchMember } from "../store/user-store.js";
import type { UserRecord } from "../types.js";

export type MootNotificationKind =
  | "mailbox_letter"
  | "task_updated"
  | "task_status_changed"
  | "task_unblocked"
  | "scope_conflict"
  | "contract_updated"
  | "pr_eval_completed"
  | "dag_updated";

export interface MootNotificationRecord {
  id: number;
  projectSlug: string;
  kind: MootNotificationKind | string;
  severity: "info" | "notice" | "warning" | "error";
  actor: string;
  recipient: string;
  title: string;
  summary: string;
  resourceUris: string[];
  entityIds: string[];
  payload: Record<string, any>;
  ackedBy: string[];
  createdAt: string;
}

interface McpPushStreamClient {
  sessionId: string;
  userId: string;
  userName: string;
  res: Response;
  subscribedUris: Set<string>;
  logLevel: string;
  connectedAt: number;
}

function mapNotificationRow(row: any): MootNotificationRecord {
  return {
    id: Number(row.id),
    projectSlug: String(row.project_slug),
    kind: String(row.kind),
    severity: (row.severity || "info") as MootNotificationRecord["severity"],
    actor: String(row.actor || "system"),
    recipient: String(row.recipient || "broadcast"),
    title: String(row.title || ""),
    summary: String(row.summary || ""),
    resourceUris: Array.isArray(row.resource_uris) ? row.resource_uris.map(String) : [],
    entityIds: Array.isArray(row.entity_ids) ? row.entity_ids.map(String) : [],
    payload: row.payload && typeof row.payload === "object" ? row.payload : {},
    ackedBy: Array.isArray(row.acked_by) ? row.acked_by.map(String) : [],
    createdAt: new Date(row.created_at).toISOString(),
  };
}

function isRecipientMatch(recipient: string, userName: string): boolean {
  const r = String(recipient || "broadcast").trim().toLowerCase();
  if (!r || r === "broadcast" || r === "all" || r === "*") return true;
  return namesMatchMember(recipient, userName);
}

class McpPushHub {
  private streams = new Map<string, McpPushStreamClient>();
  private subscriptionsBySession = new Map<string, Set<string>>();

  attachStream(
    sessionId: string,
    user: Pick<UserRecord, "id" | "name">,
    res: Response,
    lastEventId?: string
  ): void {
    const existingSubs = this.subscriptionsBySession.get(sessionId) || new Set<string>();
    this.subscriptionsBySession.set(sessionId, existingSubs);

    const client: McpPushStreamClient = {
      sessionId,
      userId: user.id,
      userName: user.name,
      res,
      subscribedUris: existingSubs,
      logLevel: "info",
      connectedAt: Date.now(),
    };
    this.streams.set(sessionId, client);

    res.on("close", () => {
      const cur = this.streams.get(sessionId);
      if (cur && cur.res === res) {
        this.streams.delete(sessionId);
      }
    });

    // Replay missed notifications if client reconnected with Last-Event-ID
    const sinceId = lastEventId ? Number(lastEventId) : 0;
    if (Number.isFinite(sinceId) && sinceId > 0) {
      void listNotificationsForUser(user, { sinceId, limit: 30 })
        .then((missed) => {
          for (const notif of missed.reverse()) {
            this.writeNotificationToClient(client, notif);
          }
        })
        .catch(() => {});
    }
  }

  detachSession(sessionId: string): void {
    this.streams.delete(sessionId);
    this.subscriptionsBySession.delete(sessionId);
  }

  subscribeResource(sessionId: string, uri: string): void {
    let set = this.subscriptionsBySession.get(sessionId);
    if (!set) {
      set = new Set<string>();
      this.subscriptionsBySession.set(sessionId, set);
    }
    set.add(uri);
    const active = this.streams.get(sessionId);
    if (active) active.subscribedUris.add(uri);
  }

  unsubscribeResource(sessionId: string, uri: string): void {
    this.subscriptionsBySession.get(sessionId)?.delete(uri);
    this.streams.get(sessionId)?.subscribedUris.delete(uri);
  }

  setLogLevel(sessionId: string, level: string): void {
    const active = this.streams.get(sessionId);
    if (active) active.logLevel = level;
  }

  getConnectedStreamStats(userId?: string): { totalStreams: number; userStreams: number } {
    let userStreams = 0;
    for (const c of this.streams.values()) {
      if (userId && c.userId === userId) userStreams += 1;
    }
    return { totalStreams: this.streams.size, userStreams };
  }

  private writeJsonRpcEvent(client: McpPushStreamClient, eventId: number | null, payload: unknown): void {
    try {
      const prefix = eventId !== null ? `id: ${eventId}\n` : "";
      client.res.write(`${prefix}event: message\ndata: ${JSON.stringify(payload)}\n\n`);
    } catch {
      this.streams.delete(client.sessionId);
    }
  }

  private writeNotificationToClient(client: McpPushStreamClient, notif: MootNotificationRecord): void {
    if (!isRecipientMatch(notif.recipient, client.userName)) return;

    // 1. Standard MCP JSON-RPC 2.0 `notifications/message` push
    this.writeJsonRpcEvent(client, notif.id, {
      jsonrpc: "2.0",
      method: "notifications/message",
      params: {
        level: notif.severity === "error" ? "error" : notif.severity === "warning" ? "warning" : "info",
        logger: `moot/${notif.projectSlug}`,
        data: {
          notificationId: notif.id,
          projectSlug: notif.projectSlug,
          kind: notif.kind,
          actor: notif.actor,
          recipient: notif.recipient,
          title: notif.title,
          summary: notif.summary,
          entityIds: notif.entityIds,
          resourceUris: notif.resourceUris,
          payload: notif.payload,
          createdAt: notif.createdAt,
        },
      },
    });

    // 2. Standard MCP JSON-RPC 2.0 `notifications/resources/updated` for subscribed URIs
    for (const uri of notif.resourceUris) {
      if (client.subscribedUris.size === 0 || client.subscribedUris.has(uri)) {
        this.writeJsonRpcEvent(client, null, {
          jsonrpc: "2.0",
          method: "notifications/resources/updated",
          params: { uri },
        });
      }
    }
  }

  broadcastNotification(notif: MootNotificationRecord): void {
    for (const client of this.streams.values()) {
      this.writeNotificationToClient(client, notif);
    }
  }
}

export const mcpPushHub = new McpPushHub();

export async function publishMootNotification(input: {
  projectSlug: string;
  kind: MootNotificationKind | string;
  severity?: "info" | "notice" | "warning" | "error";
  actor: string;
  recipient?: string;
  title: string;
  summary?: string;
  resourceUris?: string[];
  entityIds?: string[];
  payload?: Record<string, any>;
}): Promise<MootNotificationRecord> {
  await ensureDatabaseSchema();
  const pool = getPool();
  const res = await pool.query(
    `INSERT INTO moot_notifications (
      project_slug, kind, severity, actor, recipient, title, summary, resource_uris, entity_ids, payload
    ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8::text[],$9::text[],$10::jsonb)
    RETURNING *`,
    [
      input.projectSlug,
      input.kind,
      input.severity || "info",
      input.actor || "system",
      input.recipient || "broadcast",
      input.title,
      input.summary || "",
      input.resourceUris || [],
      input.entityIds || [],
      JSON.stringify(input.payload || {}),
    ]
  );

  const notif = mapNotificationRow(res.rows[0]);

  // 1. Push proactively to all connected MCP Streamable HTTP SSE agents
  mcpPushHub.broadcastNotification(notif);

  // 2. Push proactively to all connected Web frontend browsers
  sseHub.broadcast(input.projectSlug, "moot_notification", {
    slug: input.projectSlug,
    notification: notif,
    ts: Date.now(),
  });

  return notif;
}

export async function listNotificationsForUser(
  user: Pick<UserRecord, "name">,
  opts: { projectSlug?: string; sinceId?: number; unreadOnly?: boolean; limit?: number } = {}
): Promise<MootNotificationRecord[]> {
  await ensureDatabaseSchema();
  const pool = getPool();
  const limit = Math.max(1, Math.min(100, Number(opts.limit || 30)));
  const sinceId = Number(opts.sinceId || 0);

  const params: any[] = [];
  const clauses: string[] = [];
  if (opts.projectSlug) {
    params.push(opts.projectSlug);
    clauses.push(`project_slug = $${params.length}`);
  }
  if (sinceId > 0) {
    params.push(sinceId);
    clauses.push(`id > $${params.length}`);
  }
  const where = clauses.length ? `WHERE ${clauses.join(" AND ")}` : "";
  params.push(limit * 3);

  const res = await pool.query(
    `SELECT * FROM moot_notifications ${where} ORDER BY id DESC LIMIT $${params.length}`,
    params
  );

  const out: MootNotificationRecord[] = [];
  for (const row of res.rows) {
    const mapped = mapNotificationRow(row);
    if (!isRecipientMatch(mapped.recipient, user.name)) continue;
    if (opts.unreadOnly && mapped.ackedBy.some((a) => namesMatchMember(a, user.name))) {
      continue;
    }
    out.push(mapped);
    if (out.length >= limit) break;
  }
  return out;
}

export async function ackNotificationsForUser(
  user: Pick<UserRecord, "name">,
  notificationIds: number[]
): Promise<number> {
  if (!notificationIds.length) return 0;
  await ensureDatabaseSchema();
  const pool = getPool();
  const res = await pool.query(
    `UPDATE moot_notifications
     SET acked_by = CASE
       WHEN $2 = ANY(acked_by) THEN acked_by
       ELSE array_append(acked_by, $2)
     END
     WHERE id = ANY($1::bigint[])`,
    [notificationIds, user.name]
  );
  return res.rowCount || 0;
}
