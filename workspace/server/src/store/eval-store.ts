import crypto from "node:crypto";
import { getPool } from "../db/pool.js";
import { ensureDatabaseSchema } from "../db/migrate.js";
import { sseHub } from "../sse/hub.js";
import { publishMootNotification } from "../mcp/mcp-push-hub.js";
import { config } from "../config.js";
import {
  fetchBitbucketPrEvalContext,
  postBitbucketBuildStatus,
  resolveBitbucketGitCloneConfig,
  type BitbucketGitCloneConfig,
  type BitbucketSyncResult,
} from "../connectors/bitbucket.js";
import type { SpatialFlowNode } from "../types.js";

export type PrEvalRunStatus =
  | "queued"
  | "merging"
  | "preparing"
  | "running"
  | "passed"
  | "failed"
  | "conflict"
  | "canceled"
  | "superseded"
  | "error";

export type PrEvalCaseStatus = "queued" | "running" | "passed" | "failed" | "skipped";

export interface PrEvalCaseSummary {
  caseId: string;
  title: string;
  category: string;
  tier: string;
  stage: number;
  stageLabel: string;
  dependsOn: string[];
  matchReason: string;
  command: string;
  status: PrEvalCaseStatus;
  ord: number;
  durationMs: number | null;
  metrics: Record<string, any>;
  assertions: Array<{
    name: string;
    status: "pass" | "fail" | "skip";
    durationMs?: number;
    message?: string;
  }>;
  errorSummary: string | null;
  startedAt: string | null;
  finishedAt: string | null;
}

export interface PrEvalStepRecord {
  id: number;
  runId: string;
  caseId: string;
  stepNo: number;
  kind: string;
  label: string;
  status: string;
  durationMs: number | null;
  detail: Record<string, any>;
  createdAt: string;
}

export interface PrEvalRunSummary {
  id: string;
  projectId: string;
  projectSlug: string;
  nodeId: string;
  prId: string;
  prTitle: string;
  sourceBranch: string;
  targetBranch: string;
  sourceCommit: string;
  targetCommit: string;
  mergeCommit: string | null;
  triggerSource: string;
  triggeredBy: string;
  tierMode: string;
  status: PrEvalRunStatus;
  phaseMessage: string;
  changedFiles: string[];
  summary: {
    total?: number;
    passed?: number;
    failed?: number;
    skipped?: number;
    running?: number;
    durationMs?: number;
    assertionsPassed?: number;
    assertionsFailed?: number;
  };
  runnerId: string | null;
  bitbucketStatusSynced: boolean;
  errorMessage: string | null;
  createdAt: string;
  startedAt: string | null;
  finishedAt: string | null;
  updatedAt: string;
  cases: PrEvalCaseSummary[];
}

export interface EvalRunnerStatus {
  online: boolean;
  runners: Array<{
    runnerId: string;
    host: string;
    concurrency: number;
    activeRunIds: string[];
    lastSeenAt: string;
  }>;
}

export type EvalRunnerIncomingEvent =
  | {
      type: "run_phase";
      status: "merging" | "preparing" | "running" | "conflict";
      phaseMessage: string;
      mergeCommit?: string;
      changedFiles?: string[];
      errorMessage?: string;
    }
  | {
      type: "suite_start";
      mergeCommit?: string;
      changedFiles?: string[];
      cases: Array<{
        caseId: string;
        title: string;
        category?: string;
        tier?: string;
        stage?: number;
        stageLabel?: string;
        dependsOn?: string[];
        matchReason?: string;
        command?: string;
      }>;
    }
  | {
      type: "case_start";
      caseId: string;
      ts?: number;
    }
  | {
      type: "case_step";
      caseId: string;
      stepNo?: number;
      kind: string;
      label: string;
      status: string;
      durationMs?: number;
      detail?: Record<string, any>;
    }
  | {
      type: "case_end";
      caseId: string;
      status: "passed" | "failed" | "skipped";
      durationMs?: number;
      metrics?: Record<string, any>;
      assertions?: Array<{
        name: string;
        status: "pass" | "fail" | "skip";
        durationMs?: number;
        message?: string;
      }>;
      errorSummary?: string | null;
    }
  | {
      type: "suite_end";
      status: "passed" | "failed";
      durationMs?: number;
      passed?: number;
      failed?: number;
      skipped?: number;
      assertionsPassed?: number;
      assertionsFailed?: number;
    }
  | {
      type: "run_error";
      errorMessage: string;
      phaseMessage?: string;
    };

// ======================== Live Runner Heartbeat Registry ========================

interface RunnerHeartbeat {
  runnerId: string;
  host: string;
  concurrency: number;
  activeRunIds: string[];
  lastSeenMs: number;
}

const runnerRegistry = new Map<string, RunnerHeartbeat>();
const RUNNER_ONLINE_TTL_MS = 35_000;

export function recordRunnerHeartbeat(payload: {
  runnerId: string;
  host?: string;
  concurrency?: number;
  activeRunIds?: string[];
}): EvalRunnerStatus {
  const id = String(payload.runnerId || "eval-runner").trim() || "eval-runner";
  runnerRegistry.set(id, {
    runnerId: id,
    host: String(payload.host || "moss-dev-2"),
    concurrency: Number(payload.concurrency || 2),
    activeRunIds: Array.isArray(payload.activeRunIds) ? payload.activeRunIds.map(String) : [],
    lastSeenMs: Date.now(),
  });
  return getEvalRunnerStatus();
}

export function getEvalRunnerStatus(): EvalRunnerStatus {
  const now = Date.now();
  const alive: EvalRunnerStatus["runners"] = [];
  for (const [id, info] of runnerRegistry.entries()) {
    if (now - info.lastSeenMs > RUNNER_ONLINE_TTL_MS * 3) {
      runnerRegistry.delete(id);
      continue;
    }
    if (now - info.lastSeenMs <= RUNNER_ONLINE_TTL_MS) {
      alive.push({
        runnerId: info.runnerId,
        host: info.host,
        concurrency: info.concurrency,
        activeRunIds: info.activeRunIds,
        lastSeenAt: new Date(info.lastSeenMs).toISOString(),
      });
    }
  }
  return {
    online: alive.length > 0,
    runners: alive,
  };
}

// ======================== Row Mapping Helpers ========================

function mapCaseRow(row: any): PrEvalCaseSummary {
  return {
    caseId: String(row.case_id),
    title: String(row.title || row.case_id),
    category: String(row.category || "e2e"),
    tier: String(row.tier || "tier1"),
    stage: Number(row.stage || 0),
    stageLabel: String(row.stage_label || ""),
    dependsOn: Array.isArray(row.depends_on) ? row.depends_on.map(String) : [],
    matchReason: String(row.match_reason || ""),
    command: String(row.command || ""),
    status: String(row.status || "queued") as PrEvalCaseStatus,
    ord: Number(row.ord || 0),
    durationMs: row.duration_ms !== null && row.duration_ms !== undefined ? Number(row.duration_ms) : null,
    metrics: row.metrics && typeof row.metrics === "object" ? row.metrics : {},
    assertions: Array.isArray(row.assertions) ? row.assertions : [],
    errorSummary: row.error_summary ? String(row.error_summary) : null,
    startedAt: row.started_at ? new Date(row.started_at).toISOString() : null,
    finishedAt: row.finished_at ? new Date(row.finished_at).toISOString() : null,
  };
}

function mapStepRow(row: any): PrEvalStepRecord {
  return {
    id: Number(row.id),
    runId: String(row.run_id),
    caseId: String(row.case_id),
    stepNo: Number(row.step_no || 0),
    kind: String(row.kind || "log"),
    label: String(row.label || ""),
    status: String(row.status || "ok"),
    durationMs: row.duration_ms !== null && row.duration_ms !== undefined ? Number(row.duration_ms) : null,
    detail: row.detail && typeof row.detail === "object" ? row.detail : {},
    createdAt: new Date(row.created_at).toISOString(),
  };
}

function mapRunRow(row: any, cases: PrEvalCaseSummary[] = []): PrEvalRunSummary {
  return {
    id: String(row.id),
    projectId: String(row.project_id),
    projectSlug: String(row.project_slug),
    nodeId: String(row.node_id),
    prId: String(row.pr_id),
    prTitle: String(row.pr_title || ""),
    sourceBranch: String(row.source_branch || ""),
    targetBranch: String(row.target_branch || ""),
    sourceCommit: String(row.source_commit || ""),
    targetCommit: String(row.target_commit || ""),
    mergeCommit: row.merge_commit ? String(row.merge_commit) : null,
    triggerSource: String(row.trigger_source || "manual"),
    triggeredBy: String(row.triggered_by || "system"),
    tierMode: String(row.tier_mode || "diff"),
    status: String(row.status || "queued") as PrEvalRunStatus,
    phaseMessage: String(row.phase_message || ""),
    changedFiles: Array.isArray(row.changed_files) ? row.changed_files : [],
    summary: row.summary && typeof row.summary === "object" ? row.summary : {},
    runnerId: row.runner_id ? String(row.runner_id) : null,
    bitbucketStatusSynced: Boolean(row.bitbucket_status_synced),
    errorMessage: row.error_message ? String(row.error_message) : null,
    createdAt: new Date(row.created_at).toISOString(),
    startedAt: row.started_at ? new Date(row.started_at).toISOString() : null,
    finishedAt: row.finished_at ? new Date(row.finished_at).toISOString() : null,
    updatedAt: new Date(row.updated_at).toISOString(),
    cases,
  };
}

async function loadCasesForRunIds(runIds: string[]): Promise<Map<string, PrEvalCaseSummary[]>> {
  const map = new Map<string, PrEvalCaseSummary[]>();
  if (!runIds.length) return map;
  const pool = getPool();
  const res = await pool.query(
    `SELECT * FROM pr_eval_cases WHERE run_id = ANY($1::text[]) ORDER BY ord ASC, id ASC`,
    [runIds]
  );
  for (const row of res.rows) {
    const rid = String(row.run_id);
    if (!map.has(rid)) map.set(rid, []);
    map.get(rid)!.push(mapCaseRow(row));
  }
  return map;
}

async function loadRunSummaryById(runId: string): Promise<PrEvalRunSummary | null> {
  const pool = getPool();
  const res = await pool.query(`SELECT * FROM pr_eval_runs WHERE id = $1`, [runId]);
  if (!res.rows.length) return null;
  const casesMap = await loadCasesForRunIds([runId]);
  return mapRunRow(res.rows[0], casesMap.get(runId) || []);
}

async function getRawBitbucketNodeConfig(projectId: string, nodeId: string): Promise<Record<string, any> | null> {
  const pool = getPool();
  const res = await pool.query(
    `SELECT config FROM canvas_nodes WHERE project_id = $1 AND id = $2 LIMIT 1`,
    [projectId, nodeId]
  );
  if (!res.rows.length) return null;
  return res.rows[0].config && typeof res.rows[0].config === "object" ? res.rows[0].config : {};
}

// ======================== Enqueue & Query Operations ========================

export async function enqueuePrEvalRun(input: {
  projectId: string;
  projectSlug: string;
  nodeId: string;
  prId: string;
  prTitle?: string;
  sourceBranch?: string;
  targetBranch?: string;
  sourceCommit?: string;
  targetCommit?: string;
  changedFiles?: string[];
  conflicted?: boolean;
  triggerSource: "manual" | "webhook" | "sync";
  triggeredBy: string;
  tierMode?: "diff" | "full";
}): Promise<PrEvalRunSummary> {
  await ensureDatabaseSchema();
  const pool = getPool();
  const runId = `eval-${Date.now().toString(36)}-${crypto.randomBytes(3).toString("hex")}`;
  const tierMode = input.tierMode === "full" ? "full" : "diff";

  // Supersede any in-flight older runs for the same PR
  await pool.query(
    `UPDATE pr_eval_runs
     SET status = 'superseded',
         phase_message = '已被新的评测任务取代',
         finished_at = COALESCE(finished_at, NOW()),
         updated_at = NOW()
     WHERE project_id = $1
       AND node_id = $2
       AND pr_id = $3
       AND status IN ('queued', 'merging', 'preparing', 'running')`,
    [input.projectId, input.nodeId, input.prId]
  );

  const initialStatus: PrEvalRunStatus = input.conflicted ? "conflict" : "queued";
  const initialPhase = input.conflicted
    ? `与目标分支 ${input.targetBranch || "dev"} 存在合并冲突，无法执行合并态 E2E`
    : "等待 Eval Runner 领单并合并 PR 代码...";

  await pool.query(
    `INSERT INTO pr_eval_runs (
      id, project_id, project_slug, node_id, pr_id, pr_title,
      source_branch, target_branch, source_commit, target_commit,
      trigger_source, triggered_by, tier_mode, status, phase_message,
      changed_files, summary, error_message, finished_at
    ) VALUES (
      $1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16::jsonb,$17::jsonb,$18,$19
    )`,
    [
      runId,
      input.projectId,
      input.projectSlug,
      input.nodeId,
      input.prId,
      input.prTitle || `PR #${input.prId}`,
      input.sourceBranch || "",
      input.targetBranch || "",
      input.sourceCommit || "",
      input.targetCommit || "",
      input.triggerSource,
      input.triggeredBy,
      tierMode,
      initialStatus,
      initialPhase,
      JSON.stringify(input.changedFiles || []),
      JSON.stringify({ total: 0, passed: 0, failed: 0, skipped: 0, running: 0 }),
      input.conflicted ? "Bitbucket 预检提示该 PR 与目标分支存在冲突" : null,
      input.conflicted ? new Date() : null,
    ]
  );

  const created = (await loadRunSummaryById(runId))!;
  sseHub.broadcast(input.projectSlug, "eval_run_updated", {
    slug: input.projectSlug,
    nodeId: input.nodeId,
    prId: input.prId,
    run: created,
    ts: Date.now(),
  });

  // Optionally sync INPROGRESS / FAILED to Bitbucket Server when enabled on node config
  void maybeSyncBitbucketStatus(created);

  return created;
}

export async function listNodeEvalOverview(
  projectId: string,
  nodeId: string
): Promise<{
  runnerStatus: EvalRunnerStatus;
  latestByPr: Record<string, PrEvalRunSummary>;
  recentRuns: PrEvalRunSummary[];
}> {
  await ensureDatabaseSchema();
  const pool = getPool();

  // Pick the latest non-superseded run per PR, falling back to latest overall
  const latestRes = await pool.query(
    `SELECT DISTINCT ON (pr_id) *
     FROM pr_eval_runs
     WHERE project_id = $1 AND node_id = $2
     ORDER BY pr_id, (status = 'superseded') ASC, created_at DESC`,
    [projectId, nodeId]
  );

  const recentRes = await pool.query(
    `SELECT *
     FROM pr_eval_runs
     WHERE project_id = $1 AND node_id = $2
     ORDER BY created_at DESC
     LIMIT 30`,
    [projectId, nodeId]
  );

  const allRunIds = Array.from(
    new Set([
      ...latestRes.rows.map((r: any) => String(r.id)),
      ...recentRes.rows.map((r: any) => String(r.id)),
    ])
  );
  const casesMap = await loadCasesForRunIds(allRunIds);

  const latestByPr: Record<string, PrEvalRunSummary> = {};
  for (const row of latestRes.rows) {
    const mapped = mapRunRow(row, casesMap.get(String(row.id)) || []);
    latestByPr[mapped.prId] = mapped;
  }

  const recentRuns = recentRes.rows.map((row: any) =>
    mapRunRow(row, casesMap.get(String(row.id)) || [])
  );

  return {
    runnerStatus: getEvalRunnerStatus(),
    latestByPr,
    recentRuns,
  };
}

export async function getEvalRunDetail(
  projectId: string,
  runId: string
): Promise<{
  run: PrEvalRunSummary;
  stepsByCase: Record<string, PrEvalStepRecord[]>;
  history: PrEvalRunSummary[];
} | null> {
  await ensureDatabaseSchema();
  const pool = getPool();
  const runRes = await pool.query(
    `SELECT * FROM pr_eval_runs WHERE project_id = $1 AND id = $2 LIMIT 1`,
    [projectId, runId]
  );
  if (!runRes.rows.length) return null;

  const row = runRes.rows[0];
  const [casesMap, stepsRes, histRes] = await Promise.all([
    loadCasesForRunIds([runId]),
    pool.query(`SELECT * FROM pr_eval_steps WHERE run_id = $1 ORDER BY id ASC LIMIT 2000`, [runId]),
    pool.query(
      `SELECT * FROM pr_eval_runs
       WHERE project_id = $1 AND node_id = $2 AND pr_id = $3
       ORDER BY created_at DESC
       LIMIT 10`,
      [projectId, row.node_id, row.pr_id]
    ),
  ]);

  const stepsByCase: Record<string, PrEvalStepRecord[]> = {};
  for (const sr of stepsRes.rows) {
    const mapped = mapStepRow(sr);
    if (!stepsByCase[mapped.caseId]) stepsByCase[mapped.caseId] = [];
    stepsByCase[mapped.caseId].push(mapped);
  }

  const histIds = histRes.rows.map((r: any) => String(r.id));
  const histCases = await loadCasesForRunIds(histIds);
  const history = histRes.rows.map((r: any) => mapRunRow(r, histCases.get(String(r.id)) || []));

  return {
    run: mapRunRow(row, casesMap.get(runId) || []),
    stepsByCase,
    history,
  };
}

export async function cancelEvalRun(
  projectId: string,
  runId: string
): Promise<PrEvalRunSummary | null> {
  await ensureDatabaseSchema();
  const pool = getPool();
  const res = await pool.query(
    `UPDATE pr_eval_runs
     SET status = 'canceled',
         phase_message = '用户已手动中止评测',
         finished_at = COALESCE(finished_at, NOW()),
         updated_at = NOW()
     WHERE project_id = $1 AND id = $2
       AND status IN ('queued', 'merging', 'preparing', 'running')
     RETURNING *`,
    [projectId, runId]
  );
  if (!res.rows.length) {
    return loadRunSummaryById(runId);
  }
  const updated = (await loadRunSummaryById(runId))!;
  sseHub.broadcast(updated.projectSlug, "eval_run_updated", {
    slug: updated.projectSlug,
    nodeId: updated.nodeId,
    prId: updated.prId,
    run: updated,
    ts: Date.now(),
  });
  return updated;
}

// ======================== Runner Claim & Streaming Event Ingestion ========================

export interface ClaimedEvalJob {
  runId: string;
  projectId: string;
  projectSlug: string;
  nodeId: string;
  prId: string;
  prTitle: string;
  sourceBranch: string;
  targetBranch: string;
  sourceCommit: string;
  targetCommit: string;
  tierMode: string;
  changedFiles: string[];
  git: BitbucketGitCloneConfig;
}

export async function claimNextQueuedEvalRun(runnerId: string): Promise<ClaimedEvalJob | null> {
  await ensureDatabaseSchema();
  const pool = getPool();
  const client = await pool.connect();
  let claimedRow: any = null;
  try {
    await client.query("BEGIN");
    const pick = await client.query(
      `SELECT * FROM pr_eval_runs
       WHERE status = 'queued'
       ORDER BY created_at ASC
       FOR UPDATE SKIP LOCKED
       LIMIT 1`
    );
    if (!pick.rows.length) {
      await client.query("COMMIT");
      return null;
    }
    const row = pick.rows[0];
    const upd = await client.query(
      `UPDATE pr_eval_runs
       SET status = 'merging',
           runner_id = $2,
           phase_message = 'Runner 已接单，正在同步镜像并合成 PR 合并态代码...',
           started_at = COALESCE(started_at, NOW()),
           updated_at = NOW()
       WHERE id = $1
       RETURNING *`,
      [row.id, runnerId]
    );
    claimedRow = upd.rows[0];
    await client.query("COMMIT");
  } catch (err) {
    await client.query("ROLLBACK").catch(() => {});
    throw err;
  } finally {
    client.release();
  }

  const nodeCfg = await getRawBitbucketNodeConfig(claimedRow.project_id, claimedRow.node_id);
  const gitCfg = resolveBitbucketGitCloneConfig(nodeCfg || {});
  if (!gitCfg) {
    await applyEvalRunnerEvents(String(claimedRow.id), [
      {
        type: "run_error",
        errorMessage: "无法解析 Bitbucket Git 克隆地址，请检查该代码交付节点的仓库绑定配置",
      },
    ]);
    return null;
  }

  const summary = (await loadRunSummaryById(String(claimedRow.id)))!;
  sseHub.broadcast(summary.projectSlug, "eval_run_updated", {
    slug: summary.projectSlug,
    nodeId: summary.nodeId,
    prId: summary.prId,
    run: summary,
    ts: Date.now(),
  });

  return {
    runId: String(claimedRow.id),
    projectId: String(claimedRow.project_id),
    projectSlug: String(claimedRow.project_slug),
    nodeId: String(claimedRow.node_id),
    prId: String(claimedRow.pr_id),
    prTitle: String(claimedRow.pr_title || ""),
    sourceBranch: String(claimedRow.source_branch || ""),
    targetBranch: String(claimedRow.target_branch || gitCfg.defaultBranch),
    sourceCommit: String(claimedRow.source_commit || ""),
    targetCommit: String(claimedRow.target_commit || ""),
    tierMode: String(claimedRow.tier_mode || "diff"),
    changedFiles: Array.isArray(claimedRow.changed_files) ? claimedRow.changed_files : [],
    git: gitCfg,
  };
}

async function recomputeRunSummary(runId: string): Promise<PrEvalRunSummary["summary"]> {
  const pool = getPool();
  const res = await pool.query(`SELECT status, duration_ms, assertions FROM pr_eval_cases WHERE run_id = $1`, [
    runId,
  ]);
  let total = res.rows.length;
  let passed = 0;
  let failed = 0;
  let skipped = 0;
  let running = 0;
  let durationMs = 0;
  let assertionsPassed = 0;
  let assertionsFailed = 0;

  for (const r of res.rows) {
    const st = String(r.status);
    if (st === "passed") passed += 1;
    else if (st === "failed") failed += 1;
    else if (st === "skipped") skipped += 1;
    else if (st === "running") running += 1;
    if (typeof r.duration_ms === "number") durationMs += r.duration_ms;
    if (Array.isArray(r.assertions)) {
      for (const a of r.assertions) {
        if (a?.status === "pass") assertionsPassed += 1;
        else if (a?.status === "fail") assertionsFailed += 1;
      }
    }
  }

  return {
    total,
    passed,
    failed,
    skipped,
    running,
    durationMs,
    assertionsPassed,
    assertionsFailed,
  };
}

export async function applyEvalRunnerEvents(
  runId: string,
  events: EvalRunnerIncomingEvent[]
): Promise<{ canceled: boolean; status: string }> {
  await ensureDatabaseSchema();
  const pool = getPool();
  const currentRes = await pool.query(
    `SELECT id, project_id, project_slug, node_id, pr_id, status, started_at FROM pr_eval_runs WHERE id = $1`,
    [runId]
  );
  if (!currentRes.rows.length) {
    return { canceled: true, status: "not_found" };
  }
  const runMeta = currentRes.rows[0];
  if (runMeta.status === "canceled" || runMeta.status === "superseded") {
    return { canceled: true, status: String(runMeta.status) };
  }

  const slug = String(runMeta.project_slug);
  const nodeId = String(runMeta.node_id);
  const prId = String(runMeta.pr_id);

  let shouldBroadcastRun = false;
  let shouldSyncBitbucket = false;

  for (const ev of events) {
    if (ev.type === "run_phase") {
      const isTerminal = ev.status === "conflict";
      await pool.query(
        `UPDATE pr_eval_runs
         SET status = $2,
             phase_message = $3,
             merge_commit = COALESCE($4, merge_commit),
             changed_files = CASE WHEN $5::jsonb IS NOT NULL THEN $5::jsonb ELSE changed_files END,
             error_message = COALESCE($6, error_message),
             finished_at = CASE WHEN $7 THEN NOW() ELSE finished_at END,
             updated_at = NOW()
         WHERE id = $1`,
        [
          runId,
          ev.status,
          ev.phaseMessage,
          ev.mergeCommit || null,
          ev.changedFiles ? JSON.stringify(ev.changedFiles) : null,
          ev.errorMessage || null,
          isTerminal,
        ]
      );
      shouldBroadcastRun = true;
      if (isTerminal) shouldSyncBitbucket = true;
    } else if (ev.type === "suite_start") {
      await pool.query(
        `UPDATE pr_eval_runs
         SET status = 'running',
             phase_message = $2,
             merge_commit = COALESCE($3, merge_commit),
             changed_files = CASE WHEN $4::jsonb IS NOT NULL THEN $4::jsonb ELSE changed_files END,
             updated_at = NOW()
         WHERE id = $1`,
        [
          runId,
          `已就绪，开始顺序执行 ${ev.cases.length} 条 E2E 用例...`,
          ev.mergeCommit || null,
          ev.changedFiles ? JSON.stringify(ev.changedFiles) : null,
        ]
      );

      for (let i = 0; i < ev.cases.length; i++) {
        const c = ev.cases[i];
        const rowId = `${runId}::${c.caseId}`;
        await pool.query(
          `INSERT INTO pr_eval_cases (
            id, run_id, case_id, title, category, tier, stage, stage_label, depends_on, match_reason, command, status, ord
          ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9::jsonb,$10,$11,'queued',$12)
          ON CONFLICT (run_id, case_id) DO UPDATE SET
            title = EXCLUDED.title,
            category = EXCLUDED.category,
            tier = EXCLUDED.tier,
            stage = EXCLUDED.stage,
            stage_label = EXCLUDED.stage_label,
            depends_on = EXCLUDED.depends_on,
            match_reason = EXCLUDED.match_reason,
            command = EXCLUDED.command,
            ord = EXCLUDED.ord`,
          [
            rowId,
            runId,
            c.caseId,
            c.title,
            c.category || "e2e",
            c.tier || "tier1",
            Number(c.stage ?? 0),
            c.stageLabel || "",
            JSON.stringify(Array.isArray(c.dependsOn) ? c.dependsOn : []),
            c.matchReason || "",
            c.command || "",
            i,
          ]
        );
      }
      const nextSummary = await recomputeRunSummary(runId);
      await pool.query(`UPDATE pr_eval_runs SET summary = $2::jsonb, updated_at = NOW() WHERE id = $1`, [
        runId,
        JSON.stringify(nextSummary),
      ]);
      shouldBroadcastRun = true;
    } else if (ev.type === "case_start") {
      const upd = await pool.query(
        `UPDATE pr_eval_cases
         SET status = 'running', started_at = NOW()
         WHERE run_id = $1 AND case_id = $2
         RETURNING *`,
        [runId, ev.caseId]
      );
      const nextSummary = await recomputeRunSummary(runId);
      const caseTitle = upd.rows[0]?.title || ev.caseId;
      await pool.query(
        `UPDATE pr_eval_runs
         SET status = 'running',
             phase_message = $2,
             summary = $3::jsonb,
             updated_at = NOW()
         WHERE id = $1`,
        [runId, `正在执行：${caseTitle}`, JSON.stringify(nextSummary)]
      );
      if (upd.rows.length) {
        sseHub.broadcast(slug, "eval_case_updated", {
          slug,
          nodeId,
          prId,
          runId,
          caseItem: mapCaseRow(upd.rows[0]),
          summary: nextSummary,
          ts: Date.now(),
        });
      }
      shouldBroadcastRun = true;
    } else if (ev.type === "case_step") {
      const ins = await pool.query(
        `INSERT INTO pr_eval_steps (run_id, case_id, step_no, kind, label, status, duration_ms, detail)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8::jsonb)
         RETURNING *`,
        [
          runId,
          ev.caseId,
          Number(ev.stepNo || 0),
          ev.kind || "log",
          ev.label || "",
          ev.status || "ok",
          ev.durationMs ?? null,
          JSON.stringify(ev.detail || {}),
        ]
      );
      sseHub.broadcast(slug, "eval_step_appended", {
        slug,
        nodeId,
        prId,
        runId,
        caseId: ev.caseId,
        step: mapStepRow(ins.rows[0]),
        ts: Date.now(),
      });
    } else if (ev.type === "case_end") {
      const upd = await pool.query(
        `UPDATE pr_eval_cases
         SET status = $3,
             duration_ms = $4,
             metrics = $5::jsonb,
             assertions = $6::jsonb,
             error_summary = $7,
             finished_at = NOW()
         WHERE run_id = $1 AND case_id = $2
         RETURNING *`,
        [
          runId,
          ev.caseId,
          ev.status,
          ev.durationMs ?? null,
          JSON.stringify(ev.metrics || {}),
          JSON.stringify(ev.assertions || []),
          ev.errorSummary || null,
        ]
      );
      const nextSummary = await recomputeRunSummary(runId);
      await pool.query(`UPDATE pr_eval_runs SET summary = $2::jsonb, updated_at = NOW() WHERE id = $1`, [
        runId,
        JSON.stringify(nextSummary),
      ]);
      if (upd.rows.length) {
        sseHub.broadcast(slug, "eval_case_updated", {
          slug,
          nodeId,
          prId,
          runId,
          caseItem: mapCaseRow(upd.rows[0]),
          summary: nextSummary,
          ts: Date.now(),
        });
      }
      shouldBroadcastRun = true;
    } else if (ev.type === "suite_end") {
      const computed = await recomputeRunSummary(runId);
      const totalDuration =
        typeof ev.durationMs === "number"
          ? ev.durationMs
          : runMeta.started_at
          ? Math.max(0, Date.now() - new Date(runMeta.started_at).getTime())
          : computed.durationMs || 0;
      const finalSummary = {
        ...computed,
        passed: ev.passed ?? computed.passed,
        failed: ev.failed ?? computed.failed,
        skipped: ev.skipped ?? computed.skipped,
        assertionsPassed: ev.assertionsPassed ?? computed.assertionsPassed,
        assertionsFailed: ev.assertionsFailed ?? computed.assertionsFailed,
        running: 0,
        durationMs: totalDuration,
      };
      const finalStatus: PrEvalRunStatus =
        ev.status === "passed" && (finalSummary.failed || 0) === 0 ? "passed" : "failed";
      const phaseMsg =
        finalStatus === "passed"
          ? `全部 ${finalSummary.passed}/${finalSummary.total} 条 E2E 用例通过`
          : `${finalSummary.failed} 条用例未通过（${finalSummary.passed}/${finalSummary.total} 通过）`;

      await pool.query(
        `UPDATE pr_eval_runs
         SET status = $2,
             phase_message = $3,
             summary = $4::jsonb,
             finished_at = NOW(),
             updated_at = NOW()
         WHERE id = $1`,
        [runId, finalStatus, phaseMsg, JSON.stringify(finalSummary)]
      );
      shouldBroadcastRun = true;
      shouldSyncBitbucket = true;
    } else if (ev.type === "run_error") {
      await pool.query(
        `UPDATE pr_eval_runs
         SET status = 'error',
             phase_message = $2,
             error_message = $3,
             finished_at = NOW(),
             updated_at = NOW()
         WHERE id = $1`,
        [runId, ev.phaseMessage || "执行环境异常", ev.errorMessage]
      );
      shouldBroadcastRun = true;
      shouldSyncBitbucket = true;
    }
  }

  const latest = await loadRunSummaryById(runId);
  if (shouldBroadcastRun && latest) {
    sseHub.broadcast(slug, "eval_run_updated", {
      slug,
      nodeId,
      prId,
      run: latest,
      ts: Date.now(),
    });
  }
  if (shouldSyncBitbucket && latest) {
    void maybeSyncBitbucketStatus(latest);
    if (
      latest.status === "passed" ||
      latest.status === "failed" ||
      latest.status === "conflict" ||
      latest.status === "error"
    ) {
      void publishMootNotification({
        projectSlug: latest.projectSlug,
        kind: "pr_eval_completed",
        severity: latest.status === "passed" ? "info" : "warning",
        actor: "Eval Runner",
        recipient: "broadcast",
        title: `PR #${latest.prId} 自动化评测${
          latest.status === "passed"
            ? "通过"
            : latest.status === "conflict"
            ? "合并冲突"
            : "拦截失败"
        }`,
        summary: `${latest.phaseMessage}${
          latest.summary?.durationMs ? ` · ${(latest.summary.durationMs / 1000).toFixed(1)}s` : ""
        }`,
        resourceUris: [
          `moot://projects/${latest.projectSlug}/evals`,
          `moot://projects/${latest.projectSlug}/overview`,
        ],
        entityIds: [latest.nodeId, `pr-${latest.prId}`, latest.id],
        payload: {
          nodeId: latest.nodeId,
          prId: latest.prId,
          runId: latest.id,
          status: latest.status,
          summary: latest.summary,
        },
      }).catch(() => {});
    }
  }

  return { canceled: false, status: latest?.status || String(runMeta.status) };
}

async function maybeSyncBitbucketStatus(run: PrEvalRunSummary): Promise<void> {
  try {
    if (!run.sourceCommit) return;
    const nodeCfg = await getRawBitbucketNodeConfig(run.projectId, run.nodeId);
    if (!nodeCfg || nodeCfg.enableBitbucketBuildStatus !== true) return;

    const bbState: "INPROGRESS" | "SUCCESSFUL" | "FAILED" =
      run.status === "passed"
        ? "SUCCESSFUL"
        : run.status === "failed" || run.status === "conflict" || run.status === "error"
        ? "FAILED"
        : "INPROGRESS";

    const base = config.publicBaseUrl || "http://47.116.219.16:8420";
    const url = `${base}/?project=${encodeURIComponent(run.projectSlug)}#bitbucket_eval/${encodeURIComponent(
      run.nodeId
    )}/${encodeURIComponent(run.prId)}/${encodeURIComponent(run.id)}`;

    const res = await postBitbucketBuildStatus(nodeCfg, run.sourceCommit, {
      state: bbState,
      key: `MOOT-E2E-GATE-PR-${run.prId}`,
      name: `Moot E2E Gate (PR #${run.prId})`,
      url,
      description: run.phaseMessage || `Moot E2E: ${run.status}`,
    });

    if (res.ok) {
      const pool = getPool();
      await pool.query(`UPDATE pr_eval_runs SET bitbucket_status_synced = TRUE WHERE id = $1`, [
        run.id,
      ]);
    }
  } catch {
    // Non-fatal: never break eval pipeline on build status writeback
  }
}

// ======================== Auto-Intercept Changed Open PRs on Sync ========================

export async function autoInterceptChangedPrsOnSync(params: {
  projectId: string;
  projectSlug: string;
  node: SpatialFlowNode;
  syncResult: BitbucketSyncResult;
  triggeredBy?: string;
}): Promise<PrEvalRunSummary[]> {
  if (params.node.config?.autoEvalOnPrChange !== true) return [];
  if (params.syncResult.status !== "connected") return [];

  const openPrs = (params.syncResult.pullRequests || []).filter(
    (p) => String(p.state).toUpperCase() === "OPEN" && p.sourceCommit
  );
  if (!openPrs.length) return [];

  const overview = await listNodeEvalOverview(params.projectId, params.node.id);
  const enqueued: PrEvalRunSummary[] = [];
  const defaultTier = params.node.config?.evalDefaultTier === "full" ? "full" : "diff";

  for (const pr of openPrs.slice(0, 6)) {
    const prev = overview.latestByPr[pr.id];
    const sameCommits =
      prev &&
      prev.sourceCommit === (pr.sourceCommit || "") &&
      prev.targetCommit === (pr.targetCommit || "") &&
      prev.status !== "canceled" &&
      prev.status !== "error";
    if (sameCommits) continue;

    try {
      const ctx = await fetchBitbucketPrEvalContext(params.node.config || {}, pr.id);
      const run = await enqueuePrEvalRun({
        projectId: params.projectId,
        projectSlug: params.projectSlug,
        nodeId: params.node.id,
        prId: pr.id,
        prTitle: ctx.title || pr.title,
        sourceBranch: ctx.sourceBranch || pr.sourceBranch,
        targetBranch: ctx.targetBranch || pr.targetBranch,
        sourceCommit: ctx.sourceCommit || pr.sourceCommit || "",
        targetCommit: ctx.targetCommit || pr.targetCommit || "",
        changedFiles: ctx.changedFiles,
        conflicted: ctx.conflicted,
        triggerSource: "sync",
        triggeredBy: params.triggeredBy || "Bitbucket 自动拦截",
        tierMode: defaultTier,
      });
      enqueued.push(run);
    } catch {
      // ignore individual PR context lookup errors during background sync
    }
  }
  return enqueued;
}
