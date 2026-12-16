import crypto from "node:crypto";
import { dbQuery, withTransaction } from "../db/pool.js";
import type {
  ArchitectureDoc,
  AuditEvent,
  BoardId,
  CanvasTopologyDoc,
  ChatTurnRecord,
  MailboxLetter,
  MailboxLetterKind,
  MoleculeNodeData,
  ProjectMember,
  ProjectMeta,
  ProjectSnapshot,
  ScopeConflict,
  SpatialFlowEdge,
  SpatialFlowNode,
  TaskMemo,
  TaskStatus,
} from "../types.js";
import { listAllBlueprints } from "../nodes/registry.js";
import {
  normalizeBitbucketConfigForStorage,
  redactNodeForClient,
} from "../connectors/bitbucket.js";
import {
  deriveMoleculeNodeDataFromRecords,
  listAllProjectNodeRecords,
} from "./node-instance-store.js";
import {
  assembleFullDocumentMarkdown,
  listProjectDocumentSummaries,
  upsertChunkedDocument,
} from "./document-store.js";
import { listProjectUploads } from "./upload-store.js";
import { getActiveVisualSpaceConfig } from "./visual-space-store.js";
import { listActiveProjectLocks } from "./lock-store.js";
import { namesMatchMember } from "./user-store.js";
import { sanitizeSlug } from "./fs-utils.js";
import {
  applySpatialLayoutToFlowNodes,
  computeSpatialLayout,
  L0_DOC_CARD_H,
  L0_DOC_CARD_W,
  L0_MAILBOX_H,
  L0_MAILBOX_W,
  L0_SPINE_CARD_H,
  L0_SPINE_CARD_W,
} from "../layout/spatial-layout.js";

export const DEFAULT_SOUL_MD = `# Moot · 全局架构与产研统筹中枢

## 身份与定位
我是 **Moot**，团队产研协同空间的全局架构统筹者。
- **职责**：理解团队目标、外部超长 PRD 与上传压缩包资料，按组件蓝图定义的数据契约将架构、任务、信箱与任意自定义业务组件的数据原子写入 PostgreSQL，让多人本地并行开发高效且绝不撞车。
- **原则**：表现层归组件蓝图，数据归 PostgreSQL；严守代码路径边界、契约一致性与防冲突纪律。
`;

function mapProjectRow(row: any): ProjectMeta {
  return {
    id: row.id,
    slug: row.slug,
    name: row.name,
    tagline: row.tagline || "",
    status: row.status || "active",
    techStack: Array.isArray(row.tech_stack) ? row.tech_stack : [],
    repoHint: row.repo_hint || undefined,
    members: Array.isArray(row.members) ? row.members : [],
    createdBy: row.created_by || "Anner",
    createdAt: row.created_at ? new Date(row.created_at).toISOString() : new Date().toISOString(),
    updatedAt: row.updated_at ? new Date(row.updated_at).toISOString() : new Date().toISOString(),
  };
}

export async function getProjectIdBySlug(slug: string): Promise<string | null> {
  const res = await dbQuery<{ id: string }>("SELECT id FROM projects WHERE slug = $1 LIMIT 1", [
    slug,
  ]);
  return res.rows[0]?.id || null;
}

async function requireProjectId(slug: string): Promise<string> {
  const id = await getProjectIdBySlug(slug);
  if (!id) throw new Error(`Project not found: ${slug}`);
  return id;
}

export async function listProjects(): Promise<ProjectMeta[]> {
  const res = await dbQuery("SELECT * FROM projects ORDER BY updated_at DESC");
  return res.rows.map(mapProjectRow);
}

export async function getProjectMeta(slug: string): Promise<ProjectMeta | null> {
  const res = await dbQuery("SELECT * FROM projects WHERE slug = $1 LIMIT 1", [slug]);
  return res.rows[0] ? mapProjectRow(res.rows[0]) : null;
}

export async function touchProjectUpdated(slug: string): Promise<void> {
  await dbQuery("UPDATE projects SET updated_at = NOW() WHERE slug = $1", [slug]);
}

export function buildDefaultTopology(): CanvasTopologyDoc {
  const rawNodes: SpatialFlowNode[] = [
    {
      id: "node-prd",
      type: "prd",
      title: "PRD 需求",
      subtitle: "需求真值",
      accent: "blue",
      position: { x: 0, y: 0 },
      size: { w: L0_SPINE_CARD_W, h: L0_SPINE_CARD_H },
      status: "materialized",
    },
    {
      id: "node-architecture",
      type: "architecture",
      title: "系统架构",
      subtitle: "领域与模块拓扑",
      accent: "emerald",
      position: { x: 360, y: 0 },
      size: { w: L0_SPINE_CARD_W, h: L0_SPINE_CARD_H },
      status: "materialized",
    },
    {
      id: "node-mailbox",
      type: "mailbox",
      title: "协作信箱与契约",
      subtitle: "契约对齐与预警",
      accent: "amber",
      position: { x: 442, y: 252 },
      size: { w: L0_MAILBOX_W, h: L0_MAILBOX_H },
      status: "materialized",
    },
    {
      id: "node-tasks",
      type: "tasks",
      title: "任务分工",
      subtitle: "按人透视与边界",
      accent: "violet",
      position: { x: 720, y: 0 },
      size: { w: L0_SPINE_CARD_W, h: L0_SPINE_CARD_H },
      status: "materialized",
    },
    {
      id: "node-bitbucket",
      type: "bitbucket",
      title: "代码交付",
      subtitle: "分支与 PR 回流",
      accent: "cyan",
      position: { x: 1080, y: 0 },
      size: { w: L0_SPINE_CARD_W, h: L0_SPINE_CARD_H },
      status: "materialized",
    },
  ];

  const edges: SpatialFlowEdge[] = [
    {
      id: "edge-prd-arch",
      from: "node-prd",
      to: "node-architecture",
      label: "需求建模",
      kind: "flow",
      color: "#3f76ff",
    },
    {
      id: "edge-prd-mailbox",
      from: "node-prd",
      to: "node-mailbox",
      label: "约束对齐",
      kind: "event",
      color: "#6366f1",
      dashed: true,
    },
    {
      id: "edge-arch-mailbox",
      from: "node-architecture",
      to: "node-mailbox",
      label: "契约同步",
      kind: "sync",
      color: "#64748b",
    },
    {
      id: "edge-arch-tasks",
      from: "node-architecture",
      to: "node-tasks",
      label: "领域派单",
      kind: "flow",
      color: "#3f76ff",
    },
    {
      id: "edge-mailbox-tasks",
      from: "node-mailbox",
      to: "node-tasks",
      label: "冲突预警",
      kind: "event",
      color: "#6366f1",
      dashed: true,
    },
    {
      id: "edge-tasks-bitbucket",
      from: "node-tasks",
      to: "node-bitbucket",
      label: "代码交付",
      kind: "flow",
      color: "#3f76ff",
    },
    {
      id: "edge-tasks-feedback",
      from: "node-tasks",
      to: "node-architecture",
      label: "进度回流",
      kind: "feedback",
      color: "#0d9488",
      dashed: true,
    },
    {
      id: "edge-bitbucket-feedback",
      from: "node-bitbucket",
      to: "node-architecture",
      label: "合入回流",
      kind: "feedback",
      color: "#0d9488",
      dashed: true,
    },
  ];

  const { nodes } = applySpatialLayoutToFlowNodes(rawNodes, edges, { mode: "l0-root" });

  return {
    version: 1,
    summary: "PRD 需求驱动架构与契约，按人派发无冲突任务并经代码仓库交付回流，支持动态 DAG 自动布局",
    updatedAt: new Date().toISOString(),
    nodes,
    edges,
  };
}

export async function createProjectFolder(input: {
  name: string;
  slug?: string;
  tagline?: string;
  techStack?: string[];
  repoHint?: string;
  members?: ProjectMember[];
  prdContent?: string;
  architectureNotes?: string;
  createdBy: string;
}): Promise<ProjectMeta> {
  const baseSlug = sanitizeSlug(input.slug || input.name);
  let slug = baseSlug;
  let suffix = 2;
  while (await getProjectIdBySlug(slug)) {
    slug = `${baseSlug}-${suffix++}`;
  }

  const projectId = `prj-${crypto.randomBytes(5).toString("hex")}`;
  const now = new Date().toISOString();
  const tagline = (input.tagline || "由 Moot 统筹协作的系统项目").trim();
  const techStack = input.techStack?.filter(Boolean) || [];
  const members = input.members && input.members.length > 0 ? input.members : [];
  const defaultTopology = buildDefaultTopology();

  const meta = await withTransaction(async (client) => {
    const inserted = await client.query(
      `INSERT INTO projects
        (id, slug, name, tagline, status, tech_stack, repo_hint, members, created_by, topology_version, topology_summary)
       VALUES ($1,$2,$3,$4,'active',$5,$6,$7::jsonb,$8,1,$9)
       RETURNING *`,
      [
        projectId,
        slug,
        input.name.trim(),
        tagline,
        techStack,
        input.repoHint?.trim() || null,
        JSON.stringify(members),
        input.createdBy,
        defaultTopology.summary,
      ]
    );

    // Seed default root topology nodes & edges
    for (const n of defaultTopology.nodes) {
      await client.query(
        `INSERT INTO canvas_nodes
          (id, project_id, blueprint_id, parent_node_id, title, subtitle, accent, pos_x, pos_y, width, height, status, upload_id, document_id, config)
         VALUES ($1,$2,$3,NULL,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14::jsonb)`,
        [
          n.id,
          projectId,
          n.type,
          n.title,
          n.subtitle || null,
          n.accent || null,
          n.position.x,
          n.position.y,
          n.size?.w || null,
          n.size?.h || null,
          n.status || "materialized",
          n.uploadId || null,
          n.documentId || null,
          JSON.stringify(n.config || {}),
        ]
      );
    }

    for (const e of defaultTopology.edges) {
      await client.query(
        `INSERT INTO canvas_edges
          (id, project_id, parent_node_id, from_node_id, to_node_id, label, kind, color, dashed)
         VALUES ($1,$2,NULL,$3,$4,$5,$6,$7,$8)`,
        [
          e.id,
          projectId,
          e.from,
          e.to,
          e.label,
          e.kind,
          e.color || null,
          Boolean(e.dashed),
        ]
      );
    }

    // Seed architecture & contracts
    const emptyContracts = `# ${input.name.trim()} · 共享接口与数据契约\n\n> 当 Moot 完成领域架构设计后，所有跨模块 API、数据 Schema 与事件契约将统一沉淀于此，供多人本地并行开发对齐。\n`;
    await client.query(
      `INSERT INTO project_architecture (project_id, version, summary, domains, edges, contracts_md)
       VALUES ($1, 1, $2, '[]'::jsonb, '[]'::jsonb, $3)`,
      [
        projectId,
        input.architectureNotes?.trim()
          ? "已接收人类架构描述，等待 Moot 完成领域可视化建模。"
          : "等待 Moot 基于外部 PRD 与架构输入生成领域拓扑图。",
        emptyContracts,
      ]
    );

    // Seed soul & memory
    const memoryLines = [
      `# ${input.name.trim()} · 长期记忆（MEMORY）`,
      "",
      `- **项目创建时间**：${now}`,
      `- **一句话目标**：${tagline}`,
    ];
    if (techStack.length > 0) memoryLines.push(`- **技术栈约定**：${techStack.join(" / ")}`);
    if (members.length > 0) {
      memoryLines.push(
        `- **团队成员**：${members.map((m) => `${m.name}（${m.role}${m.specialty ? ` · ${m.specialty}` : ""}）`).join("、")}`
      );
    }
    if (input.architectureNotes?.trim()) {
      memoryLines.push("", "## 人类架构初始输入", "", input.architectureNotes.trim());
    }
    await client.query(
      `INSERT INTO moot_memory (project_id, soul_md, memory_md) VALUES ($1,$2,$3)`,
      [projectId, DEFAULT_SOUL_MD, memoryLines.join("\n") + "\n"]
    );

    return mapProjectRow(inserted.rows[0]);
  });

  // Seed chunked initial PRD document in PostgreSQL
  const prdInitial =
    input.prdContent?.trim() ||
    `# ${meta.name} · 产品需求文档（PRD）\n\n> 外部 PRD 尚未导入。你可以直接拖拽超大 \`.zip\` 图文压缩包或 \`.md\` 文件到底部输入框，系统会自动分层切片入库 PostgreSQL 并交给 Moot 统筹拆解。\n`;
  await upsertChunkedDocument({
    projectId,
    nodeId: "node-prd",
    markdown: prdInitial,
    title: `${meta.name} · 产品需求文档（PRD）`,
  });

  return meta;
}

export async function updateProjectMeta(
  slug: string,
  patch: Partial<Pick<ProjectMeta, "name" | "tagline" | "status" | "techStack" | "repoHint" | "members">>
): Promise<ProjectMeta> {
  const current = await getProjectMeta(slug);
  if (!current) throw new Error(`Project not found: ${slug}`);
  const res = await dbQuery(
    `UPDATE projects
     SET name = $2, tagline = $3, status = $4, tech_stack = $5, repo_hint = $6, members = $7::jsonb, updated_at = NOW()
     WHERE slug = $1
     RETURNING *`,
    [
      slug,
      patch.name ?? current.name,
      patch.tagline ?? current.tagline,
      patch.status ?? current.status,
      patch.techStack ?? current.techStack,
      patch.repoHint ?? current.repoHint ?? null,
      JSON.stringify(patch.members ?? current.members),
    ]
  );
  return mapProjectRow(res.rows[0]);
}

// --- PRD (Backed by Hierarchical Chunked Documents in PostgreSQL) ---

export async function readPrd(slug: string, maxChars = 250_000): Promise<string> {
  const projectId = await getProjectIdBySlug(slug);
  if (!projectId) return "";
  return assembleFullDocumentMarkdown(projectId, "node-prd", maxChars);
}

export async function writePrd(slug: string, content: string): Promise<void> {
  const projectId = await requireProjectId(slug);
  await upsertChunkedDocument({
    projectId,
    nodeId: "node-prd",
    markdown: content,
  });
  await touchProjectUpdated(slug);
}

// --- Contracts & Architecture ---

export async function readContracts(slug: string): Promise<string> {
  const projectId = await getProjectIdBySlug(slug);
  if (!projectId) return "";
  const res = await dbQuery<{ contracts_md: string }>(
    "SELECT contracts_md FROM project_architecture WHERE project_id = $1",
    [projectId]
  );
  return res.rows[0]?.contracts_md || "";
}

export async function writeContracts(slug: string, content: string): Promise<void> {
  const projectId = await requireProjectId(slug);
  await dbQuery(
    `INSERT INTO project_architecture (project_id, contracts_md, updated_at)
     VALUES ($1, $2, NOW())
     ON CONFLICT (project_id) DO UPDATE SET contracts_md = EXCLUDED.contracts_md, updated_at = NOW()`,
    [projectId, content.endsWith("\n") ? content : content + "\n"]
  );
  await touchProjectUpdated(slug);
}

export async function readArchitecture(slug: string): Promise<ArchitectureDoc> {
  const projectId = await getProjectIdBySlug(slug);
  if (!projectId) {
    return { version: 1, updated_at: new Date().toISOString(), summary: "", domains: [], edges: [] };
  }
  const res = await dbQuery("SELECT * FROM project_architecture WHERE project_id = $1", [projectId]);
  const row = res.rows[0];
  if (!row) {
    return { version: 1, updated_at: new Date().toISOString(), summary: "", domains: [], edges: [] };
  }
  return {
    version: Number(row.version || 1),
    updated_at: row.updated_at ? new Date(row.updated_at).toISOString() : new Date().toISOString(),
    summary: row.summary || "",
    domains: Array.isArray(row.domains) ? row.domains : [],
    edges: Array.isArray(row.edges) ? row.edges : [],
  };
}

export async function writeArchitecture(slug: string, doc: ArchitectureDoc): Promise<ArchitectureDoc> {
  const projectId = await requireProjectId(slug);
  const nextVersion = (doc.version || 0) + 1;
  const res = await dbQuery(
    `INSERT INTO project_architecture (project_id, version, summary, domains, edges, updated_at)
     VALUES ($1, $2, $3, $4::jsonb, $5::jsonb, NOW())
     ON CONFLICT (project_id) DO UPDATE SET
       version = EXCLUDED.version,
       summary = EXCLUDED.summary,
       domains = EXCLUDED.domains,
       edges = EXCLUDED.edges,
       updated_at = NOW()
     RETURNING *`,
    [projectId, nextVersion, doc.summary || "", JSON.stringify(doc.domains || []), JSON.stringify(doc.edges || [])]
  );
  await touchProjectUpdated(slug);
  return {
    version: Number(res.rows[0].version),
    updated_at: new Date(res.rows[0].updated_at).toISOString(),
    summary: res.rows[0].summary || "",
    domains: res.rows[0].domains || [],
    edges: res.rows[0].edges || [],
  };
}

// --- Tasks ---

function mapTaskRow(row: any): TaskMemo {
  return {
    id: row.id,
    handwritten_summary: row.handwritten_summary,
    assignee: row.assignee || "待认领",
    status: (row.status || "backlog") as TaskStatus,
    domain_id: row.domain_id || "general",
    wave: Number(row.wave || 1),
    prd_refs: Array.isArray(row.prd_refs) ? row.prd_refs : [],
    depends_on: Array.isArray(row.depends_on) ? row.depends_on : [],
    blocks: Array.isArray(row.blocks) ? row.blocks : [],
    owned_paths: Array.isArray(row.owned_paths) ? row.owned_paths : [],
    shared_touchpoints: Array.isArray(row.shared_touchpoints) ? row.shared_touchpoints : [],
    out_of_scope: Array.isArray(row.out_of_scope) ? row.out_of_scope : [],
    contract_refs: Array.isArray(row.contract_refs) ? row.contract_refs : [],
    body: row.body_md || "",
    fileName: `${row.id}.md`,
    updated_at: row.updated_at ? new Date(row.updated_at).toISOString() : new Date().toISOString(),
  };
}

export async function listTasks(slug: string): Promise<TaskMemo[]> {
  const projectId = await getProjectIdBySlug(slug);
  if (!projectId) return [];
  const res = await dbQuery("SELECT * FROM tasks WHERE project_id = $1", [projectId]);
  return res.rows
    .map(mapTaskRow)
    .sort((a, b) => a.id.localeCompare(b.id, undefined, { numeric: true }));
}

export async function readTask(slug: string, taskId: string): Promise<TaskMemo | null> {
  const projectId = await getProjectIdBySlug(slug);
  if (!projectId) return null;
  const res = await dbQuery(
    "SELECT * FROM tasks WHERE project_id = $1 AND UPPER(id) = UPPER($2) LIMIT 1",
    [projectId, taskId.trim()]
  );
  return res.rows[0] ? mapTaskRow(res.rows[0]) : null;
}

export async function nextTaskId(slug: string): Promise<string> {
  const tasks = await listTasks(slug);
  let max = 0;
  for (const t of tasks) {
    const m = t.id.match(/(\d+)$/);
    if (m) {
      const n = Number(m[1]);
      if (n > max) max = n;
    }
  }
  return `T-${String(max + 1).padStart(3, "0")}`;
}

export async function writeTaskMemo(slug: string, memo: TaskMemo): Promise<TaskMemo> {
  const projectId = await requireProjectId(slug);
  const res = await dbQuery(
    `INSERT INTO tasks
      (id, project_id, handwritten_summary, assignee, status, domain_id, wave,
       prd_refs, depends_on, blocks, owned_paths, shared_touchpoints, out_of_scope, contract_refs, body_md, updated_at)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,NOW())
     ON CONFLICT (project_id, id) DO UPDATE SET
       handwritten_summary = EXCLUDED.handwritten_summary,
       assignee = EXCLUDED.assignee,
       status = EXCLUDED.status,
       domain_id = EXCLUDED.domain_id,
       wave = EXCLUDED.wave,
       prd_refs = EXCLUDED.prd_refs,
       depends_on = EXCLUDED.depends_on,
       blocks = EXCLUDED.blocks,
       owned_paths = EXCLUDED.owned_paths,
       shared_touchpoints = EXCLUDED.shared_touchpoints,
       out_of_scope = EXCLUDED.out_of_scope,
       contract_refs = EXCLUDED.contract_refs,
       body_md = EXCLUDED.body_md,
       updated_at = NOW()
     RETURNING *`,
    [
      memo.id,
      projectId,
      memo.handwritten_summary,
      memo.assignee || "待认领",
      memo.status || "backlog",
      memo.domain_id || "general",
      Number(memo.wave || 1),
      memo.prd_refs || [],
      memo.depends_on || [],
      memo.blocks || [],
      memo.owned_paths || [],
      memo.shared_touchpoints || [],
      memo.out_of_scope || [],
      memo.contract_refs || [],
      memo.body || "",
    ]
  );
  await touchProjectUpdated(slug);
  return mapTaskRow(res.rows[0]);
}

const VALID_TASK_STATUSES = new Set<TaskStatus>([
  "backlog",
  "ready",
  "in_progress",
  "review_or_blocked",
  "done",
]);

export async function patchTaskMemo(
  slug: string,
  taskId: string,
  patch: Partial<Pick<TaskMemo, "status" | "assignee" | "wave" | "handwritten_summary">>
): Promise<TaskMemo | null> {
  const existing = await readTask(slug, taskId);
  if (!existing) return null;
  if (patch.status !== undefined && !VALID_TASK_STATUSES.has(patch.status)) {
    throw new Error(`Invalid task status: ${patch.status}`);
  }
  const updated: TaskMemo = {
    ...existing,
    status: patch.status ?? existing.status,
    assignee:
      typeof patch.assignee === "string" && patch.assignee.trim()
        ? patch.assignee.trim()
        : existing.assignee,
    wave:
      typeof patch.wave === "number" && Number.isFinite(patch.wave) && patch.wave >= 1
        ? Math.round(patch.wave)
        : existing.wave,
    handwritten_summary:
      typeof patch.handwritten_summary === "string" && patch.handwritten_summary.trim()
        ? patch.handwritten_summary.trim()
        : existing.handwritten_summary,
    updated_at: new Date().toISOString(),
  };
  return writeTaskMemo(slug, updated);
}

export async function deleteTaskMemo(slug: string, taskId: string): Promise<boolean> {
  const projectId = await getProjectIdBySlug(slug);
  if (!projectId) return false;
  const res = await dbQuery(
    "DELETE FROM tasks WHERE project_id = $1 AND UPPER(id) = UPPER($2)",
    [projectId, taskId.trim()]
  );
  if ((res.rowCount || 0) > 0) {
    await touchProjectUpdated(slug);
    return true;
  }
  return false;
}

// --- Scope Conflict Detection ---

function normalizePathPattern(p: string): string {
  return p
    .trim()
    .replace(/^\.\//, "")
    .replace(/\/\*\*$/, "")
    .replace(/\/\*$/, "")
    .replace(/\/+$/, "");
}

function pathsOverlap(rawA: string, rawB: string): boolean {
  const a = normalizePathPattern(rawA);
  const b = normalizePathPattern(rawB);
  if (!a || !b) return false;
  if (a === b) return true;
  if (a.startsWith(b + "/") || b.startsWith(a + "/")) return true;
  return false;
}

export function detectScopeConflicts(tasks: TaskMemo[]): ScopeConflict[] {
  const active = tasks.filter(
    (t) => t.status === "in_progress" || t.status === "ready" || t.status === "review_or_blocked"
  );
  const conflicts: ScopeConflict[] = [];

  for (let i = 0; i < active.length; i++) {
    for (let j = i + 1; j < active.length; j++) {
      const a = active[i];
      const b = active[j];
      if (
        a.assignee === b.assignee &&
        a.assignee !== "待认领" &&
        !(a.status === "in_progress" && b.status === "in_progress")
      ) {
        continue;
      }

      const ownedHits = new Set<string>();
      for (const pa of a.owned_paths) {
        for (const pb of b.owned_paths) {
          if (pathsOverlap(pa, pb)) {
            ownedHits.add(pa === pb ? pa : `${pa} ∩ ${pb}`);
          }
        }
      }

      const sharedHits = new Set<string>();
      const aAll = [...a.owned_paths, ...a.shared_touchpoints];
      const bAll = [...b.owned_paths, ...b.shared_touchpoints];
      for (const pa of aAll) {
        for (const pb of bAll) {
          if (pathsOverlap(pa, pb)) {
            const label = pa === pb ? pa : `${pa} ∩ ${pb}`;
            if (!ownedHits.has(label)) sharedHits.add(label);
          }
        }
      }

      if (ownedHits.size > 0) {
        conflicts.push({
          id: `conflict-${a.id}-${b.id}`,
          severity: "high",
          taskA: a.id,
          assigneeA: a.assignee,
          taskB: b.id,
          assigneeB: b.assignee,
          overlappingPaths: Array.from(ownedHits),
          reason: `${a.id}（${a.assignee}）与 ${b.id}（${b.assignee}）的独占修改路径重叠，建议串行或重新划分边界。`,
        });
      } else if (sharedHits.size > 0 && (a.status === "in_progress" || b.status === "in_progress")) {
        conflicts.push({
          id: `conflict-${a.id}-${b.id}`,
          severity: "medium",
          taskA: a.id,
          assigneeA: a.assignee,
          taskB: b.id,
          assigneeB: b.assignee,
          overlappingPaths: Array.from(sharedHits),
          reason: `${a.id}（${a.assignee}）与 ${b.id}（${b.assignee}）触及同一共享热点文件，改动前请经由 Moot 同步契约。`,
        });
      }
    }
  }
  return conflicts;
}

// --- Mailbox ---

function mapMailboxRow(row: any): MailboxLetter {
  return {
    id: row.id,
    recipient: row.recipient,
    kind: row.kind as MailboxLetterKind,
    title: row.title,
    summary: row.summary,
    body: row.body_md || "",
    relatedTaskIds: Array.isArray(row.related_task_ids) ? row.related_task_ids : [],
    relatedDomainIds: Array.isArray(row.related_domain_ids) ? row.related_domain_ids : [],
    from: row.sender || "Moot",
    createdAt: row.created_at ? new Date(row.created_at).toISOString() : new Date().toISOString(),
    readBy: Array.isArray(row.read_by) ? row.read_by : [],
  };
}

export async function appendMailboxLetter(
  slug: string,
  input: {
    recipient: string;
    kind: MailboxLetterKind;
    title: string;
    summary: string;
    body: string;
    relatedTaskIds?: string[];
    relatedDomainIds?: string[];
    from?: string;
  }
): Promise<MailboxLetter> {
  const projectId = await requireProjectId(slug);
  const id = `mail-${Date.now().toString(36)}-${crypto.randomBytes(3).toString("hex")}`;
  const res = await dbQuery(
    `INSERT INTO mailbox_messages
      (id, project_id, recipient, kind, title, summary, body_md, related_task_ids, related_domain_ids, sender, read_by)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,ARRAY[]::text[])
     RETURNING *`,
    [
      id,
      projectId,
      input.recipient.trim() || "broadcast",
      input.kind,
      input.title.trim(),
      input.summary.trim(),
      input.body.trim(),
      input.relatedTaskIds || [],
      input.relatedDomainIds || [],
      input.from || "Moot",
    ]
  );
  await touchProjectUpdated(slug);
  return mapMailboxRow(res.rows[0]);
}

export async function listMailboxLetters(slug: string): Promise<MailboxLetter[]> {
  const projectId = await getProjectIdBySlug(slug);
  if (!projectId) return [];
  const res = await dbQuery(
    "SELECT * FROM mailbox_messages WHERE project_id = $1 ORDER BY created_at DESC",
    [projectId]
  );
  return res.rows.map(mapMailboxRow);
}

export async function markMailboxLetterRead(
  slug: string,
  letterId: string,
  readerKey: string
): Promise<boolean> {
  const projectId = await getProjectIdBySlug(slug);
  if (!projectId) return false;
  const res = await dbQuery(
    `UPDATE mailbox_messages
     SET read_by = CASE
       WHEN NOT ($3 = ANY(read_by)) THEN array_append(read_by, $3)
       ELSE read_by
     END
     WHERE project_id = $1 AND id = $2`,
    [projectId, letterId, readerKey]
  );
  return (res.rowCount || 0) > 0;
}

// --- Soul, Memory, Audit, Chat Turns ---

export async function readSoul(slug: string): Promise<string> {
  const projectId = await getProjectIdBySlug(slug);
  if (!projectId) return DEFAULT_SOUL_MD;
  const res = await dbQuery<{ soul_md: string }>(
    "SELECT soul_md FROM moot_memory WHERE project_id = $1",
    [projectId]
  );
  return res.rows[0]?.soul_md || DEFAULT_SOUL_MD;
}

export async function readMemoryHot(slug: string, maxLines = 200): Promise<string> {
  const projectId = await getProjectIdBySlug(slug);
  if (!projectId) return "";
  const res = await dbQuery<{ memory_md: string }>(
    "SELECT memory_md FROM moot_memory WHERE project_id = $1",
    [projectId]
  );
  const raw = res.rows[0]?.memory_md || "";
  return raw.split("\n").slice(0, maxLines).join("\n");
}

export async function appendMemoryNote(slug: string, heading: string, note: string): Promise<void> {
  const projectId = await requireProjectId(slug);
  const current = await readMemoryHot(slug, 2000);
  const stamp = new Date().toISOString().slice(0, 10);
  const next = `${current.trimEnd()}\n\n### ${stamp} · ${heading.trim()}\n${note.trim()}\n`;
  await dbQuery(
    `INSERT INTO moot_memory (project_id, soul_md, memory_md, updated_at)
     VALUES ($1, $2, $3, NOW())
     ON CONFLICT (project_id) DO UPDATE SET memory_md = EXCLUDED.memory_md, updated_at = NOW()`,
    [projectId, DEFAULT_SOUL_MD, next]
  );
}

export async function listAuditEvents(slug: string, limit = 40): Promise<AuditEvent[]> {
  const projectId = await getProjectIdBySlug(slug);
  if (!projectId) return [];
  const res = await dbQuery(
    "SELECT * FROM moot_audit_logs WHERE project_id = $1 ORDER BY created_at DESC LIMIT $2",
    [projectId, limit]
  );
  return res.rows.map((r) => ({
    id: r.id,
    timestamp: new Date(r.created_at).toISOString(),
    actor: r.actor,
    tool: r.tool,
    summary: r.summary,
    boardsAffected: (r.boards_affected || []) as BoardId[],
    changedFiles: r.changed_files || [],
    beforeSnapshots: r.before_snapshots || undefined,
  }));
}

export async function recordAuditEvent(
  slug: string,
  event: Omit<AuditEvent, "id" | "timestamp">
): Promise<AuditEvent> {
  const projectId = await requireProjectId(slug);
  const id = `evt-${Date.now().toString(36)}-${crypto.randomBytes(2).toString("hex")}`;
  const res = await dbQuery(
    `INSERT INTO moot_audit_logs
      (id, project_id, actor, tool, summary, boards_affected, changed_files, before_snapshots)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8::jsonb)
     RETURNING *`,
    [
      id,
      projectId,
      event.actor,
      event.tool,
      event.summary,
      event.boardsAffected || [],
      event.changedFiles || [],
      event.beforeSnapshots ? JSON.stringify(event.beforeSnapshots) : null,
    ]
  );
  return {
    id: res.rows[0].id,
    timestamp: new Date(res.rows[0].created_at).toISOString(),
    actor: res.rows[0].actor,
    tool: res.rows[0].tool,
    summary: res.rows[0].summary,
    boardsAffected: res.rows[0].boards_affected || [],
    changedFiles: res.rows[0].changed_files || [],
    beforeSnapshots: res.rows[0].before_snapshots || undefined,
  };
}

export async function undoLastMutation(
  slug: string
): Promise<{ undone: AuditEvent | null; restoredFiles: string[] }> {
  const projectId = await getProjectIdBySlug(slug);
  if (!projectId) return { undone: null, restoredFiles: [] };
  const events = await listAuditEvents(slug, 20);
  for (const evt of events) {
    if (evt.beforeSnapshots && Object.keys(evt.beforeSnapshots).length > 0) {
      const restored: string[] = [];
      for (const [key, prevVal] of Object.entries(evt.beforeSnapshots)) {
        if (key === "topology" && prevVal) {
          await writeTopology(slug, JSON.parse(prevVal));
          restored.push("canvas_topology");
        } else if (key === "architecture" && prevVal) {
          await writeArchitecture(slug, JSON.parse(prevVal));
          restored.push("project_architecture");
        } else if (key === "contracts" && prevVal !== null) {
          await writeContracts(slug, prevVal);
          restored.push("contracts");
        } else if (key === "prd" && prevVal !== null) {
          await writePrd(slug, prevVal);
          restored.push("prd");
        } else if (key.startsWith("task:")) {
          const taskId = key.slice(5);
          if (prevVal === null) {
            await deleteTaskMemo(slug, taskId);
          } else {
            await writeTaskMemo(slug, JSON.parse(prevVal));
          }
          restored.push(`task:${taskId}`);
        }
      }
      await dbQuery("DELETE FROM moot_audit_logs WHERE id = $1", [evt.id]);
      return { undone: evt, restoredFiles: restored };
    }
  }
  return { undone: null, restoredFiles: [] };
}

export async function readChatHistory(slug: string, sessionId = "main"): Promise<ChatTurnRecord[]> {
  const projectId = await getProjectIdBySlug(slug);
  if (!projectId) return [];
  const res = await dbQuery(
    "SELECT * FROM chat_turns WHERE project_id = $1 AND session_id = $2 ORDER BY created_at ASC LIMIT 200",
    [projectId, sessionId]
  );
  return res.rows.map((r) => ({
    id: r.id,
    role: r.role,
    senderName: r.sender_name || undefined,
    senderId: r.sender_id || undefined,
    activeBoard: r.active_board || undefined,
    focusedEntityId: r.focused_entity_id || undefined,
    text: r.text,
    toolTraces: Array.isArray(r.tool_traces) ? r.tool_traces : undefined,
    timestamp: new Date(r.created_at).toISOString(),
  }));
}

export async function appendChatTurn(
  slug: string,
  turn: ChatTurnRecord,
  sessionId = "main"
): Promise<void> {
  const projectId = await requireProjectId(slug);
  await dbQuery(
    `INSERT INTO chat_turns
      (id, project_id, session_id, role, sender_name, sender_id, active_board, focused_entity_id, text, tool_traces)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10::jsonb)
     ON CONFLICT (id) DO NOTHING`,
    [
      turn.id,
      projectId,
      sessionId,
      turn.role,
      turn.senderName || null,
      turn.senderId || null,
      turn.activeBoard || null,
      turn.focusedEntityId || null,
      turn.text,
      turn.toolTraces ? JSON.stringify(turn.toolTraces) : null,
    ]
  );
}

export async function clearChatSession(slug: string, sessionId = "main"): Promise<void> {
  const projectId = await getProjectIdBySlug(slug);
  if (!projectId) return;
  await dbQuery("DELETE FROM chat_turns WHERE project_id = $1 AND session_id = $2", [
    projectId,
    sessionId,
  ]);
}

// --- Dynamic Spatial Canvas Topology (PostgreSQL `canvas_nodes` & `canvas_edges`) ---

export async function readTopology(slug: string): Promise<CanvasTopologyDoc> {
  const projectId = await getProjectIdBySlug(slug);
  if (!projectId) return buildDefaultTopology();

  const [projRes, nodesRes, edgesRes, childNodesRes, childEdgesRes] = await Promise.all([
    dbQuery("SELECT topology_version, topology_summary, updated_at FROM projects WHERE id = $1", [
      projectId,
    ]),
    dbQuery(
      "SELECT * FROM canvas_nodes WHERE project_id = $1 AND parent_node_id IS NULL ORDER BY created_at ASC, id ASC",
      [projectId]
    ),
    dbQuery(
      "SELECT * FROM canvas_edges WHERE project_id = $1 AND parent_node_id IS NULL ORDER BY id ASC",
      [projectId]
    ),
    dbQuery(
      "SELECT * FROM canvas_nodes WHERE project_id = $1 AND parent_node_id IS NOT NULL ORDER BY parent_node_id ASC, created_at ASC, id ASC",
      [projectId]
    ),
    dbQuery(
      "SELECT * FROM canvas_edges WHERE project_id = $1 AND parent_node_id IS NOT NULL ORDER BY parent_node_id ASC, id ASC",
      [projectId]
    ),
  ]);

  if (nodesRes.rows.length === 0) {
    const seeded = buildDefaultTopology();
    await writeTopology(slug, seeded);
    return seeded;
  }

  const mapNode = (r: any): SpatialFlowNode => ({
    id: r.id,
    type: r.blueprint_id,
    parentNodeId: r.parent_node_id || null,
    title: r.title,
    subtitle: r.subtitle || undefined,
    accent: r.accent || undefined,
    position: { x: Number(r.pos_x || 0), y: Number(r.pos_y || 0) },
    size: r.width && r.height ? { w: Number(r.width), h: Number(r.height) } : undefined,
    status: (r.status || "materialized") as SpatialFlowNode["status"],
    uploadId: r.upload_id || null,
    documentId: r.document_id || null,
    config: r.config && typeof r.config === "object" ? r.config : {},
  });

  const mapEdge = (r: any): SpatialFlowEdge => ({
    id: r.id,
    parentNodeId: r.parent_node_id || null,
    from: r.from_node_id,
    to: r.to_node_id,
    label: r.label || "",
    kind: (r.kind || "flow") as SpatialFlowEdge["kind"],
    color: r.color || undefined,
    dashed: Boolean(r.dashed),
  });

  return {
    version: Number(projRes.rows[0]?.topology_version || 1),
    summary: projRes.rows[0]?.topology_summary || "",
    nodes: nodesRes.rows.map(mapNode),
    edges: edgesRes.rows.map(mapEdge),
    childNodes: childNodesRes.rows.map(mapNode),
    childEdges: childEdgesRes.rows.map(mapEdge),
    updatedAt: projRes.rows[0]?.updated_at
      ? new Date(projRes.rows[0].updated_at).toISOString()
      : new Date().toISOString(),
  };
}

export function pickNonOverlappingDropPosition(
  existingNodes: SpatialFlowNode[],
  desiredSize: { w: number; h: number },
  requestedX?: number,
  requestedY?: number,
  excludeNodeId?: string
): { x: number; y: number } {
  const peers = excludeNodeId
    ? existingNodes.filter((n) => n.id !== excludeNodeId)
    : existingNodes;
  const margin = 26;
  const overlaps = (x: number, y: number) =>
    peers.some((n) => {
      const nw = n.size?.w || 300;
      const nh = n.size?.h || 248;
      return (
        x < n.position.x + nw + margin &&
        x + desiredSize.w + margin > n.position.x &&
        y < n.position.y + nh + margin &&
        y + desiredSize.h + margin > n.position.y
      );
    });

  if (
    typeof requestedX === "number" &&
    Number.isFinite(requestedX) &&
    typeof requestedY === "number" &&
    Number.isFinite(requestedY)
  ) {
    const rx = Math.round(requestedX);
    const ry = Math.round(requestedY);
    if (!overlaps(rx, ry)) return { x: rx, y: ry };
    // Spiral search cleanly around user's exact drop point
    const radii = [70, 140, 220, 310, 410, 520];
    const dirs = [
      [0, 1],
      [1, 0],
      [-1, 0],
      [0, -1],
      [1, 1],
      [-1, 1],
      [1, -1],
      [-1, -1],
    ];
    for (const r of radii) {
      for (const [dx, dy] of dirs) {
        const cx = Math.round(rx + dx * r);
        const cy = Math.round(ry + dy * r);
        if (!overlaps(cx, cy)) return { x: cx, y: cy };
      }
    }
  }

  // Default fallback slots: neat row beneath PRD / Mailbox, then right flank
  const preferredSlots: Array<[number, number]> = [
    [0, 444],
    [332, 592],
    [664, 592],
    [996, 530],
    [1268, 456],
    [0, -148],
    [392, -252],
  ];
  for (const [sx, sy] of preferredSlots) {
    if (!overlaps(sx, sy)) return { x: sx, y: sy };
  }
  const maxX = peers.reduce((m, n) => Math.max(m, n.position.x + (n.size?.w || 300)), 0);
  return { x: Math.round(maxX + 84), y: 128 };
}

export async function getDagNodeById(
  slug: string,
  nodeId: string
): Promise<SpatialFlowNode | null> {
  const projectId = await getProjectIdBySlug(slug);
  if (!projectId) return null;
  const res = await dbQuery(
    "SELECT * FROM canvas_nodes WHERE project_id = $1 AND id = $2 LIMIT 1",
    [projectId, nodeId]
  );
  const r = res.rows[0];
  if (!r) return null;
  return {
    id: r.id,
    type: r.blueprint_id,
    parentNodeId: r.parent_node_id || null,
    title: r.title,
    subtitle: r.subtitle || undefined,
    accent: r.accent || undefined,
    position: { x: Number(r.pos_x || 0), y: Number(r.pos_y || 0) },
    size: r.width && r.height ? { w: Number(r.width), h: Number(r.height) } : undefined,
    status: (r.status || "materialized") as SpatialFlowNode["status"],
    uploadId: r.upload_id || null,
    documentId: r.document_id || null,
    config: r.config && typeof r.config === "object" ? r.config : {},
  };
}

export async function upsertDagNode(
  slug: string,
  node: SpatialFlowNode
): Promise<SpatialFlowNode> {
  const projectId = await requireProjectId(slug);
  await dbQuery(
    `INSERT INTO canvas_nodes
      (id, project_id, blueprint_id, parent_node_id, title, subtitle, accent, pos_x, pos_y, width, height, status, upload_id, document_id, config, updated_at)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15::jsonb,NOW())
     ON CONFLICT (project_id, id) DO UPDATE SET
       blueprint_id = EXCLUDED.blueprint_id,
       parent_node_id = EXCLUDED.parent_node_id,
       title = EXCLUDED.title,
       subtitle = EXCLUDED.subtitle,
       accent = EXCLUDED.accent,
       pos_x = EXCLUDED.pos_x,
       pos_y = EXCLUDED.pos_y,
       width = EXCLUDED.width,
       height = EXCLUDED.height,
       status = EXCLUDED.status,
       upload_id = COALESCE(EXCLUDED.upload_id, canvas_nodes.upload_id),
       document_id = COALESCE(EXCLUDED.document_id, canvas_nodes.document_id),
       config = EXCLUDED.config,
       updated_at = NOW()`,
    [
      node.id,
      projectId,
      node.type,
      node.parentNodeId || null,
      node.title,
      node.subtitle || null,
      node.accent || null,
      node.position?.x ?? 0,
      node.position?.y ?? 0,
      node.size?.w ?? null,
      node.size?.h ?? null,
      node.status || "materialized",
      node.uploadId ?? null,
      node.documentId ?? null,
      JSON.stringify(node.config || {}),
    ]
  );
  await touchProjectUpdated(slug);
  return node;
}

export async function patchDagNode(
  slug: string,
  nodeId: string,
  patch: Partial<Omit<SpatialFlowNode, "id">>
): Promise<SpatialFlowNode | null> {
  const existing = await getDagNodeById(slug, nodeId);
  if (!existing) return null;
  const nextConfig = patch.config
    ? existing.type === "bitbucket"
      ? normalizeBitbucketConfigForStorage(existing.config || {}, patch.config)
      : { ...(existing.config || {}), ...patch.config }
    : existing.config;
  const merged: SpatialFlowNode = {
    ...existing,
    ...patch,
    id: existing.id,
    position: patch.position ? { ...existing.position, ...patch.position } : existing.position,
    size: patch.size ? { ...existing.size, ...patch.size } : existing.size,
    config: nextConfig,
  };
  return upsertDagNode(slug, merged);
}

export async function upsertDagEdge(
  slug: string,
  edge: SpatialFlowEdge
): Promise<SpatialFlowEdge> {
  const projectId = await requireProjectId(slug);
  await dbQuery(
    `INSERT INTO canvas_edges
      (id, project_id, parent_node_id, from_node_id, to_node_id, label, kind, color, dashed)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9)
     ON CONFLICT (project_id, id) DO UPDATE SET
       parent_node_id = EXCLUDED.parent_node_id,
       from_node_id = EXCLUDED.from_node_id,
       to_node_id = EXCLUDED.to_node_id,
       label = EXCLUDED.label,
       kind = EXCLUDED.kind,
       color = EXCLUDED.color,
       dashed = EXCLUDED.dashed`,
    [
      edge.id,
      projectId,
      edge.parentNodeId || null,
      edge.from,
      edge.to,
      edge.label || "",
      edge.kind || "flow",
      edge.color || null,
      Boolean(edge.dashed),
    ]
  );
  await touchProjectUpdated(slug);
  return edge;
}

export async function deleteDagNodeAndSubtree(slug: string, nodeId: string): Promise<void> {
  const projectId = await getProjectIdBySlug(slug);
  if (!projectId) return;
  await withTransaction(async (client) => {
    await client.query(
      `WITH RECURSIVE subtree AS (
         SELECT id FROM canvas_nodes WHERE project_id = $1 AND id = $2
         UNION ALL
         SELECT c.id FROM canvas_nodes c JOIN subtree s ON c.parent_node_id = s.id WHERE c.project_id = $1
       )
       DELETE FROM canvas_edges WHERE project_id = $1 AND (
         from_node_id IN (SELECT id FROM subtree) OR to_node_id IN (SELECT id FROM subtree) OR parent_node_id IN (SELECT id FROM subtree)
       )`,
      [projectId, nodeId]
    );
    await client.query(
      `WITH RECURSIVE subtree AS (
         SELECT id FROM canvas_nodes WHERE project_id = $1 AND id = $2
         UNION ALL
         SELECT c.id FROM canvas_nodes c JOIN subtree s ON c.parent_node_id = s.id WHERE c.project_id = $1
       )
       DELETE FROM canvas_nodes WHERE project_id = $1 AND id IN (SELECT id FROM subtree)`,
      [projectId, nodeId]
    );
  });
  await touchProjectUpdated(slug);
}

export async function deleteEdgesTouchingNode(
  slug: string,
  nodeId: string,
  parentNodeId?: string | null
): Promise<void> {
  const projectId = await getProjectIdBySlug(slug);
  if (!projectId) return;
  if (parentNodeId === undefined) {
    await dbQuery(
      "DELETE FROM canvas_edges WHERE project_id = $1 AND (from_node_id = $2 OR to_node_id = $2)",
      [projectId, nodeId]
    );
  } else if (parentNodeId === null) {
    await dbQuery(
      "DELETE FROM canvas_edges WHERE project_id = $1 AND parent_node_id IS NULL AND (from_node_id = $2 OR to_node_id = $2)",
      [projectId, nodeId]
    );
  } else {
    await dbQuery(
      "DELETE FROM canvas_edges WHERE project_id = $1 AND parent_node_id = $2 AND (from_node_id = $3 OR to_node_id = $3)",
      [projectId, parentNodeId, nodeId]
    );
  }
  await touchProjectUpdated(slug);
}

export interface AutoLayoutCanvasResult {
  parentNodeId: string | null;
  mode: "l0-root" | "dag" | "l2-domain";
  scope: "root" | "architecture" | "domain" | "subcanvas";
  updatedCount: number;
  bounds: { minX: number; minY: number; maxX: number; maxY: number; width: number; height: number };
  nodes: Array<{ id: string; x: number; y: number; w: number; h: number }>;
}

const ARCH_LAYER_RANK: Record<string, number> = {
  experience: 0,
  orchestration: 1,
  domain: 1,
  foundation: 2,
};

/**
 * Deterministic spatial DAG auto-layout persisted atomically to PostgreSQL.
 * Supports L0 root spine (`parentNodeId = null`), L1 architecture domains (`node-architecture`),
 * L2 single domain subcanvas (`domain-*`), and any nested DAG subcanvas.
 */
export async function autoLayoutProjectCanvas(
  slug: string,
  options: { parentNodeId?: string | null; force?: boolean } = {}
): Promise<AutoLayoutCanvasResult> {
  const projectId = await requireProjectId(slug);
  const parentNodeId = options.parentNodeId?.trim() || null;
  const topology = await readTopology(slug);

  // 1. L0 Root Panoramic Canvas (4+1 Swan Song Spine Layout)
  if (!parentNodeId) {
    const { nodes: laidOut, layout } = applySpatialLayoutToFlowNodes(
      topology.nodes,
      topology.edges,
      { mode: "l0-root" }
    );
    await withTransaction(async (client) => {
      for (const n of laidOut) {
        await client.query(
          `UPDATE canvas_nodes
             SET pos_x = $3, pos_y = $4, width = $5, height = $6, updated_at = NOW()
           WHERE project_id = $1 AND id = $2`,
          [projectId, n.id, n.position.x, n.position.y, n.size?.w ?? null, n.size?.h ?? null]
        );
      }
      await client.query(
        "UPDATE projects SET topology_version = topology_version + 1, updated_at = NOW() WHERE id = $1",
        [projectId]
      );
    });
    return {
      parentNodeId: null,
      mode: "l0-root",
      scope: "root",
      updatedCount: laidOut.length,
      bounds: layout.bounds,
      nodes: laidOut.map((n) => ({
        id: n.id,
        x: n.position.x,
        y: n.position.y,
        w: n.size?.w ?? L0_SPINE_CARD_W,
        h: n.size?.h ?? L0_SPINE_CARD_H,
      })),
    };
  }

  // 2. L1 Architecture Domains Canvas (`node-architecture`)
  if (parentNodeId === "node-architecture") {
    const arch = await readArchitecture(slug);
    const childDocs = (topology.childNodes || []).filter((n) => n.parentNodeId === parentNodeId);
    const childEdges = (topology.childEdges || []).filter((e) => e.parentNodeId === parentNodeId);

    const layoutInputs = [
      ...arch.domains.map((d) => ({
        id: d.id,
        type: "arch_domain",
        position: d.position,
        size: { w: 282, h: 176 },
        rankHint: d.layer ? ARCH_LAYER_RANK[d.layer] : undefined,
      })),
      ...childDocs.map((doc) => ({
        id: doc.id,
        type: doc.type,
        position: doc.position,
        size: doc.size || { w: L0_DOC_CARD_W, h: L0_DOC_CARD_H },
      })),
    ];
    const layoutEdges = [
      ...arch.edges.map((e) => ({
        id: e.id,
        from: e.from,
        to: e.to,
        label: e.label,
        kind: e.kind,
      })),
      ...childEdges.map((e) => ({
        id: e.id,
        from: e.from,
        to: e.to,
        label: e.label,
        kind: e.kind,
        dashed: e.dashed,
      })),
    ];

    const layout = computeSpatialLayout({
      mode: "dag",
      nodes: layoutInputs,
      edges: layoutEdges,
      gapX: 112,
      gapY: 50,
      defaultWidth: 282,
      defaultHeight: 176,
    });

    if (arch.domains.length > 0) {
      arch.domains = arch.domains.map((d) => {
        const pos = layout.positions.get(d.id);
        return pos ? { ...d, position: { x: pos.x, y: pos.y } } : d;
      });
      await writeArchitecture(slug, arch);
    }

    if (childDocs.length > 0) {
      await withTransaction(async (client) => {
        for (const doc of childDocs) {
          const pos = layout.positions.get(doc.id);
          if (!pos) continue;
          await client.query(
            `UPDATE canvas_nodes
               SET pos_x = $3, pos_y = $4, width = $5, height = $6, updated_at = NOW()
             WHERE project_id = $1 AND id = $2`,
            [projectId, doc.id, pos.x, pos.y, pos.w, pos.h]
          );
        }
      });
    }

    return {
      parentNodeId,
      mode: "dag",
      scope: "architecture",
      updatedCount: layout.nodes.length,
      bounds: layout.bounds,
      nodes: layout.nodes.map((n) => ({ id: n.id, x: n.x, y: n.y, w: n.w, h: n.h })),
    };
  }

  // 3. L2 Single Architecture Domain Subcanvas (`domain-*`)
  const arch = await readArchitecture(slug);
  const targetDomain = arch.domains.find((d) => d.id === parentNodeId);
  if (targetDomain) {
    const components = targetDomain.components || [];
    const internalEdges = targetDomain.internal_edges || [];
    const childNodes = (topology.childNodes || []).filter((n) => n.parentNodeId === parentNodeId);
    const childEdges = (topology.childEdges || []).filter((e) => e.parentNodeId === parentNodeId);

    const layoutInputs = [
      ...components.map((c) => ({
        id: c.id,
        type: "arch_component",
        position: c.position,
        size: { w: 290, h: 184 },
      })),
      ...childNodes.map((n) => ({
        id: n.id,
        type: n.type,
        position: n.position,
        size: n.size || { w: L0_DOC_CARD_W, h: L0_DOC_CARD_H },
      })),
    ];
    const layoutEdges = [
      ...internalEdges.map((e) => ({
        id: e.id,
        from: e.from,
        to: e.to,
        label: e.label,
        kind: e.kind,
      })),
      ...childEdges.map((e) => ({
        id: e.id,
        from: e.from,
        to: e.to,
        label: e.label,
        kind: e.kind,
        dashed: e.dashed,
      })),
    ];

    const layout = computeSpatialLayout({
      mode: "l2-domain",
      nodes: layoutInputs,
      edges: layoutEdges,
      gapX: 156,
      gapY: 50,
      defaultWidth: 290,
      defaultHeight: 184,
    });

    if (components.length > 0) {
      targetDomain.components = components.map((c) => {
        const pos = layout.positions.get(c.id);
        return pos ? { ...c, position: { x: pos.x, y: pos.y } } : c;
      });
      await writeArchitecture(slug, arch);
    }

    if (childNodes.length > 0) {
      await withTransaction(async (client) => {
        for (const child of childNodes) {
          const pos = layout.positions.get(child.id);
          if (!pos) continue;
          await client.query(
            `UPDATE canvas_nodes
               SET pos_x = $3, pos_y = $4, width = $5, height = $6, updated_at = NOW()
             WHERE project_id = $1 AND id = $2`,
            [projectId, child.id, pos.x, pos.y, pos.w, pos.h]
          );
        }
      });
    }

    return {
      parentNodeId,
      mode: "l2-domain",
      scope: "domain",
      updatedCount: layout.nodes.length,
      bounds: layout.bounds,
      nodes: layout.nodes.map((n) => ({ id: n.id, x: n.x, y: n.y, w: n.w, h: n.h })),
    };
  }

  // 4. Any Generic Nested DAG Subcanvas
  const childNodes = (topology.childNodes || []).filter((n) => n.parentNodeId === parentNodeId);
  const childEdges = (topology.childEdges || []).filter((e) => e.parentNodeId === parentNodeId);
  const { nodes: laidOut, layout } = applySpatialLayoutToFlowNodes(childNodes, childEdges, {
    mode: "dag",
    gapX: 96,
    gapY: 44,
  });

  if (laidOut.length > 0) {
    await withTransaction(async (client) => {
      for (const n of laidOut) {
        await client.query(
          `UPDATE canvas_nodes
             SET pos_x = $3, pos_y = $4, width = $5, height = $6, updated_at = NOW()
           WHERE project_id = $1 AND id = $2`,
          [projectId, n.id, n.position.x, n.position.y, n.size?.w ?? null, n.size?.h ?? null]
        );
      }
      await client.query("UPDATE projects SET updated_at = NOW() WHERE id = $1", [projectId]);
    });
  }

  return {
    parentNodeId,
    mode: "dag",
    scope: "subcanvas",
    updatedCount: laidOut.length,
    bounds: layout.bounds,
    nodes: laidOut.map((n) => ({
      id: n.id,
      x: n.position.x,
      y: n.position.y,
      w: n.size?.w ?? L0_SPINE_CARD_W,
      h: n.size?.h ?? L0_SPINE_CARD_H,
    })),
  };
}

export async function writeTopology(
  slug: string,
  doc: CanvasTopologyDoc
): Promise<CanvasTopologyDoc> {
  const projectId = await requireProjectId(slug);
  const nextVersion = (doc.version || 0) + 1;

  await withTransaction(async (client) => {
    await client.query(
      "UPDATE projects SET topology_version = $2, topology_summary = $3, updated_at = NOW() WHERE id = $1",
      [projectId, nextVersion, doc.summary || ""]
    );
    await client.query(
      "DELETE FROM canvas_nodes WHERE project_id = $1 AND parent_node_id IS NULL",
      [projectId]
    );
    await client.query(
      "DELETE FROM canvas_edges WHERE project_id = $1 AND parent_node_id IS NULL",
      [projectId]
    );

    for (const n of doc.nodes) {
      await client.query(
        `INSERT INTO canvas_nodes
          (id, project_id, blueprint_id, parent_node_id, title, subtitle, accent, pos_x, pos_y, width, height, status, upload_id, document_id, config, updated_at)
         VALUES ($1,$2,$3,NULL,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14::jsonb,NOW())`,
        [
          n.id,
          projectId,
          n.type,
          n.title,
          n.subtitle || null,
          n.accent || null,
          n.position?.x ?? 0,
          n.position?.y ?? 0,
          n.size?.w ?? null,
          n.size?.h ?? null,
          n.status || "materialized",
          n.uploadId ?? null,
          n.documentId ?? null,
          JSON.stringify(n.config || {}),
        ]
      );
    }

    for (const e of doc.edges) {
      await client.query(
        `INSERT INTO canvas_edges
          (id, project_id, parent_node_id, from_node_id, to_node_id, label, kind, color, dashed)
         VALUES ($1,$2,NULL,$3,$4,$5,$6,$7,$8)`,
        [
          e.id,
          projectId,
          e.from,
          e.to,
          e.label || "",
          e.kind || "flow",
          e.color || null,
          Boolean(e.dashed),
        ]
      );
    }
  });

  return {
    ...doc,
    version: nextVersion,
    updatedAt: new Date().toISOString(),
  };
}

export function redactTopologyForClient(topology: CanvasTopologyDoc): CanvasTopologyDoc {
  return {
    ...topology,
    nodes: (topology.nodes || []).map((n) => redactNodeForClient(n)),
    childNodes: (topology.childNodes || []).map((n) => redactNodeForClient(n)),
  };
}

// --- Connector Snapshots ---

export async function writeConnectorCache(
  slug: string,
  nodeId: string,
  data: Record<string, any>,
  connectorType = "bitbucket"
): Promise<void> {
  const projectId = await requireProjectId(slug);
  const status = data?.status === "error" ? "error" : "ok";
  const errorMessage = status === "error" ? String(data?.message || "").slice(0, 500) || null : null;
  await dbQuery(
    `INSERT INTO connector_snapshots (project_id, node_id, connector_type, payload, status, error_message, synced_at)
     VALUES ($1,$2,$3,$4::jsonb,$5,$6,NOW())
     ON CONFLICT (project_id, node_id) DO UPDATE SET
       connector_type = EXCLUDED.connector_type,
       payload = EXCLUDED.payload,
       status = EXCLUDED.status,
       error_message = EXCLUDED.error_message,
       synced_at = NOW()`,
    [projectId, nodeId, connectorType, JSON.stringify(data), status, errorMessage]
  );
}

export async function readAllConnectorCaches(
  slug: string
): Promise<Record<string, Record<string, any>>> {
  const projectId = await getProjectIdBySlug(slug);
  if (!projectId) return {};
  const res = await dbQuery(
    "SELECT node_id, payload FROM connector_snapshots WHERE project_id = $1",
    [projectId]
  );
  const out: Record<string, Record<string, any>> = {};
  for (const row of res.rows) {
    if (row.payload && typeof row.payload === "object") {
      out[row.node_id] = row.payload;
    }
  }
  return out;
}

export async function deleteConnectorCache(slug: string, nodeId: string): Promise<void> {
  const projectId = await getProjectIdBySlug(slug);
  if (!projectId) return;
  await dbQuery("DELETE FROM connector_snapshots WHERE project_id = $1 AND node_id = $2", [
    projectId,
    nodeId,
  ]);
}

// --- Persistent Background Jobs ---

export async function upsertPersistentJob(input: {
  id: string;
  slug: string;
  targetKey: string;
  scope: string;
  status: "running" | "done" | "error";
  summary: string;
  actor: string;
}): Promise<void> {
  const projectId = await getProjectIdBySlug(input.slug);
  if (!projectId) return;
  await dbQuery(
    `INSERT INTO moot_jobs (id, project_id, target_key, scope, status, summary, actor, finished_at)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8)
     ON CONFLICT (id) DO UPDATE SET
       status = EXCLUDED.status,
       summary = EXCLUDED.summary,
       finished_at = EXCLUDED.finished_at`,
    [
      input.id,
      projectId,
      input.targetKey,
      input.scope,
      input.status,
      input.summary,
      input.actor,
      input.status === "running" ? null : new Date().toISOString(),
    ]
  );
}

// --- Full Snapshot ---

export async function loadProjectSnapshot(
  slug: string,
  viewerKey?: string
): Promise<ProjectSnapshot | null> {
  const meta = await getProjectMeta(slug);
  if (!meta || !meta.id) return null;
  const projectId = meta.id;

  const [
    topology,
    nodeRegistry,
    visualSpace,
    connectorData,
    nodeRecords,
    documentSummaries,
    uploads,
    prd,
    architecture,
    contracts,
    tasks,
    mailbox,
    memoryPreview,
    recentEvents,
    activeLocks,
  ] = await Promise.all([
    readTopology(slug),
    listAllBlueprints(),
    getActiveVisualSpaceConfig(),
    readAllConnectorCaches(slug),
    listAllProjectNodeRecords(projectId),
    listProjectDocumentSummaries(projectId),
    listProjectUploads(projectId, 20),
    readPrd(slug, 60_000), // Lightweight initial PRD preview; full super-long PRDs stream via /documents/:nodeId/sections
    readArchitecture(slug),
    readContracts(slug),
    listTasks(slug),
    listMailboxLetters(slug),
    readMemoryHot(slug, 80),
    listAuditEvents(slug, 25),
    listActiveProjectLocks(slug),
  ]);

  const nodeData: Record<string, MoleculeNodeData> = {};
  for (const [nodeId, records] of Object.entries(nodeRecords)) {
    nodeData[nodeId] = deriveMoleculeNodeDataFromRecords(records);
  }

  const conflicts = detectScopeConflicts(tasks);
  const key = viewerKey?.trim().toLowerCase() || "";
  const unreadCount = key
    ? mailbox.filter((m) => {
        const targeted =
          namesMatchMember(m.recipient, viewerKey) ||
          m.recipient.toLowerCase() === "broadcast" ||
          meta.members.some(
            (mem) =>
              (mem.id.toLowerCase() === key || namesMatchMember(mem.name, viewerKey)) &&
              (namesMatchMember(m.recipient, mem.name) ||
                m.recipient.toLowerCase() === mem.id.toLowerCase())
          );
        const alreadyRead = m.readBy.some((r) => namesMatchMember(r, viewerKey));
        return targeted && !alreadyRead;
      }).length
    : 0;

  return {
    meta,
    topology: redactTopologyForClient(topology),
    nodeRegistry,
    visualSpace,
    connectorData,
    nodeData,
    nodeRecords,
    documentSummaries,
    uploads,
    prd,
    architecture,
    contracts,
    tasks,
    conflicts,
    mailbox,
    unreadCount,
    memoryPreview,
    recentEvents,
    activeLocks,
  };
}

// --- Self-Contained Task Download Builder ---

function extractAnchoredSections(markdown: string, anchors: string[]): string[] {
  if (!markdown || anchors.length === 0) return [];
  const lines = markdown.split("\n");
  const results: string[] = [];

  for (const anchor of anchors) {
    const clean = anchor.replace(/^#/, "").trim();
    if (!clean) continue;
    const startIdx = lines.findIndex(
      (line) =>
        line.includes(`{#${clean}}`) || line.toLowerCase().includes(clean.toLowerCase())
    );
    if (startIdx === -1) continue;
    const headingMatch = lines[startIdx].match(/^(#{1,6})\s/);
    const level = headingMatch ? headingMatch[1].length : 2;
    let endIdx = lines.length;
    for (let i = startIdx + 1; i < lines.length; i++) {
      const m = lines[i].match(/^(#{1,6})\s/);
      if (m && m[1].length <= level) {
        endIdx = i;
        break;
      }
    }
    results.push(lines.slice(startIdx, endIdx).join("\n").trim());
  }
  return results;
}

export async function buildDownloadableTaskSpec(
  slug: string,
  taskId: string
): Promise<{ fileName: string; content: string } | null> {
  const snapshot = await loadProjectSnapshot(slug);
  if (!snapshot) return null;
  const task = snapshot.tasks.find((t) => t.id.toUpperCase() === taskId.trim().toUpperCase());
  if (!task) return null;

  const domain = snapshot.architecture.domains.find((d) => d.id === task.domain_id);
  const taskMap = new Map(snapshot.tasks.map((t) => [t.id, t]));
  const upstream = task.depends_on.map((id) => {
    const t = taskMap.get(id);
    return t ? `- \`${t.id}\` [${t.status}] ${t.handwritten_summary}（负责人：${t.assignee}）` : `- \`${id}\``;
  });
  const downstream = task.blocks.map((id) => {
    const t = taskMap.get(id);
    return t ? `- \`${t.id}\` [${t.status}] ${t.handwritten_summary}（负责人：${t.assignee}）` : `- \`${id}\``;
  });

  const fullPrd = await readPrd(slug, 300_000);
  const prdSlices = extractAnchoredSections(fullPrd, task.prd_refs);
  const contractSlices = extractAnchoredSections(snapshot.contracts, task.contract_refs);

  const otherActive = snapshot.tasks.filter(
    (t) => t.id !== task.id && (t.status === "in_progress" || t.status === "review_or_blocked")
  );

  const archTable = snapshot.architecture.domains.length
    ? [
        "| 领域 ID | 领域名称 | 负责人 | 代码根目录 | 核心职责 |",
        "| :--- | :--- | :--- | :--- | :--- |",
        ...snapshot.architecture.domains.map(
          (d) =>
            `| \`${d.id}\` | ${d.name} | ${d.owner} | ${d.code_roots.map((r) => `\`${r}\``).join(", ") || "-"} | ${d.responsibility} |`
        ),
      ].join("\n")
    : "_尚未配置架构领域表_";

  const parallelGuard = otherActive.length
    ? otherActive
        .map(
          (t) =>
            `- **${t.id}**（${t.assignee} · \`${t.status}\`）：${t.handwritten_summary}\n  - 正在占用路径：${t.owned_paths.map((p) => `\`${p}\``).join(", ") || "未声明"}`
        )
        .join("\n")
    : "- 当前无其他并行进行中的冲突任务，可在声明边界内安心推进。";

  const myConflicts = snapshot.conflicts.filter((c) => c.taskA === task.id || c.taskB === task.id);

  const lines = [
    `# [${task.id}] ${task.handwritten_summary}`,
    "",
    `> **项目**：${snapshot.meta.name}（\`${snapshot.meta.slug}\`）  `,
    `> **预期执行人**：${task.assignee} ｜ **当前状态**：\`${task.status}\` ｜ **依赖波次**：Wave ${task.wave}  `,
    `> **所属领域**：${domain ? `${domain.name} (\`${domain.id}\`)` : task.domain_id}  `,
    `> **导出时间**：${new Date().toISOString()}（由 Moot 从 PostgreSQL 实时拼装，可直接交予本地 Coding Agent 或研发本人开工）`,
    "",
    "---",
    "",
    "## 一、全局定位（Where This Task Sits）",
    "",
    `- **系统一句话目标**：${snapshot.meta.tagline}`,
    snapshot.meta.techStack.length ? `- **技术栈**：${snapshot.meta.techStack.join(" / ")}` : "",
    snapshot.architecture.summary ? `- **整体架构概述**：${snapshot.architecture.summary}` : "",
    "",
    "### 全系统领域分布",
    archTable,
    "",
    "### 本任务上下游协作关系",
    `- **上游依赖（depends_on）**：`,
    ...(upstream.length ? upstream : ["  - 无前置阻塞，可直接开工"]),
    `- **下游承接（blocks）**：`,
    ...(downstream.length ? downstream : ["  - 当前无下游强阻塞任务"]),
    "",
    "---",
    "",
    "## 二、开发边界与防冲突铁律（Strict Boundaries）",
    "",
    `- **允许且独占修改（owned_paths）**：`,
    ...(task.owned_paths.length ? task.owned_paths.map((p) => `  - \`${p}\``) : ["  - 未限定（修改前请先与 Moot 确认路径边界）"]),
    `- **共享热点文件（shared_touchpoints · 改动前必须告知 Moot）**：`,
    ...(task.shared_touchpoints.length ? task.shared_touchpoints.map((p) => `  - \`${p}\``) : ["  - 无"]),
    `- **严禁触碰区域（out_of_scope · 本地 Agent 绝对禁止越界改动）**：`,
    ...(task.out_of_scope.length ? task.out_of_scope.map((p) => `  - \`${p}\``) : ["  - 请勿修改不属于本任务所属领域的代码"]),
    "",
    ...(myConflicts.length
      ? [
          "### ⚠️ 当前防冲突预警",
          ...myConflicts.map((c) => `- **[${c.severity.toUpperCase()}]** ${c.reason}（重叠路径：${c.overlappingPaths.join(", ")}）`),
          "",
        ]
      : []),
    "### 队友当前正在并行改动的路径（切勿踩踏）",
    parallelGuard,
    "",
    "---",
    "",
    "## 三、任务详述与验收标准",
    "",
    task.body || "_暂无补充描述_",
    "",
    ...(prdSlices.length
      ? ["---", "", "## 四、关联 PRD 原文切片", "", ...prdSlices.flatMap((s) => [s, ""])]
      : []),
    ...(contractSlices.length
      ? ["---", "", "## 五、关联公共接口与数据契约", "", ...contractSlices.flatMap((s) => [s, ""])]
      : []),
    "---",
    "",
    "## 六、完工或变更回传 Moot 模板",
    "",
    "```text",
    `${task.id} 已完成（提交分支/摘要：...）`,
    `是否修改了共享契约或热点文件：否 / 是（具体改动：...）`,
    `给下游队友的补充说明：无 / ...`,
    "```",
    "",
  ];

  const safeTitle = sanitizeSlug(task.handwritten_summary).slice(0, 32) || "task";
  return {
    fileName: `${task.id}-${safeTitle}.md`,
    content: lines.filter((l) => l !== undefined).join("\n"),
  };
}
