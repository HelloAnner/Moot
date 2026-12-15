import crypto from "node:crypto";
import { dbQuery } from "../db/pool.js";
import type {
  ComponentBlueprint,
  MoleculeCardItem,
  MoleculeNodeData,
  NodeRecord,
} from "../types.js";

function mapRecordRow(row: any): NodeRecord {
  return {
    id: row.id,
    projectId: row.project_id,
    nodeId: row.node_id,
    parentRecordId: row.parent_record_id || null,
    recordKind: row.record_kind || "card",
    groupKey: row.group_key || "default",
    title: row.title,
    status: row.status || "open",
    ownerName: row.owner_name || undefined,
    summary: row.summary || "",
    bodyMd: row.body_md || "",
    tags: Array.isArray(row.tags) ? row.tags : [],
    payload: row.payload && typeof row.payload === "object" ? row.payload : {},
    ord: Number(row.ord || 0),
    createdAt: row.created_at ? new Date(row.created_at).toISOString() : new Date().toISOString(),
    updatedAt: row.updated_at ? new Date(row.updated_at).toISOString() : new Date().toISOString(),
  };
}

export function validateRecordAgainstBlueprint(
  blueprint: ComponentBlueprint | null,
  input: {
    groupKey?: string;
    status?: string;
    payload?: Record<string, any>;
  }
): { warnings: string[]; normalizedGroup: string; normalizedStatus: string } {
  const warnings: string[] = [];
  const schema = blueprint?.dataSchema;
  let normalizedGroup = input.groupKey?.trim() || "default";
  let normalizedStatus = input.status?.trim() || "open";

  if (!schema) {
    return { warnings, normalizedGroup, normalizedStatus };
  }

  if (schema.allowedGroups && schema.allowedGroups.length > 0) {
    if (normalizedGroup === "default") {
      normalizedGroup = schema.allowedGroups[0];
    } else if (!schema.allowedGroups.includes(normalizedGroup)) {
      warnings.push(
        `groupKey「${normalizedGroup}」不在推荐分组 [${schema.allowedGroups.join(", ")}] 内（已保留原值）。`
      );
    }
  }

  if (schema.allowedStatuses && schema.allowedStatuses.length > 0) {
    if (normalizedStatus === "open" && !schema.allowedStatuses.includes("open")) {
      normalizedStatus = schema.allowedStatuses[0];
    } else if (!schema.allowedStatuses.includes(normalizedStatus)) {
      warnings.push(
        `status「${normalizedStatus}」不在推荐状态 [${schema.allowedStatuses.join(", ")}] 内（已保留原值）。`
      );
    }
  }

  const payload = input.payload || {};
  for (const field of schema.fields || []) {
    const val = payload[field.key];
    if (field.required && (val === undefined || val === null || val === "")) {
      warnings.push(`缺少蓝图必填字段「${field.key}」(${field.label}：${field.description})`);
    }
    if (
      val !== undefined &&
      field.type === "enum" &&
      field.enumValues &&
      field.enumValues.length > 0 &&
      !field.enumValues.includes(String(val))
    ) {
      warnings.push(
        `字段「${field.key}」值「${val}」不在枚举 [${field.enumValues.join(", ")}] 内`
      );
    }
  }

  return { warnings, normalizedGroup, normalizedStatus };
}

export async function listNodeRecords(projectId: string, nodeId: string): Promise<NodeRecord[]> {
  const res = await dbQuery(
    `SELECT * FROM node_records
     WHERE project_id = $1 AND node_id = $2
     ORDER BY ord ASC, created_at ASC`,
    [projectId, nodeId]
  );
  return res.rows.map(mapRecordRow);
}

export async function listAllProjectNodeRecords(
  projectId: string
): Promise<Record<string, NodeRecord[]>> {
  const res = await dbQuery(
    `SELECT * FROM node_records
     WHERE project_id = $1
     ORDER BY node_id ASC, ord ASC, created_at ASC`,
    [projectId]
  );
  const out: Record<string, NodeRecord[]> = {};
  for (const row of res.rows) {
    const rec = mapRecordRow(row);
    if (!out[rec.nodeId]) out[rec.nodeId] = [];
    out[rec.nodeId].push(rec);
  }
  return out;
}

export async function upsertNodeRecord(
  projectId: string,
  nodeId: string,
  input: {
    id?: string;
    parentRecordId?: string | null;
    recordKind?: NodeRecord["recordKind"];
    groupKey?: string;
    title: string;
    status?: string;
    ownerName?: string;
    summary?: string;
    bodyMd?: string;
    tags?: string[];
    payload?: Record<string, any>;
    ord?: number;
  },
  blueprint?: ComponentBlueprint | null
): Promise<{ record: NodeRecord; warnings: string[] }> {
  const validation = validateRecordAgainstBlueprint(blueprint || null, {
    groupKey: input.groupKey,
    status: input.status,
    payload: input.payload,
  });

  const existing = input.id
    ? await dbQuery(
        "SELECT * FROM node_records WHERE project_id = $1 AND node_id = $2 AND id = $3 LIMIT 1",
        [projectId, nodeId, input.id]
      )
    : { rows: [] };

  const id = input.id?.trim() || `rec-${Date.now().toString(36)}-${crypto.randomBytes(3).toString("hex")}`;
  const prev = existing.rows[0] ? mapRecordRow(existing.rows[0]) : null;
  const recordKind =
    input.recordKind ||
    prev?.recordKind ||
    (blueprint?.dataSchema?.recordKind === "metric"
      ? "metric"
      : blueprint?.dataSchema?.recordKind === "event"
      ? "event"
      : blueprint?.dataSchema?.recordKind === "graph_node"
      ? "graph_node"
      : blueprint?.dataSchema?.recordKind === "kv"
      ? "kv"
      : "card");

  const nextOrd =
    input.ord !== undefined
      ? input.ord
      : prev?.ord ??
        Number(
          (
            await dbQuery(
              "SELECT COALESCE(MAX(ord), -1) + 1 AS next_ord FROM node_records WHERE project_id = $1 AND node_id = $2",
              [projectId, nodeId]
            )
          ).rows[0]?.next_ord || 0
        );

  const res = await dbQuery(
    `INSERT INTO node_records
      (id, project_id, node_id, parent_record_id, record_kind, group_key, title, status, owner_name, summary, body_md, tags, payload, ord, updated_at)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13::jsonb,$14,NOW())
     ON CONFLICT (id) DO UPDATE SET
       parent_record_id = EXCLUDED.parent_record_id,
       record_kind = EXCLUDED.record_kind,
       group_key = EXCLUDED.group_key,
       title = EXCLUDED.title,
       status = EXCLUDED.status,
       owner_name = EXCLUDED.owner_name,
       summary = EXCLUDED.summary,
       body_md = EXCLUDED.body_md,
       tags = EXCLUDED.tags,
       payload = EXCLUDED.payload,
       ord = EXCLUDED.ord,
       updated_at = NOW()
     RETURNING *`,
    [
      id,
      projectId,
      nodeId,
      input.parentRecordId ?? prev?.parentRecordId ?? null,
      recordKind,
      input.groupKey !== undefined ? validation.normalizedGroup : prev?.groupKey || validation.normalizedGroup,
      input.title.trim(),
      input.status !== undefined ? validation.normalizedStatus : prev?.status || validation.normalizedStatus,
      input.ownerName !== undefined ? input.ownerName.trim() || null : prev?.ownerName || null,
      input.summary !== undefined ? input.summary.trim() : prev?.summary || "",
      input.bodyMd !== undefined ? input.bodyMd.trim() : prev?.bodyMd || "",
      input.tags !== undefined ? input.tags : prev?.tags || [],
      JSON.stringify({ ...(prev?.payload || {}), ...(input.payload || {}) }),
      nextOrd,
    ]
  );

  return { record: mapRecordRow(res.rows[0]), warnings: validation.warnings };
}

export async function deleteNodeRecord(
  projectId: string,
  nodeId: string,
  recordId: string
): Promise<boolean> {
  const res = await dbQuery(
    "DELETE FROM node_records WHERE project_id = $1 AND node_id = $2 AND id = $3",
    [projectId, nodeId, recordId]
  );
  return (res.rowCount || 0) > 0;
}

export async function deleteAllRecordsForNode(projectId: string, nodeId: string): Promise<void> {
  await dbQuery("DELETE FROM node_records WHERE project_id = $1 AND node_id = $2", [
    projectId,
    nodeId,
  ]);
}

/**
 * Derive backward-compatible MoleculeNodeData view directly from PostgreSQL `node_records`.
 */
export function deriveMoleculeNodeDataFromRecords(records: NodeRecord[]): MoleculeNodeData {
  const items: MoleculeCardItem[] = [];
  const entries: NonNullable<MoleculeNodeData["stream"]>["entries"] = [];
  const graphNodes: NonNullable<MoleculeNodeData["graph"]>["nodes"] = [];
  const graphEdges: NonNullable<MoleculeNodeData["graph"]>["edges"] = [];
  let markdown: string | undefined;

  for (const r of records) {
    if (r.recordKind === "event") {
      entries.push({
        id: r.id,
        title: r.title,
        body: r.bodyMd || r.summary,
        author: r.ownerName || "Moot",
        tag: r.groupKey || r.status,
        createdAt: r.updatedAt,
      });
    } else if (r.recordKind === "graph_node") {
      graphNodes.push({
        id: r.id,
        title: r.title,
        subtitle: r.summary,
        status: r.status,
        accent: r.payload?.accent,
        position: r.payload?.position || { x: 100 + graphNodes.length * 260, y: 120 },
      });
    } else if (r.recordKind === "graph_edge") {
      graphEdges.push({
        id: r.id,
        from: String(r.payload?.from || ""),
        to: String(r.payload?.to || ""),
        label: r.title,
        dashed: Boolean(r.payload?.dashed),
      });
    } else if (r.recordKind === "kv" && r.id.endsWith("::markdown")) {
      markdown = r.bodyMd;
    } else {
      items.push({
        id: r.id,
        title: r.title,
        status: r.status,
        group: r.groupKey,
        owner: r.ownerName,
        summary: r.summary,
        body: r.bodyMd,
        tags: r.tags,
        fields: r.payload,
        updatedAt: r.updatedAt,
      });
    }
  }

  return {
    ...(markdown ? { markdown } : {}),
    ...(items.length > 0 ? { items } : {}),
    ...(graphNodes.length > 0 || graphEdges.length > 0
      ? { graph: { nodes: graphNodes, edges: graphEdges } }
      : {}),
    ...(entries.length > 0 ? { stream: { entries } } : {}),
    updatedAt: records[records.length - 1]?.updatedAt,
  };
}
