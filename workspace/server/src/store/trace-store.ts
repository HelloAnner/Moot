import crypto from "node:crypto";
import { dbQuery } from "../db/pool.js";
import { getProjectIdBySlug, readTopology } from "./project-store.js";
import type { SpatialFlowEdge, SpatialFlowNode } from "../types.js";

export interface DagSnapshotPayload {
  version: number;
  summary: string;
  rootNodes: SpatialFlowNode[];
  rootEdges: SpatialFlowEdge[];
  childNodes: SpatialFlowNode[];
  childEdges: SpatialFlowEdge[];
  nodeRecordCounts: Record<string, number>;
  taskCount: number;
}

export interface DagSnapshotRecord {
  id: string;
  projectId: string;
  phase: "before" | "after" | "manual";
  dagHash: string;
  nodeCount: number;
  edgeCount: number;
  topologyVersion: number;
  snapshot: DagSnapshotPayload;
  createdAt: string;
}

export interface DagDiffSummary {
  addedNodes: Array<{ id: string; type: string; title: string; parentNodeId?: string | null }>;
  removedNodes: Array<{ id: string; type: string; title: string; parentNodeId?: string | null }>;
  updatedNodes: Array<{ id: string; title: string; changes: string[] }>;
  addedEdges: Array<{ id: string; from: string; to: string; label: string }>;
  removedEdges: Array<{ id: string; from: string; to: string; label: string }>;
  recordCountDeltas: Record<string, { before: number; after: number }>;
  taskCountDelta?: { before: number; after: number };
}

export interface TraceToolCallRecord {
  toolCallId: string;
  toolName: string;
  label: string;
  args: Record<string, any>;
  resultSummary: string;
  isError: boolean;
  durationMs: number;
  boardsAffected?: string[];
}

export interface TraceBlockedCallRecord {
  toolName: string;
  args: Record<string, any>;
  reason: string;
  timestamp: string;
}

export interface ConversationTraceRecord {
  id: string;
  jobId: string;
  projectId: string;
  projectSlug: string;
  sessionId: string;
  actorId?: string | null;
  actorName: string;
  canvasKind: string;
  canvasNodeId?: string | null;
  canvasTitle: string;
  canvasDepth: number;
  breadcrumb: string[];
  focusContext: Record<string, any>;
  userInput: string;
  decoratedPrompt: string;
  modelLabel?: string | null;
  status: "running" | "completed" | "error";
  assistantOutput: string;
  errorMessage?: string | null;
  toolCalls: TraceToolCallRecord[];
  blockedCalls: TraceBlockedCallRecord[];
  mutatedBoards: string[];
  mutatedEntityIds: string[];
  beforeDagSnapshotId?: string | null;
  afterDagSnapshotId?: string | null;
  dagChanged: boolean;
  dagDiff: DagDiffSummary;
  startedAt: string;
  finishedAt?: string | null;
  durationMs?: number | null;
  beforeSnapshot?: DagSnapshotRecord | null;
  afterSnapshot?: DagSnapshotRecord | null;
}

function mapSnapshotRow(row: any): DagSnapshotRecord {
  return {
    id: row.id,
    projectId: row.project_id,
    phase: row.phase || "before",
    dagHash: row.dag_hash,
    nodeCount: Number(row.node_count || 0),
    edgeCount: Number(row.edge_count || 0),
    topologyVersion: Number(row.topology_version || 1),
    snapshot: row.snapshot as DagSnapshotPayload,
    createdAt: row.created_at ? new Date(row.created_at).toISOString() : new Date().toISOString(),
  };
}

function mapTraceRow(row: any): ConversationTraceRecord {
  return {
    id: row.id,
    jobId: row.job_id,
    projectId: row.project_id,
    projectSlug: row.project_slug,
    sessionId: row.session_id,
    actorId: row.actor_id || null,
    actorName: row.actor_name,
    canvasKind: row.canvas_kind,
    canvasNodeId: row.canvas_node_id || null,
    canvasTitle: row.canvas_title || "",
    canvasDepth: Number(row.canvas_depth || 0),
    breadcrumb: Array.isArray(row.breadcrumb) ? row.breadcrumb : [],
    focusContext: row.focus_context && typeof row.focus_context === "object" ? row.focus_context : {},
    userInput: row.user_input,
    decoratedPrompt: row.decorated_prompt || "",
    modelLabel: row.model_label || null,
    status: row.status || "running",
    assistantOutput: row.assistant_output || "",
    errorMessage: row.error_message || null,
    toolCalls: Array.isArray(row.tool_calls) ? row.tool_calls : [],
    blockedCalls: Array.isArray(row.blocked_calls) ? row.blocked_calls : [],
    mutatedBoards: Array.isArray(row.mutated_boards) ? row.mutated_boards : [],
    mutatedEntityIds: Array.isArray(row.mutated_entity_ids) ? row.mutated_entity_ids : [],
    beforeDagSnapshotId: row.before_dag_snapshot_id || null,
    afterDagSnapshotId: row.after_dag_snapshot_id || null,
    dagChanged: Boolean(row.dag_changed),
    dagDiff:
      row.dag_diff && typeof row.dag_diff === "object"
        ? (row.dag_diff as DagDiffSummary)
        : {
            addedNodes: [],
            removedNodes: [],
            updatedNodes: [],
            addedEdges: [],
            removedEdges: [],
            recordCountDeltas: {},
          },
    startedAt: row.started_at ? new Date(row.started_at).toISOString() : new Date().toISOString(),
    finishedAt: row.finished_at ? new Date(row.finished_at).toISOString() : null,
    durationMs: row.duration_ms !== null && row.duration_ms !== undefined ? Number(row.duration_ms) : null,
  };
}

/**
 * Capture an immutable snapshot of the active multi-layer DAG into `dag_snapshots`.
 */
export async function captureDagSnapshot(
  slug: string,
  phase: "before" | "after" | "manual"
): Promise<DagSnapshotRecord | null> {
  const projectId = await getProjectIdBySlug(slug);
  if (!projectId) return null;

  const [topology, recCountsRes, taskCountRes] = await Promise.all([
    readTopology(slug),
    dbQuery<{ node_id: string; cnt: string }>(
      "SELECT node_id, COUNT(*)::text AS cnt FROM node_records WHERE project_id = $1 GROUP BY node_id",
      [projectId]
    ),
    dbQuery<{ cnt: string }>(
      "SELECT COUNT(*)::text AS cnt FROM tasks WHERE project_id = $1",
      [projectId]
    ),
  ]);

  const nodeRecordCounts: Record<string, number> = {};
  for (const r of recCountsRes.rows) {
    nodeRecordCounts[r.node_id] = Number(r.cnt || 0);
  }
  const taskCount = Number(taskCountRes.rows[0]?.cnt || 0);

  const payload: DagSnapshotPayload = {
    version: topology.version,
    summary: topology.summary,
    rootNodes: topology.nodes,
    rootEdges: topology.edges,
    childNodes: topology.childNodes || [],
    childEdges: topology.childEdges || [],
    nodeRecordCounts,
    taskCount,
  };

  // Canonical hash excluding volatile version number so identical graphs yield identical hashes
  const hashInput = JSON.stringify({
    rootNodes: payload.rootNodes,
    rootEdges: payload.rootEdges,
    childNodes: payload.childNodes,
    childEdges: payload.childEdges,
    nodeRecordCounts: payload.nodeRecordCounts,
    taskCount: payload.taskCount,
  });
  const dagHash = crypto.createHash("sha256").update(hashInput).digest("hex");
  const nodeCount = payload.rootNodes.length + payload.childNodes.length;
  const edgeCount = payload.rootEdges.length + payload.childEdges.length;
  const id = `snap-${Date.now().toString(36)}-${crypto.randomBytes(3).toString("hex")}`;

  const inserted = await dbQuery(
    `INSERT INTO dag_snapshots
      (id, project_id, phase, dag_hash, node_count, edge_count, topology_version, snapshot)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8::jsonb)
     RETURNING *`,
    [id, projectId, phase, dagHash, nodeCount, edgeCount, topology.version, JSON.stringify(payload)]
  );

  return mapSnapshotRow(inserted.rows[0]);
}

export function computeDagDiff(
  before: DagSnapshotPayload | null | undefined,
  after: DagSnapshotPayload | null | undefined
): DagDiffSummary {
  const empty: DagDiffSummary = {
    addedNodes: [],
    removedNodes: [],
    updatedNodes: [],
    addedEdges: [],
    removedEdges: [],
    recordCountDeltas: {},
  };
  if (!before || !after) return empty;

  const allBeforeNodes = [...(before.rootNodes || []), ...(before.childNodes || [])];
  const allAfterNodes = [...(after.rootNodes || []), ...(after.childNodes || [])];
  const beforeMap = new Map(allBeforeNodes.map((n) => [n.id, n]));
  const afterMap = new Map(allAfterNodes.map((n) => [n.id, n]));

  for (const n of allAfterNodes) {
    const prev = beforeMap.get(n.id);
    if (!prev) {
      empty.addedNodes.push({
        id: n.id,
        type: n.type,
        title: n.title,
        parentNodeId: n.parentNodeId || null,
      });
    } else {
      const changes: string[] = [];
      if (prev.title !== n.title) changes.push(`title: "${prev.title}" → "${n.title}"`);
      if (prev.type !== n.type) changes.push(`type: ${prev.type} → ${n.type}`);
      if ((prev.config?.displayBlueprintId || null) !== (n.config?.displayBlueprintId || null)) {
        changes.push(
          `displayBlueprintId: ${prev.config?.displayBlueprintId || "default"} → ${
            n.config?.displayBlueprintId || "default"
          }`
        );
      }
      if (JSON.stringify(prev.config || {}) !== JSON.stringify(n.config || {})) {
        if (!changes.some((c) => c.startsWith("displayBlueprintId"))) changes.push("config updated");
      }
      if (changes.length > 0) {
        empty.updatedNodes.push({ id: n.id, title: n.title, changes });
      }
    }
  }

  for (const n of allBeforeNodes) {
    if (!afterMap.has(n.id)) {
      empty.removedNodes.push({
        id: n.id,
        type: n.type,
        title: n.title,
        parentNodeId: n.parentNodeId || null,
      });
    }
  }

  const allBeforeEdges = [...(before.rootEdges || []), ...(before.childEdges || [])];
  const allAfterEdges = [...(after.rootEdges || []), ...(after.childEdges || [])];
  const bEdgeIds = new Set(allBeforeEdges.map((e) => e.id));
  const aEdgeIds = new Set(allAfterEdges.map((e) => e.id));

  for (const e of allAfterEdges) {
    if (!bEdgeIds.has(e.id)) {
      empty.addedEdges.push({ id: e.id, from: e.from, to: e.to, label: e.label });
    }
  }
  for (const e of allBeforeEdges) {
    if (!aEdgeIds.has(e.id)) {
      empty.removedEdges.push({ id: e.id, from: e.from, to: e.to, label: e.label });
    }
  }

  const recKeys = new Set([
    ...Object.keys(before.nodeRecordCounts || {}),
    ...Object.keys(after.nodeRecordCounts || {}),
  ]);
  for (const k of recKeys) {
    const bVal = before.nodeRecordCounts?.[k] || 0;
    const aVal = after.nodeRecordCounts?.[k] || 0;
    if (bVal !== aVal) {
      empty.recordCountDeltas[k] = { before: bVal, after: aVal };
    }
  }

  if ((before.taskCount || 0) !== (after.taskCount || 0)) {
    empty.taskCountDelta = { before: before.taskCount || 0, after: after.taskCount || 0 };
  }

  return empty;
}

export async function startConversationTrace(input: {
  jobId: string;
  slug: string;
  sessionId: string;
  actorId?: string;
  actorName: string;
  canvasKind: string;
  canvasNodeId?: string;
  canvasTitle: string;
  canvasDepth: number;
  breadcrumb: string[];
  focusContext: Record<string, any>;
  userInput: string;
  decoratedPrompt: string;
  modelLabel?: string;
  beforeSnapshot: DagSnapshotRecord | null;
}): Promise<string | null> {
  const projectId = await getProjectIdBySlug(input.slug);
  if (!projectId) return null;
  const id = `trc-${Date.now().toString(36)}-${crypto.randomBytes(3).toString("hex")}`;
  await dbQuery(
    `INSERT INTO moot_conversation_traces
      (id, job_id, project_id, project_slug, session_id, actor_id, actor_name,
       canvas_kind, canvas_node_id, canvas_title, canvas_depth, breadcrumb, focus_context,
       user_input, decorated_prompt, model_label, status, before_dag_snapshot_id)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13::jsonb,$14,$15,$16,'running',$17)`,
    [
      id,
      input.jobId,
      projectId,
      input.slug,
      input.sessionId,
      input.actorId || null,
      input.actorName,
      input.canvasKind,
      input.canvasNodeId || null,
      input.canvasTitle,
      input.canvasDepth,
      input.breadcrumb || [],
      JSON.stringify(input.focusContext || {}),
      input.userInput,
      input.decoratedPrompt,
      input.modelLabel || null,
      input.beforeSnapshot?.id || null,
    ]
  );
  return id;
}

export async function finishConversationTrace(input: {
  traceId: string;
  slug: string;
  status: "completed" | "error";
  assistantOutput: string;
  errorMessage?: string;
  toolCalls: TraceToolCallRecord[];
  blockedCalls: TraceBlockedCallRecord[];
  mutatedBoards: string[];
  mutatedEntityIds: string[];
  beforeSnapshot: DagSnapshotRecord | null;
  startedAtMs: number;
}): Promise<void> {
  const afterSnapshot = await captureDagSnapshot(input.slug, "after").catch(() => null);
  const dagChanged = Boolean(
    input.beforeSnapshot &&
      afterSnapshot &&
      input.beforeSnapshot.dagHash !== afterSnapshot.dagHash
  );
  const dagDiff = computeDagDiff(input.beforeSnapshot?.snapshot, afterSnapshot?.snapshot);
  const durationMs = Math.max(0, Date.now() - input.startedAtMs);

  await dbQuery(
    `UPDATE moot_conversation_traces
     SET status = $2,
         assistant_output = $3,
         error_message = $4,
         tool_calls = $5::jsonb,
         blocked_calls = $6::jsonb,
         mutated_boards = $7,
         mutated_entity_ids = $8,
         after_dag_snapshot_id = $9,
         dag_changed = $10,
         dag_diff = $11::jsonb,
         finished_at = NOW(),
         duration_ms = $12
     WHERE id = $1`,
    [
      input.traceId,
      input.status,
      input.assistantOutput,
      input.errorMessage || null,
      JSON.stringify(input.toolCalls || []),
      JSON.stringify(input.blockedCalls || []),
      input.mutatedBoards || [],
      input.mutatedEntityIds || [],
      afterSnapshot?.id || null,
      dagChanged,
      JSON.stringify(dagDiff),
      durationMs,
    ]
  );
}

export async function listConversationTraces(
  slug: string,
  opts?: { limit?: number; canvasNodeId?: string }
): Promise<ConversationTraceRecord[]> {
  const projectId = await getProjectIdBySlug(slug);
  if (!projectId) return [];
  const limit = Math.min(100, Math.max(1, Number(opts?.limit || 30)));
  const res = opts?.canvasNodeId
    ? await dbQuery(
        `SELECT * FROM moot_conversation_traces
         WHERE project_id = $1 AND canvas_node_id = $2
         ORDER BY started_at DESC
         LIMIT $3`,
        [projectId, opts.canvasNodeId, limit]
      )
    : await dbQuery(
        `SELECT * FROM moot_conversation_traces
         WHERE project_id = $1
         ORDER BY started_at DESC
         LIMIT $2`,
        [projectId, limit]
      );
  return res.rows.map(mapTraceRow);
}

export async function getConversationTraceDetail(
  slug: string,
  traceId: string
): Promise<ConversationTraceRecord | null> {
  const projectId = await getProjectIdBySlug(slug);
  if (!projectId) return null;
  const res = await dbQuery(
    `SELECT * FROM moot_conversation_traces WHERE project_id = $1 AND id = $2 LIMIT 1`,
    [projectId, traceId]
  );
  if (res.rows.length === 0) return null;
  const trace = mapTraceRow(res.rows[0]);

  const snapIds = [trace.beforeDagSnapshotId, trace.afterDagSnapshotId].filter(Boolean) as string[];
  if (snapIds.length > 0) {
    const snapRes = await dbQuery("SELECT * FROM dag_snapshots WHERE id = ANY($1::text[])", [
      snapIds,
    ]);
    const snapMap = new Map(snapRes.rows.map((r) => [r.id, mapSnapshotRow(r)]));
    trace.beforeSnapshot = trace.beforeDagSnapshotId
      ? snapMap.get(trace.beforeDagSnapshotId) || null
      : null;
    trace.afterSnapshot = trace.afterDagSnapshotId
      ? snapMap.get(trace.afterDagSnapshotId) || null
      : null;
  }

  return trace;
}
