import { AsyncLocalStorage } from "node:async_hooks";
import crypto from "node:crypto";
import { dbQuery, getPool, withTransaction } from "../db/pool.js";
import { sseHub } from "../sse/hub.js";
import type { LockHolderSource, ProjectLockInfo } from "../types.js";

export interface LockActor {
  userId: string;
  name: string;
  source: LockHolderSource;
  leaseToken?: string;
}

export interface ExclusiveLockOptions {
  reason?: string;
  /** Max wait (ms) when blocked by another holder's explicit lease. Default 250ms. */
  waitMs?: number;
  /** Max wait (ms) when blocked by an ephemeral in-flight write lock. Default 8000ms. */
  ephemeralWaitMs?: number;
  /** Ephemeral lock safety TTL in seconds. Default 45s. */
  ephemeralTtlSec?: number;
}

const EPHEMERAL_PREFIX = "ephem_";
const EXPLICIT_PREFIX = "lease_";

const lockContextStorage = new AsyncLocalStorage<Set<string>>();

function isEphemeralToken(token: string): boolean {
  return token.startsWith(EPHEMERAL_PREFIX);
}

export function normalizeResourceKey(slug: string, rawKey?: string): string {
  const cleanSlug = slug.trim();
  const raw = (rawKey || "global").trim();
  let full = raw.startsWith(`project:${cleanSlug}:`)
    ? raw
    : raw.startsWith("project:")
    ? raw
    : `project:${cleanSlug}:${raw.replace(/^:+/, "")}`;

  const taskMatch = full.match(/^(project:[^:]+:task:)(.+)$/i);
  if (taskMatch) {
    full = `${taskMatch[1]}${taskMatch[2].trim().toUpperCase()}`;
  }
  return full;
}

export function extractSlugFromResourceKey(resourceKey: string): string | null {
  const m = resourceKey.match(/^project:([^:]+):/);
  return m ? m[1] : null;
}

function parseResourceKey(key: string): { slug: string; rest: string } | null {
  const m = key.match(/^project:([^:]+):(.+)$/);
  if (!m) return null;
  return { slug: m[1], rest: m[2] };
}

/**
 * Determine whether two resource keys within the same project mutually exclude each other.
 * - `project:<slug>:global` conflicts with every sub-resource in that project.
 * - `project:<slug>:tasks` conflicts with `project:<slug>:task:*`.
 * - `project:<slug>:dag:all` conflicts with `project:<slug>:dag:*`.
 * - `project:<slug>:architecture` conflicts with `dag:node-architecture`, `dag:domain-*`, and `dag:all`.
 * - Parent prefix `a` conflicts with descendant `a:*`.
 */
export function areResourceKeysConflicting(keyA: string, keyB: string): boolean {
  if (keyA === keyB) return true;
  const a = parseResourceKey(keyA);
  const b = parseResourceKey(keyB);
  if (!a || !b || a.slug !== b.slug) return false;

  if (a.rest === "global" || b.rest === "global") return true;
  if (a.rest === b.rest) return true;
  if (a.rest.startsWith(`${b.rest}:`) || b.rest.startsWith(`${a.rest}:`)) return true;

  const pair = [a.rest, b.rest];
  const has = (x: string) => pair.includes(x);
  const hasPrefix = (p: string) => pair.some((x) => x.startsWith(p));

  if (has("tasks") && hasPrefix("task:")) return true;
  if (has("documents") && hasPrefix("document:")) return true;
  if (has("dag:all") && hasPrefix("dag:")) return true;
  if (
    has("architecture") &&
    (has("dag:node-architecture") || has("dag:all") || hasPrefix("dag:domain-"))
  ) {
    return true;
  }
  return false;
}

function isKeyCoveredByContext(heldKeys: Set<string>, requestedKey: string): boolean {
  if (heldKeys.has(requestedKey)) return true;
  const req = parseResourceKey(requestedKey);
  if (!req) return false;
  for (const held of heldKeys) {
    const h = parseResourceKey(held);
    if (!h || h.slug !== req.slug) continue;
    if (h.rest === "global") return true;
    if (req.rest.startsWith(`${h.rest}:`)) return true;
    if (h.rest === "tasks" && req.rest.startsWith("task:")) return true;
    if (h.rest === "dag:all" && req.rest.startsWith("dag:")) return true;
    if (h.rest === "documents" && req.rest.startsWith("document:")) return true;
    if (
      h.rest === "architecture" &&
      (req.rest === "dag:node-architecture" || req.rest.startsWith("dag:domain-"))
    ) {
      return true;
    }
  }
  return false;
}

function mapLockRow(row: any, projectSlug: string, includeToken = false): ProjectLockInfo {
  const expiresAt = row.expires_at ? new Date(row.expires_at) : new Date();
  const acquiredAt = row.acquired_at ? new Date(row.acquired_at) : new Date();
  const remainingSec = Math.max(0, Math.ceil((expiresAt.getTime() - Date.now()) / 1000));
  return {
    resourceKey: row.resource_key,
    projectId: row.project_id,
    projectSlug,
    holderUserId: row.holder_user_id,
    holderName: row.holder_name,
    holderSource: (row.holder_source || "web") as LockHolderSource,
    ...(includeToken ? { leaseToken: row.lease_token } : {}),
    reason: row.reason || "",
    acquiredAt: acquiredAt.toISOString(),
    expiresAt: expiresAt.toISOString(),
    remainingSec,
  };
}

export class LockConflictError extends Error {
  readonly code = "LOCK_CONFLICT";
  readonly status = 409;
  readonly resourceKey: string;
  readonly holderUserId: string;
  readonly holderName: string;
  readonly holderSource: LockHolderSource;
  readonly reason: string;
  readonly expiresAt: string;
  readonly retryAfterSec: number;
  readonly conflictingLock: ProjectLockInfo;

  constructor(requestedResourceKey: string, lock: ProjectLockInfo) {
    const sourceLabel =
      lock.holderSource === "mcp" ? "MCP" : lock.holderSource === "moot" ? "Moot" : "Web";
    const reasonText = lock.reason ? `（${lock.reason}）` : "";
    const retryAfterSec = Math.max(1, lock.remainingSec || 1);
    super(
      `资源 ${requestedResourceKey} 正被 ${lock.holderName} (${sourceLabel}) 锁定${reasonText}，请稍后重试（约 ${retryAfterSec}s 后释放）`
    );
    this.name = "LockConflictError";
    this.resourceKey = requestedResourceKey;
    this.holderUserId = lock.holderUserId;
    this.holderName = lock.holderName;
    this.holderSource = lock.holderSource;
    this.reason = lock.reason;
    this.expiresAt = lock.expiresAt;
    this.retryAfterSec = retryAfterSec;
    this.conflictingLock = lock;
  }

  toHttpPayload() {
    return {
      error: this.message,
      code: this.code,
      resourceKey: this.resourceKey,
      holderUserId: this.holderUserId,
      holderName: this.holderName,
      holderSource: this.holderSource,
      reason: this.reason,
      expiresAt: this.expiresAt,
      retryAfterSec: this.retryAfterSec,
      lock: this.conflictingLock,
    };
  }
}

export function isLockConflictError(err: unknown): err is LockConflictError {
  return (
    err instanceof LockConflictError ||
    (Boolean(err) && typeof err === "object" && (err as any).code === "LOCK_CONFLICT")
  );
}

function isExplicitLockOwnedByActor(row: any, actor: LockActor): boolean {
  if (isEphemeralToken(String(row.lease_token || ""))) {
    return false;
  }
  if (row.holder_user_id !== actor.userId) {
    return false;
  }
  if (actor.leaseToken) {
    return row.lease_token === actor.leaseToken;
  }
  // When no leaseToken is supplied, different surface (e.g. Web vs MCP) still conflicts
  return row.holder_source === actor.source;
}

async function resolveProjectIdBySlug(slug: string): Promise<string | null> {
  const res = await dbQuery<{ id: string }>("SELECT id FROM projects WHERE slug = $1 LIMIT 1", [
    slug,
  ]);
  return res.rows[0]?.id || null;
}

async function broadcastLocksChanged(slug: string): Promise<ProjectLockInfo[]> {
  const locks = await listActiveProjectLocks(slug);
  sseHub.broadcast(slug, "locks_changed", {
    slug,
    locks,
    ts: Date.now(),
  });
  return locks;
}

export async function listActiveProjectLocks(
  slug: string,
  opts?: { includeEphemeral?: boolean }
): Promise<ProjectLockInfo[]> {
  const projectId = await resolveProjectIdBySlug(slug);
  if (!projectId) return [];

  await dbQuery("DELETE FROM moot_locks WHERE project_id = $1 AND expires_at <= NOW()", [
    projectId,
  ]);

  const res = await dbQuery(
    `SELECT * FROM moot_locks
     WHERE project_id = $1 AND expires_at > NOW()
     ORDER BY acquired_at ASC`,
    [projectId]
  );

  const includeEphemeral = Boolean(opts?.includeEphemeral);
  return res.rows
    .filter((r) => includeEphemeral || !isEphemeralToken(String(r.lease_token || "")))
    .map((r) => mapLockRow(r, slug, false));
}

export async function listActiveLocksForUser(
  userId: string
): Promise<ProjectLockInfo[]> {
  await dbQuery("DELETE FROM moot_locks WHERE expires_at <= NOW()");
  const res = await dbQuery(
    `SELECT l.*, p.slug AS project_slug
     FROM moot_locks l
     JOIN projects p ON p.id = l.project_id
     WHERE l.holder_user_id = $1 AND l.expires_at > NOW()
     ORDER BY l.acquired_at ASC`,
    [userId]
  );
  return res.rows
    .filter((r) => !isEphemeralToken(String(r.lease_token || "")))
    .map((r) => mapLockRow(r, r.project_slug || "", false));
}

export async function acquireResourceLock(input: {
  projectSlug: string;
  resourceKey?: string;
  actor: LockActor;
  ttlSeconds?: number;
  reason?: string;
}): Promise<{ lock: ProjectLockInfo; leaseToken: string; renewed: boolean }> {
  const projectId = await resolveProjectIdBySlug(input.projectSlug);
  if (!projectId) {
    throw new Error(`项目不存在: ${input.projectSlug}`);
  }
  const normalizedKey = normalizeResourceKey(input.projectSlug, input.resourceKey || "global");
  const ttlSeconds = Math.min(600, Math.max(2, Math.round(Number(input.ttlSeconds || 120))));
  const reason = (input.reason || "").trim().slice(0, 200);

  const outcome = await withTransaction(async (client) => {
    await client.query("SELECT pg_advisory_xact_lock(hashtext($1))", [
      `moot:lock-mgr:${projectId}`,
    ]);
    await client.query("DELETE FROM moot_locks WHERE project_id = $1 AND expires_at <= NOW()", [
      projectId,
    ]);

    const activeRes = await client.query(
      "SELECT * FROM moot_locks WHERE project_id = $1 AND expires_at > NOW()",
      [projectId]
    );

    const conflicting = activeRes.rows.filter((r) =>
      areResourceKeysConflicting(r.resource_key, normalizedKey)
    );

    for (const row of conflicting) {
      const sameExactKey = row.resource_key === normalizedKey;
      const canRenew =
        sameExactKey &&
        !isEphemeralToken(String(row.lease_token || "")) &&
        row.holder_user_id === input.actor.userId &&
        row.holder_source === input.actor.source &&
        (!input.actor.leaseToken || row.lease_token === input.actor.leaseToken);

      if (canRenew) {
        const renewed = await client.query(
          `UPDATE moot_locks
           SET expires_at = NOW() + make_interval(secs => $2),
               reason = CASE WHEN $3 <> '' THEN $3 ELSE reason END
           WHERE resource_key = $1
           RETURNING *`,
          [normalizedKey, ttlSeconds, reason]
        );
        const mapped = mapLockRow(renewed.rows[0], input.projectSlug, true);
        return { lock: mapped, leaseToken: renewed.rows[0].lease_token as string, renewed: true };
      }

      throw new LockConflictError(normalizedKey, mapLockRow(row, input.projectSlug, false));
    }

    const leaseToken = `${EXPLICIT_PREFIX}${crypto.randomBytes(12).toString("hex")}`;
    const inserted = await client.query(
      `INSERT INTO moot_locks
        (resource_key, project_id, holder_user_id, holder_name, holder_source, lease_token, reason, acquired_at, expires_at)
       VALUES ($1, $2, $3, $4, $5, $6, $7, NOW(), NOW() + make_interval(secs => $8))
       RETURNING *`,
      [
        normalizedKey,
        projectId,
        input.actor.userId,
        input.actor.name,
        input.actor.source,
        leaseToken,
        reason,
        ttlSeconds,
      ]
    );
    return {
      lock: mapLockRow(inserted.rows[0], input.projectSlug, true),
      leaseToken,
      renewed: false,
    };
  });

  await broadcastLocksChanged(input.projectSlug);
  return outcome;
}

export async function releaseResourceLock(input: {
  projectSlug: string;
  resourceKey?: string;
  leaseToken?: string;
  actor: LockActor;
  isSuperAdmin?: boolean;
}): Promise<{ releasedCount: number; releasedKeys: string[] }> {
  const projectId = await resolveProjectIdBySlug(input.projectSlug);
  if (!projectId) {
    throw new Error(`项目不存在: ${input.projectSlug}`);
  }
  const normalizedKey = input.resourceKey
    ? normalizeResourceKey(input.projectSlug, input.resourceKey)
    : undefined;
  const leaseToken = input.leaseToken?.trim() || undefined;

  const releasedKeys = await withTransaction(async (client) => {
    await client.query("SELECT pg_advisory_xact_lock(hashtext($1))", [
      `moot:lock-mgr:${projectId}`,
    ]);
    await client.query("DELETE FROM moot_locks WHERE project_id = $1 AND expires_at <= NOW()", [
      projectId,
    ]);

    let candidates: any[] = [];
    if (leaseToken) {
      const res = await client.query(
        "SELECT * FROM moot_locks WHERE project_id = $1 AND lease_token = $2",
        [projectId, leaseToken]
      );
      candidates = res.rows;
    } else if (normalizedKey) {
      const res = await client.query(
        "SELECT * FROM moot_locks WHERE project_id = $1 AND resource_key = $2",
        [projectId, normalizedKey]
      );
      candidates = res.rows;
    } else {
      const res = await client.query(
        "SELECT * FROM moot_locks WHERE project_id = $1 AND holder_user_id = $2",
        [projectId, input.actor.userId]
      );
      candidates = res.rows.filter((r) => !isEphemeralToken(String(r.lease_token || "")));
    }

    const keysToDelete: string[] = [];
    for (const row of candidates) {
      if (row.holder_user_id !== input.actor.userId && !input.isSuperAdmin) {
        const err: any = new Error(
          `无权释放 ${row.holder_name} 持有的排他锁 (${row.resource_key})`
        );
        err.status = 403;
        throw err;
      }
      keysToDelete.push(row.resource_key);
    }

    if (keysToDelete.length > 0) {
      await client.query(
        "DELETE FROM moot_locks WHERE project_id = $1 AND resource_key = ANY($2::text[])",
        [projectId, keysToDelete]
      );
    }
    return keysToDelete;
  });

  if (releasedKeys.length > 0) {
    await broadcastLocksChanged(input.projectSlug);
  }
  return { releasedCount: releasedKeys.length, releasedKeys };
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/**
 * Dual-layer PostgreSQL distributed exclusive resource lock:
 * 1. Transactional lock-table arbitration (`pg_advisory_xact_lock` on project lock table)
 *    - Purges expired leases (`expires_at <= NOW()`)
 *    - Rejects with structured `LockConflictError` if held by another user / conflicting explicit lease
 *    - Serializes concurrent writes with an ephemeral lease row
 * 2. Execution-phase transactional advisory lock (`pg_advisory_xact_lock(hashtext(resourceKey))`)
 *    - Guarantees cross-process serialization even across shared explicit leases
 *    - Auto-releases on commit/rollback/disconnect; never leaks deadlocks on crash
 */
export async function withExclusiveResourceLock<T>(
  rawResourceKey: string,
  actor: LockActor,
  opts: ExclusiveLockOptions,
  fn: () => Promise<T>
): Promise<T> {
  const slug = extractSlugFromResourceKey(rawResourceKey);
  if (!slug) {
    return fn();
  }
  const resourceKey = normalizeResourceKey(slug, rawResourceKey);

  // Nested re-entrancy inside the same async execution chain
  const currentHeld = lockContextStorage.getStore();
  if (currentHeld && isKeyCoveredByContext(currentHeld, resourceKey)) {
    return fn();
  }

  const projectId = await resolveProjectIdBySlug(slug);
  if (!projectId) {
    return fn();
  }

  const conflictWaitMs = Math.max(0, opts.waitMs ?? 250);
  const ephemeralWaitMs = Math.max(500, opts.ephemeralWaitMs ?? 8000);
  const ephemeralTtlSec = Math.max(10, opts.ephemeralTtlSec ?? 45);
  const startedAt = Date.now();

  let ephemeralToken: string | null = null;

  while (true) {
    const attempt = await withTransaction(async (client) => {
      await client.query("SELECT pg_advisory_xact_lock(hashtext($1))", [
        `moot:lock-mgr:${projectId}`,
      ]);
      await client.query("DELETE FROM moot_locks WHERE project_id = $1 AND expires_at <= NOW()", [
        projectId,
      ]);

      const activeRes = await client.query(
        "SELECT * FROM moot_locks WHERE project_id = $1 AND expires_at > NOW()",
        [projectId]
      );

      const conflicting = activeRes.rows.filter((r) =>
        areResourceKeysConflicting(r.resource_key, resourceKey)
      );

      let blockingExplicit: ProjectLockInfo | null = null;
      let blockingEphemeral: ProjectLockInfo | null = null;
      let exactOwnExplicitRow = false;

      for (const row of conflicting) {
        if (isEphemeralToken(String(row.lease_token || ""))) {
          blockingEphemeral = mapLockRow(row, slug, false);
          continue;
        }
        if (isExplicitLockOwnedByActor(row, actor)) {
          if (row.resource_key === resourceKey) {
            exactOwnExplicitRow = true;
          }
          continue;
        }
        blockingExplicit = mapLockRow(row, slug, false);
      }

      if (blockingExplicit) {
        return { kind: "explicit_conflict" as const, lock: blockingExplicit };
      }
      if (blockingEphemeral) {
        return { kind: "ephemeral_busy" as const, lock: blockingEphemeral };
      }

      if (!exactOwnExplicitRow) {
        const token = `${EPHEMERAL_PREFIX}${crypto.randomBytes(10).toString("hex")}`;
        await client.query(
          `INSERT INTO moot_locks
            (resource_key, project_id, holder_user_id, holder_name, holder_source, lease_token, reason, acquired_at, expires_at)
           VALUES ($1, $2, $3, $4, $5, $6, $7, NOW(), NOW() + make_interval(secs => $8))`,
          [
            resourceKey,
            projectId,
            actor.userId,
            actor.name,
            actor.source,
            token,
            (opts.reason || "write").slice(0, 120),
            ephemeralTtlSec,
          ]
        );
        return { kind: "claimed" as const, ephemeralToken: token };
      }

      return { kind: "claimed" as const, ephemeralToken: null };
    });

    if (attempt.kind === "claimed") {
      ephemeralToken = attempt.ephemeralToken;
      break;
    }

    const elapsed = Date.now() - startedAt;
    if (attempt.kind === "explicit_conflict") {
      if (elapsed >= conflictWaitMs) {
        throw new LockConflictError(resourceKey, attempt.lock);
      }
      await sleep(Math.min(65, Math.max(15, conflictWaitMs - elapsed)));
      continue;
    }

    if (elapsed >= ephemeralWaitMs) {
      throw new LockConflictError(resourceKey, attempt.lock);
    }
    await sleep(30 + Math.floor(Math.random() * 25));
  }

  // Hold PostgreSQL transaction-scoped advisory lock during actual mutation execution
  const execClient = await getPool().connect();
  try {
    await execClient.query("BEGIN");
    await execClient.query("SELECT pg_advisory_xact_lock(hashtext($1))", [
      `moot:exec:${resourceKey}`,
    ]);

    const nextHeld = new Set<string>(currentHeld || []);
    nextHeld.add(resourceKey);
    const result = await lockContextStorage.run(nextHeld, fn);

    await execClient.query("COMMIT");
    return result;
  } catch (err) {
    await execClient.query("ROLLBACK").catch(() => {});
    throw err;
  } finally {
    execClient.release();
    if (ephemeralToken) {
      await dbQuery("DELETE FROM moot_locks WHERE resource_key = $1 AND lease_token = $2", [
        resourceKey,
        ephemeralToken,
      ]).catch(() => {});
    }
  }
}
