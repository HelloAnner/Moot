import type { AgentTool } from "@earendil-works/pi-agent-core";
import type {
  ArchitectureComponent,
  ArchitectureDomain,
  ArchitectureEdge,
  BoardId,
  ComponentKind,
  DomainColorToken,
  EdgeKind,
  MailboxLetterKind,
  SpatialFlowEdge,
  SpatialFlowNode,
  SpatialScope,
  TaskMemo,
  TaskStatus,
} from "../types.js";
import {
  appendMailboxLetter,
  appendMemoryNote,
  autoLayoutProjectCanvas,
  deleteConnectorCache,
  deleteDagNodeAndSubtree,
  deleteEdgesTouchingNode,
  deleteTaskMemo,
  detectScopeConflicts,
  getDagNodeById,
  getProjectIdBySlug,
  listMailboxLetters,
  listTasks,
  loadProjectSnapshot,
  nextTaskId,
  pickNonOverlappingDropPosition,
  readAllConnectorCaches,
  readArchitecture,
  readContracts,
  readMemoryHot,
  readPrd,
  readTask,
  readTopology,
  recordAuditEvent,
  redactTopologyForClient,
  undoLastMutation,
  updateProjectMeta,
  upsertDagEdge,
  upsertDagNode,
  writeArchitecture,
  writeConnectorCache,
  writeContracts,
  writePrd,
  writeTaskMemo,
  writeTopology,
} from "../store/project-store.js";
import {
  computeSpatialLayout,
  L0_DOC_CARD_H,
  L0_DOC_CARD_W,
} from "../layout/spatial-layout.js";
import {
  getDocumentSectionByIdOrSlug,
  getDocumentSummary,
  searchDocumentSections,
  updateDocumentMetadata,
  upsertSingleDocumentSection,
} from "../store/document-store.js";
import {
  listProjectUploads,
  readUploadFileSlice,
} from "../store/upload-store.js";
import {
  deleteAllRecordsForNode,
  deleteNodeRecord,
  listNodeRecords,
  upsertNodeRecord,
} from "../store/node-instance-store.js";
import {
  getBlueprintByType,
  listAllBlueprints,
  runNodeConnectorSync,
  sanitizeNodeConfig,
  validateFlowNodeCreation,
} from "../nodes/registry.js";
import { sanitizeSlug } from "../store/fs-utils.js";
import {
  isLockConflictError,
  normalizeResourceKey,
  withExclusiveResourceLock,
} from "../store/lock-store.js";
import type { LockHolderSource } from "../types.js";
import { getSkillById, listAllSkills } from "../store/skill-store.js";
import { sseHub } from "../sse/hub.js";
import {
  normalizeBitbucketConfigForStorage,
  parseBitbucketTarget,
} from "../connectors/bitbucket.js";

export interface MootToolContext {
  slug: string;
  actorId?: string;
  actorName: string;
  actorSource?: LockHolderSource;
  leaseToken?: string;
  onBoardMutated?: (boards: BoardId[], summary: string) => void;
}

const DOMAIN_COLORS: DomainColorToken[] = ["amber", "sage", "terracotta", "slate", "ochre", "linen"];

function textResult(text: string, details: Record<string, unknown> = {}, isError = false) {
  return {
    content: [{ type: "text" as const, text }],
    details,
    isError,
  };
}

function hasDependencyCycle(tasks: TaskMemo[], candidateId: string, dependsOn: string[]): boolean {
  const adj = new Map<string, string[]>();
  for (const t of tasks) adj.set(t.id, t.depends_on);
  adj.set(candidateId, dependsOn);
  const visited = new Set<string>();
  const stack = [...dependsOn];
  while (stack.length > 0) {
    const cur = stack.pop()!;
    if (cur === candidateId) return true;
    if (visited.has(cur)) continue;
    visited.add(cur);
    for (const d of adj.get(cur) || []) stack.push(d);
  }
  return false;
}

async function emitMutation(
  ctx: MootToolContext,
  toolName: string,
  summary: string,
  boardsAffected: BoardId[],
  changedKeys: string[],
  beforeSnapshots: Record<string, string | null>,
  entityIds?: string[]
) {
  const derivedIds = new Set<string>(entityIds || []);
  for (const k of changedKeys) {
    const m = k.match(/(T-\d+)/i);
    if (m) derivedIds.add(m[1].toUpperCase());
  }
  await recordAuditEvent(ctx.slug, {
    actor: ctx.actorName,
    tool: toolName,
    summary,
    boardsAffected,
    changedFiles: changedKeys,
    beforeSnapshots,
  });
  ctx.onBoardMutated?.(boardsAffected, summary);
  sseHub.broadcast(ctx.slug, "board_mutated", {
    slug: ctx.slug,
    boards: boardsAffected,
    entityIds: Array.from(derivedIds),
    tool: toolName,
    summary,
    ts: Date.now(),
  });
}

function autoPositionDomains(
  domains: ArchitectureDomain[],
  edges: ArchitectureEdge[] = []
): ArchitectureDomain[] {
  if (domains.length === 0) return [];
  const layerRank: Record<string, number> = {
    experience: 0,
    orchestration: 1,
    domain: 1,
    foundation: 2,
  };
  const layout = computeSpatialLayout({
    mode: "dag",
    nodes: domains.map((d) => ({
      id: d.id,
      type: "arch_domain",
      position: d.position,
      size: { w: 282, h: 168 },
      rankHint: d.layer ? layerRank[d.layer] : undefined,
    })),
    edges: edges.map((e) => ({
      id: e.id,
      from: e.from,
      to: e.to,
      label: e.label,
      kind: e.kind,
    })),
    gapX: 112,
    gapY: 48,
    defaultWidth: 282,
    defaultHeight: 168,
  });
  return domains.map((d) => {
    const pos = layout.positions.get(d.id);
    return pos ? { ...d, position: { x: pos.x, y: pos.y } } : d;
  });
}

/**
 * Pick a clean, non-overlapping coordinate for a newly added root canvas node.
 */
function pickNonOverlappingPosition(
  existingNodes: SpatialFlowNode[],
  desiredSize: { w: number; h: number },
  requestedX?: number,
  requestedY?: number
): { x: number; y: number } {
  const gapX = 104;
  const gapY = 56;
  const overlaps = (x: number, y: number) =>
    existingNodes.some((n) => {
      const nw = n.size?.w || 300;
      const nh = n.size?.h || 248;
      return (
        x < n.position.x + nw + 28 &&
        x + desiredSize.w + 28 > n.position.x &&
        y < n.position.y + nh + 28 &&
        y + desiredSize.h + 28 > n.position.y
      );
    });

  if (
    typeof requestedX === "number" &&
    typeof requestedY === "number" &&
    requestedY <= 440 &&
    !overlaps(requestedX, requestedY)
  ) {
    return { x: requestedX, y: requestedY };
  }

  // Place cleanly in rightmost column, stacking downward with generous spacing if multiple nodes exist there
  const tasksNode = existingNodes.find((n) => n.type === "tasks");
  const baseRightX = tasksNode ? tasksNode.position.x + (tasksNode.size?.w || 312) + gapX : 1248;

  for (let row = 0; row < 6; row++) {
    const candidateY = 64 + row * (desiredSize.h + gapY);
    if (!overlaps(baseRightX, candidateY)) {
      return { x: baseRightX, y: candidateY };
    }
  }
  const maxX = existingNodes.reduce((m, n) => Math.max(m, n.position.x + (n.size?.w || 300)), 0);
  return { x: maxX + gapX, y: 82 };
}

const WRITE_TOOL_NAMES = new Set([
  "save_prd",
  "upsert_document_section",
  "update_project_meta",
  "save_architecture",
  "upsert_domain",
  "upsert_edge",
  "save_domain_detail",
  "remove_domain",
  "save_contracts",
  "create_task_memo",
  "update_task_memo",
  "transition_task_status",
  "delete_task_memo",
  "send_mailbox_letter",
  "append_memory",
  "undo_last_mutation",
  "upsert_flow_node",
  "remove_flow_node",
  "upsert_flow_edge",
  "remove_flow_edge",
  "integrate_document_node_into_dag",
  "sync_connector_node",
  "upsert_node_record",
  "batch_upsert_node_records",
  "delete_node_record",
  "mutate_molecule_node_data",
  "apply_blueprint_to_current_canvas",
  "upsert_dag_child_node",
  "upsert_dag_child_edge",
  "remove_dag_child_node",
]);

export function createMootTools(ctx: MootToolContext): AgentTool<any>[] {
  const rawTools: AgentTool<any>[] = [
    // ======================== 1. BLUEPRINTS & DATA CONTRACTS ========================
    {
      name: "list_supported_node_types",
      label: "查阅组件蓝图与数据填充契约",
      description:
        "列出系统全部已注册组件蓝图，包含允许层级、数据存储模型（dataModelKind）、字段契约（dataSchema）与填数指南（fillingInstructions）。创建节点或往自定义组件填数前务必调用！",
      parameters: {
        type: "object",
        properties: {
          scope: { type: "string", description: "可选过滤层级：root / architecture / domain / tasks" },
        },
      },
      execute: async (_id, params: { scope?: SpatialScope }) => {
        const list = await listAllBlueprints(params?.scope);
        const lines = list.map((b) => {
          const fieldSummary = (b.dataSchema?.fields || [])
            .map((f) => `${f.key}${f.required ? "*" : ""}:${f.type}${f.enumValues?.length ? `[${f.enumValues.join("|")}]` : ""}(${f.label})`)
            .join(", ");
          return [
            `### \`${b.id}\`「${b.name}」[${b.builtin ? "内置" : "自定义"} · ${b.cardinality}]`,
            `- 层级：scopes=[${b.allowedScopes.join(",")}] | children=[${b.allowedChildren.join(",")}]`,
            `- 存储模型：${b.dataModelKind}${b.connectorType ? ` | 连接器=${b.connectorType}` : ""}`,
            b.dataSchema?.allowedGroups?.length ? `- 推荐分组：${b.dataSchema.allowedGroups.join(" / ")}` : "",
            b.dataSchema?.allowedStatuses?.length ? `- 推荐状态：${b.dataSchema.allowedStatuses.join(" / ")}` : "",
            fieldSummary ? `- Payload 字段契约：${fieldSummary}` : "",
            b.fillingInstructions ? `- 填数规范：${b.fillingInstructions}` : "",
          ]
            .filter(Boolean)
            .join("\n");
        });
        return textResult(lines.join("\n\n"));
      },
    },

    // ======================== 2. PROJECT UPLOADS (LARGE FILES & ARCHIVES) ========================
    {
      name: "list_project_uploads",
      label: "查看已上传大文件与压缩包清单",
      description: "查看成员在统筹者模式下上传的大文件、压缩包解压清单与路径索引。",
      parameters: { type: "object", properties: {} },
      execute: async () => {
        const projectId = await getProjectIdBySlug(ctx.slug);
        if (!projectId) return textResult("项目不存在", {}, true);
        const uploads = await listProjectUploads(projectId, 15);
        if (uploads.length === 0) return textResult("本项目暂无上传记录。");
        const lines = uploads.map((u) => {
          const files = u.manifest
            .slice(0, 20)
            .map((m) => `  - \`${m.relPath}\` (${(m.byteSize / 1024).toFixed(1)} KB${m.isText ? ", 文本可读" : ""})${m.preview ? `：${m.preview.slice(0, 80)}` : ""}`)
            .join("\n");
          return `- **${u.id}**「${u.originalName}」(${(u.byteSize / 1024 / 1024).toFixed(2)} MB, 上传人：${u.uploadedBy})\n  摘要：${u.summary}\n${files}`;
        });
        return textResult(lines.join("\n\n"));
      },
    },
    {
      name: "read_upload_file",
      label: "按需读取上传包内的单个文件",
      description: "按 upload_id 与文件相对路径分段读取上传或解压后的文本文件内容，绝不撑爆上下文。",
      parameters: {
        type: "object",
        properties: {
          upload_id: { type: "string" },
          rel_path: { type: "string" },
          offset: { type: "number", description: "起始字符偏移量（默认 0）" },
          max_chars: { type: "number", description: "单次读取字符数上限（默认 10000）" },
        },
        required: ["upload_id", "rel_path"],
      },
      execute: async (_id, params: { upload_id: string; rel_path: string; offset?: number; max_chars?: number }) => {
        const projectId = await getProjectIdBySlug(ctx.slug);
        if (!projectId) return textResult("项目不存在", {}, true);
        const slice = await readUploadFileSlice(
          projectId,
          params.upload_id,
          params.rel_path,
          params.offset || 0,
          params.max_chars || 10000
        );
        if (!slice) return textResult(`未找到文件 ${params.upload_id}/${params.rel_path}`, {}, true);
        return textResult(
          `[文件 ${slice.relPath} | 总大小 ${slice.totalBytes} bytes | 偏移 ${slice.offset}${slice.truncated ? " | 还有后续内容" : " | 已读完"}]\n\n${slice.content}`
        );
      },
    },

    // ======================== 3. HIERARCHICAL CHUNKED DOCUMENTS (PRD & DOC NODES) ========================
    {
      name: "get_document_outline",
      label: "读取超长文档分层目录",
      description: "快速获取 PRD 或任意文档节点的轻量目录树（section_id、标题、字数、摘要），无需拉取全文。",
      parameters: {
        type: "object",
        properties: {
          node_id: { type: "string", description: "文档节点 ID（默认 node-prd）" },
        },
      },
      execute: async (_id, params: { node_id?: string }) => {
        const projectId = await getProjectIdBySlug(ctx.slug);
        if (!projectId) return textResult("项目不存在", {}, true);
        const nodeId = params?.node_id || "node-prd";
        const doc = await getDocumentSummary(projectId, nodeId);
        if (!doc) return textResult(`节点 ${nodeId} 暂无文档内容。`);
        const lines = [
          `文档：**${doc.title}**（共 ${doc.sectionCount} 章节，${doc.totalChars.toLocaleString()} 字符，${doc.assetCount} 个附件）`,
          ...doc.toc.map(
            (t) =>
              `${"  ".repeat(Math.max(0, t.level - 1))}- [${t.slug}] ${t.heading} (${t.charCount} 字)${t.summary ? ` — ${t.summary.slice(0, 70)}` : ""}`
          ),
        ];
        return textResult(lines.join("\n"));
      },
    },
    {
      name: "read_document_section",
      label: "精准读取文档单个章节",
      description: "按章节 slug 或 id 读取超长文档中的某一章节正文。",
      parameters: {
        type: "object",
        properties: {
          node_id: { type: "string", description: "文档节点 ID（默认 node-prd）" },
          section_id_or_slug: { type: "string", description: "章节 slug 或 id 或标题" },
        },
        required: ["section_id_or_slug"],
      },
      execute: async (_id, params: { node_id?: string; section_id_or_slug: string }) => {
        const projectId = await getProjectIdBySlug(ctx.slug);
        if (!projectId) return textResult("项目不存在", {}, true);
        const sec = await getDocumentSectionByIdOrSlug(
          projectId,
          params.node_id || "node-prd",
          params.section_id_or_slug
        );
        if (!sec) return textResult(`未找到章节：${params.section_id_or_slug}`, {}, true);
        return textResult(`[${sec.slug}] ${sec.heading}\n\n${sec.contentMd}`);
      },
    },
    {
      name: "search_document_sections",
      label: "PostgreSQL 全文检索文档章节",
      description: "使用 PostgreSQL 全文索引毫秒级检索超长 PRD 或文档节点中命中关键词的章节。",
      parameters: {
        type: "object",
        properties: {
          query: { type: "string" },
          node_id: { type: "string", description: "默认 node-prd" },
        },
        required: ["query"],
      },
      execute: async (_id, params: { query: string; node_id?: string }) => {
        const projectId = await getProjectIdBySlug(ctx.slug);
        if (!projectId) return textResult("项目不存在", {}, true);
        const hits = await searchDocumentSections(projectId, params.node_id || "node-prd", params.query, 10);
        if (hits.length === 0) return textResult(`未检索到包含「${params.query}」的章节。`);
        return textResult(
          hits.map((h) => `- [${h.section.slug}] **${h.section.heading}**：${h.snippet}`).join("\n")
        );
      },
    },
    {
      name: "upsert_document_section",
      label: "局部更新或追加文档章节",
      description: "在 PostgreSQL 中仅修改或新增超长文档的指定章节，不重写整篇文档。",
      parameters: {
        type: "object",
        properties: {
          node_id: { type: "string", description: "默认 node-prd" },
          section_id_or_slug: { type: "string", description: "要更新的章节 slug/id；留空则追加新章节" },
          heading: { type: "string" },
          level: { type: "number" },
          content_md: { type: "string" },
          change_summary: { type: "string" },
        },
        required: ["heading", "content_md", "change_summary"],
      },
      execute: async (
        _id,
        params: {
          node_id?: string;
          section_id_or_slug?: string;
          heading: string;
          level?: number;
          content_md: string;
          change_summary: string;
        }
      ) => {
        const projectId = await getProjectIdBySlug(ctx.slug);
        if (!projectId) return textResult("项目不存在", {}, true);
        const nodeId = params.node_id || "node-prd";
        const { document, section } = await upsertSingleDocumentSection({
          projectId,
          nodeId,
          sectionIdOrSlug: params.section_id_or_slug,
          heading: params.heading,
          level: params.level,
          contentMd: params.content_md,
        });
        await emitMutation(
          ctx,
          "upsert_document_section",
          params.change_summary,
          [nodeId === "node-prd" ? "prd" : "topology"],
          [`doc:${nodeId}:${section.slug}`],
          {},
          [nodeId, "prd"]
        );
        return textResult(
          `已更新文档章节「${section.heading}」(${section.slug})，当前文档共 ${document.sectionCount} 章。`,
          { boardsAffected: ["prd"] }
        );
      },
    },
    {
      name: "read_prd",
      label: "读取 PRD 概览/正文",
      description: "读取 PRD 正文（超长文档请优先使用 get_document_outline + read_document_section）。",
      parameters: { type: "object", properties: {} },
      execute: async () => {
        const prd = await readPrd(ctx.slug, 24_000);
        return textResult(prd || "(PRD 为空)");
      },
    },
    {
      name: "save_prd",
      label: "整体写入并分层切片 PRD",
      description: "整篇写入 PRD 并自动按标题层级切片存入 PostgreSQL。",
      parameters: {
        type: "object",
        properties: {
          content: { type: "string" },
          change_summary: { type: "string" },
        },
        required: ["content", "change_summary"],
      },
      execute: async (_id, params: { content: string; change_summary: string }) => {
        const prev = await readPrd(ctx.slug, 100_000);
        await writePrd(ctx.slug, params.content);
        await emitMutation(ctx, "save_prd", params.change_summary, ["prd"], ["prd"], { prd: prev }, ["node-prd", "prd"]);
        return textResult(`已保存并分层切片 PRD：${params.change_summary}`, { boardsAffected: ["prd"] });
      },
    },

    // ======================== 4. DYNAMIC CANVAS TOPOLOGY & CONNECTORS ========================
    {
      name: "read_canvas_topology",
      label: "读取全局动态数据流拓扑",
      description: "读取项目一级全景的所有活跃节点、数据流连线及外部连接器同步缓存。",
      parameters: { type: "object", properties: {} },
      execute: async () => {
        const [topology, caches] = await Promise.all([
          readTopology(ctx.slug),
          readAllConnectorCaches(ctx.slug),
        ]);
        return textResult(
          JSON.stringify({ topology: redactTopologyForClient(topology), connectors: caches }, null, 2)
        );
      },
    },
    {
      name: "upsert_flow_node",
      label: "新增或更新一级动态流节点",
      description:
        "向项目一级数据流画布新增或修改一个已注册蓝图的节点（内置如 bitbucket，或管理员自由创建的自定义组件如 release_gate）。自动校验蓝图合法性、自动避让排版并接入推荐数据流连线。",
      parameters: {
        type: "object",
        properties: {
          id: { type: "string", description: "节点 ID（新增可省略，更新已有节点时必填）" },
          type: { type: "string", description: "蓝图 ID（必须已在组件蓝图库中注册）" },
          title: { type: "string" },
          subtitle: { type: "string" },
          x: { type: "number" },
          y: { type: "number" },
          config: { type: "object", description: "可选节点配置（如 Bitbucket projectKey/repoSlug）" },
          change_summary: { type: "string" },
        },
        required: ["type", "change_summary"],
      },
      execute: async (
        _id,
        params: {
          id?: string;
          type: string;
          title?: string;
          subtitle?: string;
          x?: number;
          y?: number;
          config?: Record<string, any>;
          change_summary: string;
        }
      ) => {
        const topology = await readTopology(ctx.slug);
        const before = JSON.stringify(topology);
        const existingIdx = params.id ? topology.nodes.findIndex((n) => n.id === params.id) : -1;
        const targetId = existingIdx >= 0 ? topology.nodes[existingIdx].id : params.id;

        const check = await validateFlowNodeCreation(params.type, topology.nodes, targetId);
        if (!check.ok) {
          sseHub.broadcast(ctx.slug, "spatial_notice", {
            slug: ctx.slug,
            tone: "warning",
            message: check.error,
            ts: Date.now(),
          });
          return textResult(check.error, {}, true);
        }

        const { blueprint, type } = check;
        const nodeId =
          targetId ||
          (blueprint.cardinality === "singleton"
            ? `node-${type}`
            : `node-${type}-${Date.now().toString(36).slice(-4)}`);

        const cleanConfig =
          type === "bitbucket"
            ? normalizeBitbucketConfigForStorage(
                existingIdx >= 0 ? topology.nodes[existingIdx].config || {} : {},
                params.config || {}
              )
            : sanitizeNodeConfig(blueprint, {
                ...(existingIdx >= 0 ? topology.nodes[existingIdx].config : {}),
                ...(params.config || {}),
              });

        const defaultSize = blueprint.defaultSize || { w: 304, h: 252 };
        const pos =
          existingIdx >= 0
            ? {
                x: params.x ?? topology.nodes[existingIdx].position.x,
                y: params.y ?? topology.nodes[existingIdx].position.y,
              }
            : pickNonOverlappingPosition(topology.nodes, defaultSize, params.x, params.y);

        const autoSubtitle =
          type === "bitbucket"
            ? parseBitbucketTarget(cleanConfig).repoDisplay || "未绑定仓库"
            : blueprint.defaultSubtitle || blueprint.name;

        const nextNode: SpatialFlowNode = {
          id: nodeId,
          type,
          title: params.title?.trim() || (existingIdx >= 0 ? topology.nodes[existingIdx].title : blueprint.defaultTitle),
          subtitle: params.subtitle?.trim() || (existingIdx >= 0 ? topology.nodes[existingIdx].subtitle : autoSubtitle),
          accent: (existingIdx >= 0 ? topology.nodes[existingIdx].accent : undefined) || blueprint.defaultAccent,
          position: pos,
          size: existingIdx >= 0 ? topology.nodes[existingIdx].size || defaultSize : defaultSize,
          status: existingIdx >= 0 ? topology.nodes[existingIdx].status || "materialized" : "materialized",
          uploadId: existingIdx >= 0 ? topology.nodes[existingIdx].uploadId ?? null : null,
          documentId: existingIdx >= 0 ? topology.nodes[existingIdx].documentId ?? null : null,
          config: cleanConfig,
        };

        if (existingIdx >= 0) {
          topology.nodes[existingIdx] = nextNode;
        } else {
          topology.nodes.push(nextNode);
          // Auto-wire recommended edges cleanly
          const recEdges = blueprint.recommendedEdges || [];
          for (const rec of recEdges) {
            const peer = topology.nodes.find((n) => n.type === rec.peerType);
            if (!peer) continue;
            const from = rec.direction === "from" ? peer.id : nodeId;
            const to = rec.direction === "from" ? nodeId : peer.id;
            const existsEdge = topology.edges.some((e) => e.from === from && e.to === to);
            if (!existsEdge) {
              topology.edges.push({
                id: `edge-${from}-${to}-${Date.now().toString(36).slice(-3)}`,
                from,
                to,
                label: rec.label,
                kind: rec.kind,
                color: rec.kind === "feedback" ? "#16a34a" : "#06b6d4",
                dashed: Boolean(rec.dashed),
              });
            }
          }
          if (recEdges.length === 0) {
            const tasksNode = topology.nodes.find((n) => n.type === "tasks");
            if (tasksNode && tasksNode.id !== nodeId) {
              topology.edges.push({
                id: `edge-${tasksNode.id}-${nodeId}`,
                from: tasksNode.id,
                to: nodeId,
                label: `${blueprint.name}数据流`,
                kind: "flow",
                color: "#3f76ff",
              });
            }
          }
        }

        await writeTopology(ctx.slug, topology);
        await autoLayoutProjectCanvas(ctx.slug, { parentNodeId: null, force: true });

        if (blueprint.hasConnector || blueprint.connectorType) {
          const tasks = await listTasks(ctx.slug);
          const syncData = await runNodeConnectorSync(nextNode, { tasks });
          if (syncData) {
            await writeConnectorCache(ctx.slug, nodeId, syncData, blueprint.connectorType || type);
          }
        }

        await emitMutation(
          ctx,
          "upsert_flow_node",
          params.change_summary,
          ["topology"],
          [`node:${nodeId}`],
          { topology: before },
          [nodeId]
        );

        const schemaHint = blueprint.dataSchema?.fields?.length
          ? `\n该组件数据契约（可立即调 batch_upsert_node_records 填入 PostgreSQL）：分组=[${(blueprint.dataSchema.allowedGroups || []).join(",")}]，状态=[${(blueprint.dataSchema.allowedStatuses || []).join(",")}]，字段=[${blueprint.dataSchema.fields.map((f) => `${f.key}${f.required ? "*" : ""}(${f.label})`).join(", ")}]。`
          : "";

        return textResult(
          `已${existingIdx >= 0 ? "更新" : "新增"}画布节点「${nextNode.title}」(${nodeId}, type=${type})。${schemaHint}`,
          { boardsAffected: ["topology"], nodeId }
        );
      },
    },
    {
      name: "remove_flow_node",
      label: "移除动态流节点",
      description: "从画布移除指定节点及其连线与记录。",
      parameters: {
        type: "object",
        properties: {
          node_id: { type: "string" },
          change_summary: { type: "string" },
        },
        required: ["node_id", "change_summary"],
      },
      execute: async (_id, params: { node_id: string; change_summary: string }) => {
        const topology = await readTopology(ctx.slug);
        const before = JSON.stringify(topology);
        const target = topology.nodes.find((n) => n.id === params.node_id);
        if (!target) return textResult(`未找到节点 ${params.node_id}`, {}, true);
        topology.nodes = topology.nodes.filter((n) => n.id !== params.node_id);
        topology.edges = topology.edges.filter(
          (e) => e.from !== params.node_id && e.to !== params.node_id
        );
        await writeTopology(ctx.slug, topology);
        await autoLayoutProjectCanvas(ctx.slug, { parentNodeId: null, force: true });
        await deleteConnectorCache(ctx.slug, params.node_id);
        const projectId = await getProjectIdBySlug(ctx.slug);
        if (projectId) await deleteAllRecordsForNode(projectId, params.node_id);
        await emitMutation(
          ctx,
          "remove_flow_node",
          params.change_summary,
          ["topology"],
          [`node:${params.node_id}`],
          { topology: before },
          [params.node_id]
        );
        return textResult(`已移除节点「${target.title}」(${params.node_id})。`, {
          boardsAffected: ["topology"],
        });
      },
    },
    {
      name: "upsert_flow_edge",
      label: "新增或更新数据流连线",
      description: "在全局画布两个节点之间建立或修改动态流光连线。",
      parameters: {
        type: "object",
        properties: {
          id: { type: "string" },
          from: { type: "string" },
          to: { type: "string" },
          label: { type: "string" },
          kind: { type: "string", enum: ["flow", "sync", "event", "feedback", "webhook"] },
          dashed: { type: "boolean" },
          change_summary: { type: "string" },
        },
        required: ["from", "to", "label", "change_summary"],
      },
      execute: async (
        _id,
        params: {
          id?: string;
          from: string;
          to: string;
          label: string;
          kind?: SpatialFlowEdge["kind"];
          dashed?: boolean;
          change_summary: string;
        }
      ) => {
        const topology = await readTopology(ctx.slug);
        const before = JSON.stringify(topology);
        const edgeId = params.id || `edge-${params.from}-${params.to}`;
        const nextEdge: SpatialFlowEdge = {
          id: edgeId,
          from: params.from,
          to: params.to,
          label: params.label.trim(),
          kind: params.kind || "flow",
          color: params.kind === "feedback" ? "#16a34a" : "#3f76ff",
          dashed: Boolean(params.dashed),
        };
        const idx = topology.edges.findIndex(
          (e) => e.id === edgeId || (e.from === params.from && e.to === params.to)
        );
        if (idx >= 0) topology.edges[idx] = nextEdge;
        else topology.edges.push(nextEdge);
        await writeTopology(ctx.slug, topology);
        await autoLayoutProjectCanvas(ctx.slug, { parentNodeId: null, force: true });
        await emitMutation(
          ctx,
          "upsert_flow_edge",
          params.change_summary,
          ["topology"],
          [`edge:${edgeId}`],
          { topology: before },
          [params.from, params.to]
        );
        return textResult(`已更新连线 ${params.from} → ${params.to}（${params.label}）。`, {
          boardsAffected: ["topology"],
        });
      },
    },
    {
      name: "integrate_document_node_into_dag",
      label: "理解拖入文档并原子更新全局 DAG 节点与连线",
      description:
        "在成员向画布拖入本地文件并自动生成文档节点后调用！原子更新该文档节点的标题、副标题、分类、作者、归属领域、核心摘要、标签，智能将其归位至对应架构领域 L2 子空间（或保留为 L0 全局文档），建立 1~3 条高信噪比有向逻辑连线，收敛状态为 materialized，并由服务端确定性 DAG 布局引擎自动排齐坐标（无需手填坐标）。",
      parameters: {
        type: "object",
        properties: {
          node_id: { type: "string", description: "拖入生成的文档节点 ID（如 doc-xxx）" },
          title: { type: "string", description: "精炼后的简明标题（建议 24 字以内）" },
          subtitle: { type: "string", description: "简明副标题（如 支付域技术方案 · Levy）" },
          doc_category: {
            type: "string",
            enum: ["prd", "architecture", "design", "api_spec", "dev_note", "meeting", "reference"],
            description: "文档分类",
          },
          author: { type: "string", description: "文档作者或提交人" },
          domain_id: { type: "string", description: "若属于某个现有架构域，填入其 domain_id（如 domain-payment）" },
          domain_name: { type: "string", description: "对应架构域中文名" },
          placement_scope: {
            type: "string",
            enum: ["domain", "root"],
            description:
              "智能归位策略：domain=归位到 domain_id 对应架构领域 L2 子画布（领域技术/开发/接口文档默认采用）；root=仅限总纲 PRD 或全系统级 RFC 保留在 L0 根画布 Rank 0 文档列",
          },
          summary: { type: "string", description: "高密度核心摘要（1-2 句，110 字以内）" },
          tags: { type: "array", items: { type: "string" }, description: "2-4 个简短语义标签" },
          accent: {
            type: "string",
            enum: ["blue", "emerald", "amber", "violet", "cyan", "slate", "rose"],
            description: "卡片强调色",
          },
          suggested_placement: {
            type: "string",
            enum: ["keep", "near_prd", "near_architecture", "near_tasks", "near_mailbox", "near_bitbucket"],
            description: "兼容字段（坐标现由确定性 DAG 布局引擎自动计算，无需手猜坐标）",
          },
          pos_x: { type: "number", description: "已废弃：坐标由空间布局引擎自动计算" },
          pos_y: { type: "number", description: "已废弃：坐标由空间布局引擎自动计算" },
          edges: {
            type: "array",
            description: "建立该文档节点与目标画布既有节点/子模块之间的有向逻辑连线（1-3 条，标签简洁 3-6 字）",
            items: {
              type: "object",
              properties: {
                from: { type: "string", description: "起点节点/模块 ID" },
                to: { type: "string", description: "终点节点/模块 ID" },
                label: { type: "string", description: "简洁连线标签（3-6 字，如 需求细化 / 重试方案 / 契约约束）" },
                kind: { type: "string", enum: ["flow", "sync", "event", "feedback"] },
                dashed: { type: "boolean" },
              },
              required: ["from", "to", "label"],
            },
          },
          analysis_summary: { type: "string", description: "一句话说明理解结论与 DAG 关联逻辑" },
        },
        required: ["node_id", "summary", "edges", "analysis_summary"],
      },
      execute: async (
        _id,
        params: {
          node_id: string;
          title?: string;
          subtitle?: string;
          doc_category?: string;
          author?: string;
          domain_id?: string;
          domain_name?: string;
          placement_scope?: "domain" | "root";
          summary: string;
          tags?: string[];
          accent?: SpatialFlowNode["accent"];
          suggested_placement?: string;
          pos_x?: number;
          pos_y?: number;
          edges: Array<{
            from: string;
            to: string;
            label: string;
            kind?: SpatialFlowEdge["kind"];
            dashed?: boolean;
          }>;
          analysis_summary: string;
        }
      ) => {
        const projectId = await getProjectIdBySlug(ctx.slug);
        if (!projectId) return textResult("项目不存在", {}, true);

        const targetNode = await getDagNodeById(ctx.slug, params.node_id);
        if (!targetNode) return textResult(`未找到文档节点 ${params.node_id}`, {}, true);

        const [topology, arch] = await Promise.all([
          readTopology(ctx.slug),
          readArchitecture(ctx.slug),
        ]);
        const before = JSON.stringify(topology);
        const originalParentId = targetNode.parentNodeId || null;

        // Smart domain routing:
        // If dropped on L0 (parentNodeId === null) and matched to an existing architecture domain
        // (and not explicitly a top-level global PRD/root doc), file it cleanly into that domain's L2 subcanvas!
        const requestedDomainId = params.domain_id?.trim() || "";
        const resolvedDomain = requestedDomainId
          ? arch.domains.find((d) => d.id === requestedDomainId) || null
          : null;
        const effectiveCategory = params.doc_category || String(targetNode.config?.docCategory || "dev_note");
        const shouldRouteToDomain = Boolean(
          !originalParentId &&
            resolvedDomain &&
            params.placement_scope !== "root" &&
            effectiveCategory !== "prd"
        );
        const targetParentId = shouldRouteToDomain ? resolvedDomain!.id : originalParentId;

        if (shouldRouteToDomain) {
          await deleteEdgesTouchingNode(ctx.slug, targetNode.id, null);
        }

        const size = { w: L0_DOC_CARD_W, h: L0_DOC_CARD_H };

        const cleanTags = Array.isArray(params.tags)
          ? params.tags
              .map((t) => String(t).trim())
              .filter(Boolean)
              .slice(0, 4)
          : targetNode.config?.tags || [];

        const nextConfig = {
          ...(targetNode.config || {}),
          ...(params.doc_category ? { docCategory: params.doc_category } : {}),
          ...(params.author ? { author: params.author.trim() } : {}),
          ...(requestedDomainId ? { domainId: requestedDomainId } : {}),
          ...(params.domain_name || resolvedDomain?.name
            ? { domainName: (params.domain_name || resolvedDomain?.name || "").trim() }
            : {}),
          summary: String(params.summary || "").trim().slice(0, 220),
          tags: cleanTags,
          analysisStatus: "materialized",
          analysisSummary: String(params.analysis_summary || "").trim().slice(0, 240),
          analyzedAt: new Date().toISOString(),
        };

        const updatedNode: SpatialFlowNode = {
          ...targetNode,
          parentNodeId: targetParentId,
          title: params.title?.trim() ? params.title.trim().slice(0, 40) : targetNode.title,
          subtitle: params.subtitle?.trim() ? params.subtitle.trim().slice(0, 44) : targetNode.subtitle,
          accent: params.accent || targetNode.accent || "slate",
          position: targetNode.position,
          size,
          status: "materialized",
          config: nextConfig,
        };

        await upsertDagNode(ctx.slug, updatedNode);
        await updateDocumentMetadata(projectId, targetNode.id, {
          title: updatedNode.title,
          summary: nextConfig.summary,
        }).catch(() => {});

        // Compute valid endpoint IDs on the target canvas (including domain components when inside L2 domain)
        const targetSiblingNodes = targetParentId
          ? (topology.childNodes || []).filter((n) => n.parentNodeId === targetParentId)
          : topology.nodes;
        const targetSiblingEdges = targetParentId
          ? (topology.childEdges || []).filter((e) => e.parentNodeId === targetParentId)
          : topology.edges;
        const targetDomainObj = targetParentId
          ? arch.domains.find((d) => d.id === targetParentId) || null
          : null;
        const validIds = new Set<string>([
          targetNode.id,
          ...targetSiblingNodes.map((n) => n.id),
          ...(targetDomainObj?.components || []).map((c) => c.id),
          ...(targetParentId === "node-architecture" ? arch.domains.map((d) => d.id) : []),
        ]);

        const edgeColorFor = (kind?: string) => {
          if (kind === "feedback") return "#0d9488";
          if (kind === "sync") return "#64748b";
          if (kind === "event") return "#6366f1";
          return "#3f76ff";
        };

        const createdEdges: SpatialFlowEdge[] = [];
        const touchedIds = new Set<string>([targetNode.id]);
        const seenPairs = new Set<string>();

        for (const raw of Array.isArray(params.edges) ? params.edges.slice(0, 4) : []) {
          const from = String(raw.from || "").trim();
          const to = String(raw.to || "").trim();
          const label = String(raw.label || "").trim().slice(0, 24);
          if (!from || !to || !label || from === to) continue;
          if (!validIds.has(from) || !validIds.has(to)) continue;
          if (from !== targetNode.id && to !== targetNode.id) continue;
          const pairKey = `${from}->${to}`;
          if (seenPairs.has(pairKey)) continue;
          seenPairs.add(pairKey);

          const existing = targetSiblingEdges.find((e) => e.from === from && e.to === to);
          const edgeKind = (raw.kind || "flow") as SpatialFlowEdge["kind"];
          const edge: SpatialFlowEdge = {
            id: existing?.id || `${targetParentId ? "subedge" : "edge"}-${from}-${to}`,
            parentNodeId: targetParentId,
            from,
            to,
            label,
            kind: edgeKind,
            color: edgeColorFor(edgeKind),
            dashed: raw.dashed ?? (edgeKind === "event" || edgeKind === "feedback"),
          };
          await upsertDagEdge(ctx.slug, edge);
          createdEdges.push(edge);
          touchedIds.add(from);
          touchedIds.add(to);
        }

        // If filed into a domain subcanvas and Moot supplied L0 edge IDs instead of L2 component IDs,
        // automatically connect to the domain's best-matching component so L2 DAG is cleanly wired.
        if (targetDomainObj && createdEdges.length === 0 && (targetDomainObj.components || []).length > 0) {
          const summaryLower = `${updatedNode.title} ${nextConfig.summary}`.toLowerCase();
          const bestComp =
            targetDomainObj.components!.find((c) =>
              summaryLower.includes(c.name.toLowerCase())
            ) || targetDomainObj.components![targetDomainObj.components!.length - 1];
          const autoEdge: SpatialFlowEdge = {
            id: `subedge-${targetNode.id}-${bestComp.id}`,
            parentNodeId: targetDomainObj.id,
            from: targetNode.id,
            to: bestComp.id,
            label: "方案输入",
            kind: "flow",
            color: "#3f76ff",
          };
          await upsertDagEdge(ctx.slug, autoEdge);
          createdEdges.push(autoEdge);
          touchedIds.add(bestComp.id);
        }

        // Always run deterministic spatial DAG auto-layout on affected canvas(es)
        await autoLayoutProjectCanvas(ctx.slug, { parentNodeId: targetParentId, force: true });
        if (shouldRouteToDomain && resolvedDomain) {
          await autoLayoutProjectCanvas(ctx.slug, { parentNodeId: null, force: true });
          touchedIds.add("node-architecture");
          touchedIds.add(resolvedDomain.id);
          sseHub.broadcast(ctx.slug, "spatial_notice", {
            slug: ctx.slug,
            tone: "info",
            message: `「${updatedNode.title}」已理解并归位至 ${resolvedDomain.name}`,
            actionLabel: "查看文档",
            actionView: { kind: "document", nodeId: updatedNode.id },
            highlightNodeId: "node-architecture",
            durationMs: 3200,
            ts: Date.now(),
          });
        }

        await emitMutation(
          ctx,
          "integrate_document_node_into_dag",
          shouldRouteToDomain && resolvedDomain
            ? `理解文档「${updatedNode.title}」并归位至「${resolvedDomain.name}」：${params.analysis_summary}`
            : `理解文档「${updatedNode.title}」并更新 ${createdEdges.length} 条 DAG 连线：${params.analysis_summary}`,
          shouldRouteToDomain ? ["topology", "architecture"] : ["topology"],
          [`node:${updatedNode.id}`, ...createdEdges.map((e) => `edge:${e.id}`)],
          { topology: before },
          Array.from(touchedIds)
        );

        return textResult(
          shouldRouteToDomain && resolvedDomain
            ? `已完成文档「${updatedNode.title}」(${updatedNode.id}) 的语义理解，已自动归位至领域「${resolvedDomain.name}」(${resolvedDomain.id}) 并完成 L2/L0 自动布局，共建立 ${createdEdges.length} 条连线。`
            : `已完成文档节点「${updatedNode.title}」(${updatedNode.id}) 的语义理解与自动布局编排：状态已收敛为 materialized，共建立/更新 ${createdEdges.length} 条逻辑连线（${createdEdges
                .map((e) => `${e.from} → ${e.to} [${e.label}]`)
                .join("；") || "无新增连线"}）。`,
          {
            boardsAffected: shouldRouteToDomain ? ["topology", "architecture"] : ["topology"],
            nodeId: updatedNode.id,
            parentNodeId: targetParentId,
            edgesCount: createdEdges.length,
          }
        );
      },
    },
    {
      name: "remove_flow_edge",
      label: "移除数据流连线",
      description: "删除全局画布上的指定连线。",
      parameters: {
        type: "object",
        properties: {
          edge_id: { type: "string" },
          change_summary: { type: "string" },
        },
        required: ["edge_id", "change_summary"],
      },
      execute: async (_id, params: { edge_id: string; change_summary: string }) => {
        const topology = await readTopology(ctx.slug);
        const before = JSON.stringify(topology);
        topology.edges = topology.edges.filter((e) => e.id !== params.edge_id);
        await writeTopology(ctx.slug, topology);
        await autoLayoutProjectCanvas(ctx.slug, { parentNodeId: null, force: true });
        await emitMutation(
          ctx,
          "remove_flow_edge",
          params.change_summary,
          ["topology"],
          [`edge:${params.edge_id}`],
          { topology: before }
        );
        return textResult(`已移除连线 ${params.edge_id}。`, { boardsAffected: ["topology"] });
      },
    },
    {
      name: "sync_connector_node",
      label: "同步外部连接器实时数据",
      description: "触发 Bitbucket 或 Webhook 节点的真实外部同步并将结果写入 PostgreSQL connector_snapshots。",
      parameters: {
        type: "object",
        properties: {
          node_id: { type: "string" },
        },
        required: ["node_id"],
      },
      execute: async (_id, params: { node_id: string }) => {
        const topology = await readTopology(ctx.slug);
        const node = topology.nodes.find((n) => n.id === params.node_id);
        if (!node) return textResult(`未找到节点 ${params.node_id}`, {}, true);
        const tasks = await listTasks(ctx.slug);
        const syncData = await runNodeConnectorSync(node, { tasks });
        if (!syncData) return textResult(`节点 ${params.node_id} 未绑定外部连接器`, {}, true);
        await writeConnectorCache(ctx.slug, node.id, syncData, node.type);
        await emitMutation(
          ctx,
          "sync_connector_node",
          `同步外部连接器「${node.title}」`,
          ["topology"],
          [`connector:${node.id}`],
          {},
          [node.id]
        );
        return textResult(
          syncData.message || `已同步「${node.title}」最新数据。`,
          { boardsAffected: ["topology"] },
          syncData.status === "error"
        );
      },
    },

    // ======================== 5. SCHEMA-GUIDED POSTGRESQL `node_records` FOR ANY CUSTOM MOLECULE ========================
    {
      name: "list_node_records",
      label: "读取自定义组件的 PostgreSQL 业务记录",
      description: "读取任意自定义分子组件节点在 PostgreSQL node_records 表中的全部结构化记录。",
      parameters: {
        type: "object",
        properties: {
          node_id: { type: "string" },
        },
        required: ["node_id"],
      },
      execute: async (_id, params: { node_id: string }) => {
        const projectId = await getProjectIdBySlug(ctx.slug);
        if (!projectId) return textResult("项目不存在", {}, true);
        const records = await listNodeRecords(projectId, params.node_id);
        return textResult(JSON.stringify(records, null, 2));
      },
    },
    {
      name: "upsert_node_record",
      label: "按蓝图契约写入单条组件数据到 PostgreSQL",
      description:
        "向指定自定义分子组件节点写入或更新一条结构化记录（落库 PostgreSQL node_records）。请严格按照该节点蓝图的 data_schema 填写 group_key、status 与 payload 字段。",
      parameters: {
        type: "object",
        properties: {
          node_id: { type: "string", description: "目标画布节点 ID" },
          id: { type: "string", description: "记录 ID（更新已有记录时传入，新增留空）" },
          record_kind: {
            type: "string",
            enum: ["card", "metric", "event", "graph_node", "graph_edge", "kv"],
          },
          group_key: { type: "string", description: "所属分组（遵循蓝图 allowedGroups）" },
          title: { type: "string" },
          status: { type: "string", description: "状态（遵循蓝图 allowedStatuses）" },
          owner_name: { type: "string" },
          summary: { type: "string" },
          body_md: { type: "string" },
          tags: { type: "array", items: { type: "string" } },
          payload: {
            type: "object",
            description: "严格遵循蓝图 data_schema.fields 的自定义业务字段字典",
          },
          change_summary: { type: "string" },
        },
        required: ["node_id", "title", "change_summary"],
      },
      execute: async (_id, params: any) => {
        const projectId = await getProjectIdBySlug(ctx.slug);
        if (!projectId) return textResult("项目不存在", {}, true);
        const topology = await readTopology(ctx.slug);
        const node = topology.nodes.find((n) => n.id === params.node_id);
        const bp = node ? await getBlueprintByType(node.type) : null;

        const { record, warnings } = await upsertNodeRecord(
          projectId,
          params.node_id,
          {
            id: params.id,
            recordKind: params.record_kind,
            groupKey: params.group_key,
            title: params.title,
            status: params.status,
            ownerName: params.owner_name,
            summary: params.summary,
            bodyMd: params.body_md,
            tags: params.tags,
            payload: params.payload,
          },
          bp
        );

        await emitMutation(
          ctx,
          "upsert_node_record",
          params.change_summary,
          ["topology"],
          [`record:${params.node_id}:${record.id}`],
          {},
          [params.node_id, record.id]
        );

        const warnText = warnings.length ? `\n契约提醒：${warnings.join("；")}` : "";
        return textResult(
          `已写入 PostgreSQL 记录「${record.title}」(${record.id}) 至节点 ${params.node_id}。${warnText}`,
          { boardsAffected: ["topology"], recordId: record.id }
        );
      },
    },
    {
      name: "batch_upsert_node_records",
      label: "批量按蓝图契约填充组件数据到 PostgreSQL",
      description:
        "一次性向自定义分子组件节点批量写入多条结构化记录（如新建「上线门禁」后一次性填充 5-8 条发版检查项），自动按蓝图 data_schema 校验。",
      parameters: {
        type: "object",
        properties: {
          node_id: { type: "string" },
          records: {
            type: "array",
            items: {
              type: "object",
              properties: {
                id: { type: "string" },
                record_kind: { type: "string" },
                group_key: { type: "string" },
                title: { type: "string" },
                status: { type: "string" },
                owner_name: { type: "string" },
                summary: { type: "string" },
                body_md: { type: "string" },
                tags: { type: "array", items: { type: "string" } },
                payload: { type: "object" },
              },
              required: ["title"],
            },
          },
          change_summary: { type: "string" },
        },
        required: ["node_id", "records", "change_summary"],
      },
      execute: async (_id, params: { node_id: string; records: any[]; change_summary: string }) => {
        const projectId = await getProjectIdBySlug(ctx.slug);
        if (!projectId) return textResult("项目不存在", {}, true);
        const topology = await readTopology(ctx.slug);
        const node = topology.nodes.find((n) => n.id === params.node_id);
        const bp = node ? await getBlueprintByType(node.type) : null;

        const savedIds: string[] = [];
        const allWarnings: string[] = [];
        for (let i = 0; i < (params.records || []).length; i++) {
          const item = params.records[i];
          const { record, warnings } = await upsertNodeRecord(
            projectId,
            params.node_id,
            {
              id: item.id,
              recordKind: item.record_kind,
              groupKey: item.group_key,
              title: item.title,
              status: item.status,
              ownerName: item.owner_name,
              summary: item.summary,
              bodyMd: item.body_md,
              tags: item.tags,
              payload: item.payload,
              ord: i,
            },
            bp
          );
          savedIds.push(record.id);
          if (warnings.length) allWarnings.push(`[${item.title}] ${warnings.join("；")}`);
        }

        await emitMutation(
          ctx,
          "batch_upsert_node_records",
          params.change_summary,
          ["topology"],
          savedIds.map((id) => `record:${params.node_id}:${id}`),
          {},
          [params.node_id, ...savedIds]
        );

        return textResult(
          `已批量写入 ${savedIds.length} 条结构化记录到 PostgreSQL（节点 ${params.node_id}）。${
            allWarnings.length ? `\n契约提醒：${allWarnings.slice(0, 4).join(" | ")}` : ""
          }`,
          { boardsAffected: ["topology"], count: savedIds.length }
        );
      },
    },
    {
      name: "apply_blueprint_to_current_canvas",
      label: "切换当前画布使用的展示组件蓝图",
      description:
        "当用户在某个画布内部（如「悬浮任务空间」node-tasks 或任意组件画布）要求「把当前页面/这里的全部组件变成某蓝图（如 feishu_issue 飞书问题）的悬浮展示」时，直接调用本工具！它会把当前画布节点（node_id）的渲染蓝图绑定为目标 blueprint_id（传空字符串可恢复默认视图），并可一次性把转换后的结构化记录写入当前节点的 PostgreSQL node_records，绝不新建冗余节点也不碰其他无关画布。",
      parameters: {
        type: "object",
        properties: {
          node_id: {
            type: "string",
            description: "当前所在画布对应的节点 ID（例如 node-tasks / node-prd / node-release_gate）",
          },
          blueprint_id: {
            type: "string",
            description: "要切换成的目标组件蓝图 ID（如 feishu_issue）；传空字符串表示恢复默认内置视图",
          },
          records: {
            type: "array",
            description: "可选：按目标蓝图 data_schema 转换好的结构化记录数组，将原子写入当前节点的 PostgreSQL node_records",
            items: {
              type: "object",
              properties: {
                id: { type: "string" },
                record_kind: { type: "string" },
                group_key: { type: "string" },
                title: { type: "string" },
                status: { type: "string" },
                owner_name: { type: "string" },
                summary: { type: "string" },
                body_md: { type: "string" },
                tags: { type: "array", items: { type: "string" } },
                payload: { type: "object" },
              },
              required: ["title"],
            },
          },
          change_summary: { type: "string" },
        },
        required: ["node_id", "blueprint_id", "change_summary"],
      },
      execute: async (
        _id,
        params: {
          node_id: string;
          blueprint_id: string;
          records?: any[];
          change_summary: string;
        }
      ) => {
        const projectId = await getProjectIdBySlug(ctx.slug);
        if (!projectId) return textResult("项目不存在", {}, true);

        const topology = await readTopology(ctx.slug);
        const before = JSON.stringify(topology);
        const idx = topology.nodes.findIndex((n) => n.id === params.node_id);
        if (idx < 0) {
          return textResult(`未找到当前画布节点 ${params.node_id}`, {}, true);
        }

        const targetBpId = String(params.blueprint_id || "").trim();
        let targetBp = null;
        if (targetBpId) {
          targetBp = await getBlueprintByType(targetBpId);
          if (!targetBp) {
            return textResult(`未找到名为「${targetBpId}」的组件蓝图，请先调用 list_supported_node_types 核对蓝图 ID。`, {}, true);
          }
        }

        const node = topology.nodes[idx];
        const nextConfig = { ...(node.config || {}) };
        if (targetBp) {
          nextConfig.displayBlueprintId = targetBp.id;
        } else {
          delete nextConfig.displayBlueprintId;
        }
        topology.nodes[idx] = {
          ...node,
          config: nextConfig,
        };
        await writeTopology(ctx.slug, topology);

        let writtenCount = 0;
        if (Array.isArray(params.records) && params.records.length > 0) {
          await deleteAllRecordsForNode(projectId, node.id);
          for (let i = 0; i < params.records.length; i++) {
            const item = params.records[i];
            await upsertNodeRecord(
              projectId,
              node.id,
              {
                id: item.id,
                recordKind: item.record_kind,
                groupKey: item.group_key,
                title: item.title,
                status: item.status,
                ownerName: item.owner_name,
                summary: item.summary,
                bodyMd: item.body_md,
                tags: item.tags,
                payload: item.payload,
                ord: i,
              },
              targetBp
            );
            writtenCount++;
          }
        }

        const affectedBoards: BoardId[] =
          node.type === "tasks"
            ? ["tasks", "topology"]
            : node.type === "prd"
            ? ["prd", "topology"]
            : node.type === "architecture"
            ? ["architecture", "topology"]
            : node.type === "mailbox"
            ? ["mailbox", "topology"]
            : ["topology"];

        await emitMutation(
          ctx,
          "apply_blueprint_to_current_canvas",
          params.change_summary,
          affectedBoards,
          [`node:${node.id}`],
          { topology: before },
          [node.id]
        );

        return textResult(
          targetBp
            ? `已将当前画布「${node.title}」(${node.id}) 切换为蓝图「${targetBp.name}」(${targetBp.id}) 的自由空间渲染视图${
                writtenCount > 0 ? `，并将 ${writtenCount} 条记录按契约写入 PostgreSQL node_records` : ""
              }。`
            : `已将画布「${node.title}」(${node.id}) 恢复为默认内置视图。`,
          { boardsAffected: affectedBoards, nodeId: node.id, displayBlueprintId: targetBp?.id || null }
        );
      },
    },
    {
      name: "read_dag_subtree",
      label: "探索多层 DAG 空间结构与下级画布",
      description:
        "从全局视角查看整个多层 DAG 配置（或指定 parent_node_id 下的全部子画布节点、连线与记录数量），用于判断是否需要继续下钻或级联优化下层页面。",
      parameters: {
        type: "object",
        properties: {
          parent_node_id: {
            type: "string",
            description: "留空查看整棵多层 DAG；传入某节点 ID 查看该节点内部的下级 DAG 子图",
          },
        },
      },
      execute: async (_id, params: { parent_node_id?: string }) => {
        const topology = await readTopology(ctx.slug);
        const allNodes = [...topology.nodes, ...(topology.childNodes || [])];
        const allEdges = [...topology.edges, ...(topology.childEdges || [])];
        if (params?.parent_node_id) {
          const children = allNodes.filter((n) => n.parentNodeId === params.parent_node_id);
          const edges = allEdges.filter((e) => e.parentNodeId === params.parent_node_id);
          return textResult(JSON.stringify({ parentNodeId: params.parent_node_id, children, edges }, null, 2));
        }
        return textResult(
          JSON.stringify(
            {
              rootNodes: topology.nodes,
              rootEdges: topology.edges,
              nestedNodes: topology.childNodes || [],
              nestedEdges: topology.childEdges || [],
            },
            null,
            2
          )
        );
      },
    },
    {
      name: "upsert_dag_child_node",
      label: "在当前画布下挂接或更新下级 DAG 子页面节点",
      description:
        "在指定父画布节点（parent_node_id）内部创建或更新一个下一层 DAG 节点（落库 PostgreSQL canvas_nodes，支持任意多层嵌套与双击下钻）。",
      parameters: {
        type: "object",
        properties: {
          parent_node_id: { type: "string", description: "所属父画布节点 ID（例如当前画布 node-tasks / node-release_gate）" },
          id: { type: "string", description: "子节点 ID（留空自动生成）" },
          type: { type: "string", description: "已注册组件蓝图 ID（如 feishu_issue / release_gate / task_card 等）" },
          title: { type: "string" },
          subtitle: { type: "string" },
          x: { type: "number" },
          y: { type: "number" },
          config: { type: "object" },
          change_summary: { type: "string" },
        },
        required: ["parent_node_id", "type", "title", "change_summary"],
      },
      execute: async (
        _id,
        params: {
          parent_node_id: string;
          id?: string;
          type: string;
          title: string;
          subtitle?: string;
          x?: number;
          y?: number;
          config?: Record<string, any>;
          change_summary: string;
        }
      ) => {
        const bp = await getBlueprintByType(params.type);
        if (!bp) {
          return textResult(`未找到已注册蓝图「${params.type}」，禁止创建未注册节点。`, {}, true);
        }
        const topology = await readTopology(ctx.slug);
        const siblings = (topology.childNodes || []).filter(
          (n) => n.parentNodeId === params.parent_node_id
        );
        const nodeId =
          params.id?.trim() ||
          `sub-${bp.id}-${Date.now().toString(36).slice(-4)}`;
        const col = siblings.length % 3;
        const row = Math.floor(siblings.length / 3);
        const saved = await upsertDagNode(ctx.slug, {
          id: nodeId,
          parentNodeId: params.parent_node_id,
          type: bp.id,
          title: params.title.trim(),
          subtitle: params.subtitle?.trim() || bp.name,
          accent: bp.defaultAccent,
          position: {
            x: params.x ?? 40 + col * 340,
            y: params.y ?? 40 + row * 280,
          },
          size: bp.defaultSize || { w: 264, h: 176 },
          config: params.config || {},
        });
        await autoLayoutProjectCanvas(ctx.slug, {
          parentNodeId: params.parent_node_id,
          force: true,
        });
        await emitMutation(
          ctx,
          "upsert_dag_child_node",
          params.change_summary,
          ["topology"],
          [`dag:${params.parent_node_id}:${saved.id}`],
          {},
          [params.parent_node_id, saved.id]
        );
        return textResult(
          `已在父画布 ${params.parent_node_id} 下挂载子画布节点「${saved.title}」(${saved.id}, blueprint=${bp.id})，已写入 PostgreSQL 多层 DAG。`,
          { boardsAffected: ["topology"], nodeId: saved.id, parentNodeId: params.parent_node_id }
        );
      },
    },
    {
      name: "upsert_dag_child_edge",
      label: "在子画布层连接两个下级 DAG 节点",
      description: "在指定 parent_node_id 画布内建立两个子节点间的数据流连线。",
      parameters: {
        type: "object",
        properties: {
          parent_node_id: { type: "string" },
          from: { type: "string" },
          to: { type: "string" },
          label: { type: "string" },
          kind: { type: "string", enum: ["flow", "sync", "event", "feedback", "webhook"] },
          dashed: { type: "boolean" },
        },
        required: ["parent_node_id", "from", "to", "label"],
      },
      execute: async (_id, params: any) => {
        const edgeId = `subedge-${params.from}-${params.to}`;
        await upsertDagEdge(ctx.slug, {
          id: edgeId,
          parentNodeId: params.parent_node_id,
          from: params.from,
          to: params.to,
          label: params.label,
          kind: params.kind || "flow",
          dashed: Boolean(params.dashed),
        });
        await autoLayoutProjectCanvas(ctx.slug, {
          parentNodeId: params.parent_node_id,
          force: true,
        });
        await emitMutation(
          ctx,
          "upsert_dag_child_edge",
          `连接子画布节点 ${params.from} → ${params.to}`,
          ["topology"],
          [`dag_edge:${edgeId}`],
          {},
          [params.parent_node_id]
        );
        return textResult(`已建立子画布连线 ${params.from} → ${params.to}。`, {
          boardsAffected: ["topology"],
        });
      },
    },
    {
      name: "remove_dag_child_node",
      label: "删除下级 DAG 子节点及其子树",
      description: "从 PostgreSQL 递归删除指定下级 DAG 节点及其后代节点。",
      parameters: {
        type: "object",
        properties: {
          node_id: { type: "string" },
          change_summary: { type: "string" },
        },
        required: ["node_id", "change_summary"],
      },
      execute: async (_id, params: { node_id: string; change_summary: string }) => {
        const existing = await getDagNodeById(ctx.slug, params.node_id);
        await deleteDagNodeAndSubtree(ctx.slug, params.node_id);
        if (existing?.parentNodeId) {
          await autoLayoutProjectCanvas(ctx.slug, {
            parentNodeId: existing.parentNodeId,
            force: true,
          });
        }
        await emitMutation(
          ctx,
          "remove_dag_child_node",
          params.change_summary,
          ["topology"],
          [`dag:${params.node_id}`],
          {},
          [params.node_id]
        );
        return textResult(`已移除下级 DAG 节点 ${params.node_id} 及其子树。`, {
          boardsAffected: ["topology"],
        });
      },
    },
    {
      name: "delete_node_record",
      label: "删除自定义组件单条记录",
      description: "从 PostgreSQL 删除自定义分子节点的指定记录。",
      parameters: {
        type: "object",
        properties: {
          node_id: { type: "string" },
          record_id: { type: "string" },
          change_summary: { type: "string" },
        },
        required: ["node_id", "record_id", "change_summary"],
      },
      execute: async (_id, params: { node_id: string; record_id: string; change_summary: string }) => {
        const projectId = await getProjectIdBySlug(ctx.slug);
        if (!projectId) return textResult("项目不存在", {}, true);
        await deleteNodeRecord(projectId, params.node_id, params.record_id);
        await emitMutation(
          ctx,
          "delete_node_record",
          params.change_summary,
          ["topology"],
          [`record:${params.node_id}:${params.record_id}`],
          {},
          [params.node_id]
        );
        return textResult(`已删除记录 ${params.record_id}。`, { boardsAffected: ["topology"] });
      },
    },
    // Backward-compatible alias for mutate_molecule_node_data
    {
      name: "mutate_molecule_node_data",
      label: "写入自定义分子节点内容（兼容入口）",
      description: "向自定义分子组件写入卡片条目、文档正文或事件流（自动落库 PostgreSQL node_records）。",
      parameters: {
        type: "object",
        properties: {
          node_id: { type: "string" },
          action: {
            type: "string",
            enum: ["upsert_item", "delete_item", "set_markdown", "append_stream"],
          },
          item: { type: "object" },
          item_id: { type: "string" },
          markdown: { type: "string" },
          stream_entry: { type: "object" },
          change_summary: { type: "string" },
        },
        required: ["node_id", "action", "change_summary"],
      },
      execute: async (_id, params: any) => {
        const projectId = await getProjectIdBySlug(ctx.slug);
        if (!projectId) return textResult("项目不存在", {}, true);
        const topology = await readTopology(ctx.slug);
        const node = topology.nodes.find((n) => n.id === params.node_id);
        const bp = node ? await getBlueprintByType(node.type) : null;

        if (params.action === "delete_item" && params.item_id) {
          await deleteNodeRecord(projectId, params.node_id, params.item_id);
        } else if (params.action === "set_markdown") {
          await upsertNodeRecord(
            projectId,
            params.node_id,
            {
              id: `${params.node_id}::markdown`,
              recordKind: "kv",
              groupKey: "document",
              title: node?.title || "文档内容",
              bodyMd: String(params.markdown || ""),
            },
            bp
          );
        } else if (params.action === "append_stream" && params.stream_entry) {
          await upsertNodeRecord(
            projectId,
            params.node_id,
            {
              recordKind: "event",
              groupKey: params.stream_entry.tag || "动态",
              title: params.stream_entry.title || "新动态",
              ownerName: params.stream_entry.author || ctx.actorName,
              bodyMd: params.stream_entry.body || "",
              summary: String(params.stream_entry.body || "").slice(0, 120),
            },
            bp
          );
        } else if (params.item) {
          await upsertNodeRecord(
            projectId,
            params.node_id,
            {
              id: params.item.id,
              recordKind: "card",
              groupKey: params.item.group || params.item.status || "待处理",
              title: params.item.title || "新条目",
              status: params.item.status || "open",
              ownerName: params.item.owner,
              summary: params.item.summary || "",
              bodyMd: params.item.body || "",
              tags: params.item.tags || [],
              payload: params.item.fields || {},
            },
            bp
          );
        }

        await emitMutation(
          ctx,
          "mutate_molecule_node_data",
          params.change_summary,
          ["topology"],
          [`node:${params.node_id}`],
          {},
          [params.node_id]
        );
        return textResult(`已更新节点 ${params.node_id} 数据：${params.change_summary}`, {
          boardsAffected: ["topology"],
        });
      },
    },

    // ======================== 6. ARCHITECTURE & CONTRACTS ========================
    {
      name: "read_architecture",
      label: "读取领域架构图",
      description: "读取当前系统的领域架构与内部子模块拓扑。",
      parameters: { type: "object", properties: {} },
      execute: async () => {
        const arch = await readArchitecture(ctx.slug);
        return textResult(JSON.stringify(arch, null, 2));
      },
    },
    {
      name: "save_architecture",
      label: "保存全局领域架构图",
      description: "完整写入系统的领域划分与跨领域契约连线到 PostgreSQL。",
      parameters: {
        type: "object",
        properties: {
          summary: { type: "string" },
          domains: { type: "array", items: { type: "object" } },
          edges: { type: "array", items: { type: "object" } },
          change_summary: { type: "string" },
        },
        required: ["summary", "domains", "edges", "change_summary"],
      },
      execute: async (_id, params: any) => {
        const prev = await readArchitecture(ctx.slug);
        const edges: ArchitectureEdge[] = (params.edges || []).map((e: any, idx: number) => ({
          id: e.id || `edge-${idx + 1}`,
          from: e.from,
          to: e.to,
          kind: (e.kind || "api") as EdgeKind,
          label: e.label || "",
          contract_ref: e.contract_ref,
        }));
        const domains: ArchitectureDomain[] = autoPositionDomains(
          (params.domains || []).map((d: any, idx: number) => ({
            id: d.id || `domain-${sanitizeSlug(d.name || `d${idx + 1}`)}`,
            name: d.name || `领域 ${idx + 1}`,
            layer: d.layer || "domain",
            color_token: d.color_token || DOMAIN_COLORS[idx % DOMAIN_COLORS.length],
            owner: d.owner || "待定",
            responsibility: d.responsibility || "",
            code_roots: Array.isArray(d.code_roots) ? d.code_roots : [],
            prd_refs: Array.isArray(d.prd_refs) ? d.prd_refs : [],
            position: d.position || { x: 0, y: 0 },
            components: d.components,
            internal_edges: d.internal_edges,
          })),
          edges
        );
        const saved = await writeArchitecture(ctx.slug, {
          version: prev.version,
          updated_at: new Date().toISOString(),
          summary: params.summary,
          domains,
          edges,
        });
        await emitMutation(
          ctx,
          "save_architecture",
          params.change_summary,
          ["architecture"],
          ["architecture"],
          { architecture: JSON.stringify(prev) },
          domains.map((d) => d.id)
        );
        return textResult(
          `已保存领域架构图 v${saved.version}（${domains.length} 个领域，${edges.length} 条连线）。`,
          { boardsAffected: ["architecture"] }
        );
      },
    },
    {
      name: "upsert_domain",
      label: "新增或更新单个业务领域",
      description: "向架构空间新增或更新单个领域节点。",
      parameters: {
        type: "object",
        properties: {
          id: { type: "string" },
          name: { type: "string" },
          layer: { type: "string", enum: ["experience", "orchestration", "domain", "foundation"] },
          owner: { type: "string" },
          responsibility: { type: "string" },
          code_roots: { type: "array", items: { type: "string" } },
          prd_refs: { type: "array", items: { type: "string" } },
          change_summary: { type: "string" },
        },
        required: ["name", "responsibility", "change_summary"],
      },
      execute: async (_id, params: any) => {
        const arch = await readArchitecture(ctx.slug);
        const before = JSON.stringify(arch);
        const id = params.id || `domain-${sanitizeSlug(params.name)}`;
        const idx = arch.domains.findIndex((d) => d.id === id);
        const nextDomain: ArchitectureDomain = {
          ...(idx >= 0 ? arch.domains[idx] : {}),
          id,
          name: params.name,
          layer: params.layer || (idx >= 0 ? arch.domains[idx].layer : "domain"),
          color_token:
            idx >= 0 ? arch.domains[idx].color_token : DOMAIN_COLORS[arch.domains.length % DOMAIN_COLORS.length],
          owner: params.owner || (idx >= 0 ? arch.domains[idx].owner : "待定"),
          responsibility: params.responsibility,
          code_roots: params.code_roots || (idx >= 0 ? arch.domains[idx].code_roots : []),
          prd_refs: params.prd_refs || (idx >= 0 ? arch.domains[idx].prd_refs : []),
          position: idx >= 0 ? arch.domains[idx].position : { x: 0, y: 0 },
        };
        if (idx >= 0) arch.domains[idx] = nextDomain;
        else arch.domains.push(nextDomain);
        arch.domains = autoPositionDomains(arch.domains, arch.edges);
        await writeArchitecture(ctx.slug, arch);
        await emitMutation(
          ctx,
          "upsert_domain",
          params.change_summary,
          ["architecture"],
          [`domain:${id}`],
          { architecture: before },
          [id]
        );
        return textResult(`已保存领域「${nextDomain.name}」(${id})。`, {
          boardsAffected: ["architecture"],
        });
      },
    },
    {
      name: "save_domain_detail",
      label: "细化领域内部子模块与支撑任务",
      description: "保存单个架构领域内部的子模块拓扑、代码路径与支撑任务关系。",
      parameters: {
        type: "object",
        properties: {
          domain_id: { type: "string" },
          components: { type: "array", items: { type: "object" } },
          internal_edges: { type: "array", items: { type: "object" } },
          change_summary: { type: "string" },
        },
        required: ["domain_id", "components", "change_summary"],
      },
      execute: async (_id, params: any) => {
        const arch = await readArchitecture(ctx.slug);
        const before = JSON.stringify(arch);
        const target = arch.domains.find((d) => d.id === params.domain_id);
        if (!target) return textResult(`未找到领域 ${params.domain_id}`, {}, true);

        const components: ArchitectureComponent[] = (params.components || []).map((c: any, i: number) => ({
          id: c.id || `comp-${sanitizeSlug(c.name || `c${i + 1}`)}`,
          name: c.name || `模块 ${i + 1}`,
          kind: (c.kind || "service") as ComponentKind,
          responsibility: c.responsibility || "",
          code_paths: Array.isArray(c.code_paths) ? c.code_paths : [],
          supporting_task_ids: Array.isArray(c.supporting_task_ids) ? c.supporting_task_ids : [],
          position: c.position || { x: 80 + (i % 3) * 340, y: 90 + Math.floor(i / 3) * 210 },
        }));
        target.components = components;
        if (Array.isArray(params.internal_edges)) {
          target.internal_edges = params.internal_edges.map((e: any, i: number) => ({
            id: e.id || `ie-${params.domain_id}-${i + 1}`,
            from: e.from,
            to: e.to,
            kind: (e.kind || "api") as EdgeKind,
            label: e.label || "",
          }));
        }
        await writeArchitecture(ctx.slug, arch);
        await autoLayoutProjectCanvas(ctx.slug, { parentNodeId: params.domain_id, force: true });
        await emitMutation(
          ctx,
          "save_domain_detail",
          params.change_summary,
          ["architecture"],
          [`domain:${params.domain_id}`],
          { architecture: before },
          [params.domain_id, ...components.map((c) => c.id)]
        );
        return textResult(
          `已更新领域「${target.name}」内部拓扑（${components.length} 个子模块）。`,
          { boardsAffected: ["architecture"] }
        );
      },
    },
    {
      name: "upsert_edge",
      label: "新增或更新领域间连线",
      description: "在架构图中连接两个业务领域。",
      parameters: {
        type: "object",
        properties: {
          from: { type: "string" },
          to: { type: "string" },
          kind: { type: "string", enum: ["api", "event", "data", "shared"] },
          label: { type: "string" },
          contract_ref: { type: "string" },
          change_summary: { type: "string" },
        },
        required: ["from", "to", "label", "change_summary"],
      },
      execute: async (_id, params: any) => {
        const arch = await readArchitecture(ctx.slug);
        const before = JSON.stringify(arch);
        const id = `edge-${params.from}-${params.to}`;
        const edge: ArchitectureEdge = {
          id,
          from: params.from,
          to: params.to,
          kind: params.kind || "api",
          label: params.label,
          contract_ref: params.contract_ref,
        };
        const idx = arch.edges.findIndex((e) => e.from === params.from && e.to === params.to);
        if (idx >= 0) arch.edges[idx] = edge;
        else arch.edges.push(edge);
        await writeArchitecture(ctx.slug, arch);
        await emitMutation(
          ctx,
          "upsert_edge",
          params.change_summary,
          ["architecture"],
          [`edge:${id}`],
          { architecture: before },
          [params.from, params.to]
        );
        return textResult(`已保存领域连线 ${params.from} → ${params.to}。`, {
          boardsAffected: ["architecture"],
        });
      },
    },
    {
      name: "remove_domain",
      label: "移除空业务领域",
      description: "移除没有未完成任务的架构领域。",
      parameters: {
        type: "object",
        properties: { domain_id: { type: "string" }, change_summary: { type: "string" } },
        required: ["domain_id", "change_summary"],
      },
      execute: async (_id, params: { domain_id: string; change_summary: string }) => {
        const arch = await readArchitecture(ctx.slug);
        const before = JSON.stringify(arch);
        arch.domains = arch.domains.filter((d) => d.id !== params.domain_id);
        arch.edges = arch.edges.filter((e) => e.from !== params.domain_id && e.to !== params.domain_id);
        await writeArchitecture(ctx.slug, arch);
        await emitMutation(
          ctx,
          "remove_domain",
          params.change_summary,
          ["architecture"],
          [`domain:${params.domain_id}`],
          { architecture: before },
          [params.domain_id]
        );
        return textResult(`已移除领域 ${params.domain_id}。`, { boardsAffected: ["architecture"] });
      },
    },
    {
      name: "read_contracts",
      label: "读取共享接口契约",
      description: "读取当前跨领域共享接口与事件契约文档。",
      parameters: { type: "object", properties: {} },
      execute: async () => textResult((await readContracts(ctx.slug)) || "(暂无契约)"),
    },
    {
      name: "save_contracts",
      label: "更新共享接口契约",
      description: "保存跨领域公共接口与数据契约到 PostgreSQL。",
      parameters: {
        type: "object",
        properties: { content: { type: "string" }, change_summary: { type: "string" } },
        required: ["content", "change_summary"],
      },
      execute: async (_id, params: { content: string; change_summary: string }) => {
        const prev = await readContracts(ctx.slug);
        await writeContracts(ctx.slug, params.content);
        await emitMutation(
          ctx,
          "save_contracts",
          params.change_summary,
          ["mailbox", "architecture"],
          ["contracts"],
          { contracts: prev },
          ["mailbox"]
        );
        return textResult(`已保存共享契约：${params.change_summary}`, {
          boardsAffected: ["mailbox"],
        });
      },
    },

    // ======================== 7. TASKS & CONFLICT RADAR ========================
    {
      name: "list_tasks",
      label: "查看全部悬浮任务卡",
      description: "列出 PostgreSQL 中全部任务卡与路径边界。",
      parameters: { type: "object", properties: {} },
      execute: async () => {
        const tasks = await listTasks(ctx.slug);
        return textResult(
          tasks
            .map(
              (t) =>
                `- **${t.id}** [${t.status}] (${t.assignee} · Wave ${t.wave} · ${t.domain_id}) ${t.handwritten_summary} | owned:[${t.owned_paths.join(", ")}]`
            )
            .join("\n") || "(暂无任务)"
        );
      },
    },
    {
      name: "read_task",
      label: "读取单张任务卡",
      description: "读取指定任务卡完整边界与验收标准。",
      parameters: {
        type: "object",
        properties: { task_id: { type: "string" } },
        required: ["task_id"],
      },
      execute: async (_id, params: { task_id: string }) => {
        const t = await readTask(ctx.slug, params.task_id);
        return t ? textResult(JSON.stringify(t, null, 2)) : textResult(`未找到任务 ${params.task_id}`, {}, true);
      },
    },
    {
      name: "create_task_memo",
      label: "创建悬浮任务卡",
      description: "创建新的无冲突悬浮任务卡并写入 PostgreSQL tasks 表。",
      parameters: {
        type: "object",
        properties: {
          handwritten_summary: { type: "string" },
          assignee: { type: "string" },
          status: { type: "string", enum: ["backlog", "ready", "in_progress", "review_or_blocked", "done"] },
          domain_id: { type: "string" },
          wave: { type: "number" },
          prd_refs: { type: "array", items: { type: "string" } },
          depends_on: { type: "array", items: { type: "string" } },
          blocks: { type: "array", items: { type: "string" } },
          owned_paths: { type: "array", items: { type: "string" } },
          shared_touchpoints: { type: "array", items: { type: "string" } },
          out_of_scope: { type: "array", items: { type: "string" } },
          contract_refs: { type: "array", items: { type: "string" } },
          body: { type: "string" },
        },
        required: ["handwritten_summary", "assignee", "body"],
      },
      execute: async (_id, params: any) => {
        const existing = await listTasks(ctx.slug);
        const id = await nextTaskId(ctx.slug);
        const deps = Array.isArray(params.depends_on) ? params.depends_on : [];
        if (hasDependencyCycle(existing, id, deps)) {
          return textResult("检测到任务依赖闭环，拒绝创建。", {}, true);
        }
        const memo: TaskMemo = {
          id,
          handwritten_summary: String(params.handwritten_summary).trim().slice(0, 48),
          assignee: String(params.assignee || "待认领").trim(),
          status: (params.status || "backlog") as TaskStatus,
          domain_id: params.domain_id || "general",
          wave: Number(params.wave || 1),
          prd_refs: params.prd_refs || [],
          depends_on: deps,
          blocks: params.blocks || [],
          owned_paths: params.owned_paths || [],
          shared_touchpoints: params.shared_touchpoints || [],
          out_of_scope: params.out_of_scope || [],
          contract_refs: params.contract_refs || [],
          body: String(params.body || "").trim(),
          fileName: `${id}.md`,
          updated_at: new Date().toISOString(),
        };
        await writeTaskMemo(ctx.slug, memo);
        await emitMutation(
          ctx,
          "create_task_memo",
          `新增任务 ${id}「${memo.handwritten_summary}」`,
          ["tasks"],
          [`task:${id}`],
          { [`task:${id}`]: null },
          [id]
        );
        return textResult(`已创建任务卡 ${id}（负责人：${memo.assignee}，状态：${memo.status}）。`, {
          boardsAffected: ["tasks"],
          taskId: id,
        });
      },
    },
    {
      name: "update_task_memo",
      label: "更新悬浮任务卡",
      description: "更新任务卡标题、负责人、状态、边界或验收标准并落库 PostgreSQL。",
      parameters: {
        type: "object",
        properties: {
          task_id: { type: "string" },
          handwritten_summary: { type: "string" },
          assignee: { type: "string" },
          status: { type: "string", enum: ["backlog", "ready", "in_progress", "review_or_blocked", "done"] },
          domain_id: { type: "string" },
          wave: { type: "number" },
          depends_on: { type: "array", items: { type: "string" } },
          blocks: { type: "array", items: { type: "string" } },
          owned_paths: { type: "array", items: { type: "string" } },
          shared_touchpoints: { type: "array", items: { type: "string" } },
          out_of_scope: { type: "array", items: { type: "string" } },
          body: { type: "string" },
          change_summary: { type: "string" },
        },
        required: ["task_id", "change_summary"],
      },
      execute: async (_id, params: any) => {
        const prev = await readTask(ctx.slug, params.task_id);
        if (!prev) return textResult(`未找到任务 ${params.task_id}`, {}, true);
        const next: TaskMemo = {
          ...prev,
          handwritten_summary: params.handwritten_summary ?? prev.handwritten_summary,
          assignee: params.assignee ?? prev.assignee,
          status: (params.status ?? prev.status) as TaskStatus,
          domain_id: params.domain_id ?? prev.domain_id,
          wave: params.wave ?? prev.wave,
          depends_on: params.depends_on ?? prev.depends_on,
          blocks: params.blocks ?? prev.blocks,
          owned_paths: params.owned_paths ?? prev.owned_paths,
          shared_touchpoints: params.shared_touchpoints ?? prev.shared_touchpoints,
          out_of_scope: params.out_of_scope ?? prev.out_of_scope,
          body: params.body ?? prev.body,
          updated_at: new Date().toISOString(),
        };
        await writeTaskMemo(ctx.slug, next);
        await emitMutation(
          ctx,
          "update_task_memo",
          params.change_summary,
          ["tasks"],
          [`task:${next.id}`],
          { [`task:${next.id}`]: JSON.stringify(prev) },
          [next.id]
        );
        return textResult(`已更新任务卡 ${next.id}：${params.change_summary}`, {
          boardsAffected: ["tasks"],
        });
      },
    },
    {
      name: "transition_task_status",
      label: "流转任务状态",
      description: "变更任务状态，完工时自动检查并解锁下游依赖任务。",
      parameters: {
        type: "object",
        properties: {
          task_id: { type: "string" },
          status: { type: "string", enum: ["backlog", "ready", "in_progress", "review_or_blocked", "done"] },
          note: { type: "string" },
        },
        required: ["task_id", "status"],
      },
      execute: async (_id, params: { task_id: string; status: TaskStatus; note?: string }) => {
        const prev = await readTask(ctx.slug, params.task_id);
        if (!prev) return textResult(`未找到任务 ${params.task_id}`, {}, true);
        const updated = await writeTaskMemo(ctx.slug, {
          ...prev,
          status: params.status,
          body: params.note ? `${prev.body}\n\n> [${new Date().toISOString().slice(0, 10)}] ${params.note}` : prev.body,
        });
        await emitMutation(
          ctx,
          "transition_task_status",
          `${updated.id} 状态变更为 ${params.status}`,
          ["tasks"],
          [`task:${updated.id}`],
          { [`task:${updated.id}`]: JSON.stringify(prev) },
          [updated.id]
        );
        return textResult(`已将 ${updated.id} 状态变更为 ${params.status}。`, {
          boardsAffected: ["tasks"],
        });
      },
    },
    {
      name: "delete_task_memo",
      label: "删除任务卡",
      description: "从 PostgreSQL 删除指定任务卡。",
      parameters: {
        type: "object",
        properties: { task_id: { type: "string" }, reason: { type: "string" } },
        required: ["task_id"],
      },
      execute: async (_id, params: { task_id: string; reason?: string }) => {
        const prev = await readTask(ctx.slug, params.task_id);
        if (!prev) return textResult(`未找到任务 ${params.task_id}`, {}, true);
        await deleteTaskMemo(ctx.slug, params.task_id);
        await emitMutation(
          ctx,
          "delete_task_memo",
          params.reason || `删除任务 ${params.task_id}`,
          ["tasks"],
          [`task:${prev.id}`],
          { [`task:${prev.id}`]: JSON.stringify(prev) },
          [prev.id]
        );
        return textResult(`已删除任务 ${prev.id}。`, { boardsAffected: ["tasks"] });
      },
    },
    {
      name: "detect_scope_conflicts",
      label: "运行代码路径冲突雷达",
      description: "扫描全部活跃任务的独占/共享代码路径，输出并行碰撞风险。",
      parameters: { type: "object", properties: {} },
      execute: async () => {
        const tasks = await listTasks(ctx.slug);
        const conflicts = detectScopeConflicts(tasks);
        return textResult(
          conflicts.length
            ? conflicts.map((c) => `- [${c.severity}] ${c.reason} (${c.overlappingPaths.join(", ")})`).join("\n")
            : "当前无代码路径碰撞风险。"
        );
      },
    },

    // ======================== 8. MAILBOX, MEMORY, SKILLS & PROJECT ========================
    {
      name: "list_mailbox",
      label: "查看协作信箱",
      description: "读取最近协作通知。",
      parameters: { type: "object", properties: {} },
      execute: async () => {
        const list = await listMailboxLetters(ctx.slug);
        return textResult(
          list.slice(0, 15).map((m) => `- [${m.kind}] → ${m.recipient}: ${m.title}`).join("\n") || "(信箱为空)"
        );
      },
    },
    {
      name: "send_mailbox_letter",
      label: "投递协作信件",
      description: "向指定成员或全体成员投递高信噪比变更通知并落库 PostgreSQL。",
      parameters: {
        type: "object",
        properties: {
          recipient: { type: "string" },
          kind: {
            type: "string",
            enum: ["task_ready", "contract_or_prd_delta", "scope_conflict", "handoff_note", "system_welcome"],
          },
          title: { type: "string" },
          summary: { type: "string" },
          body: { type: "string" },
          related_task_ids: { type: "array", items: { type: "string" } },
          related_domain_ids: { type: "array", items: { type: "string" } },
        },
        required: ["recipient", "kind", "title", "summary", "body"],
      },
      execute: async (_id, params: any) => {
        const letter = await appendMailboxLetter(ctx.slug, {
          recipient: params.recipient,
          kind: params.kind as MailboxLetterKind,
          title: params.title,
          summary: params.summary,
          body: params.body,
          relatedTaskIds: params.related_task_ids,
          relatedDomainIds: params.related_domain_ids,
        });
        await emitMutation(
          ctx,
          "send_mailbox_letter",
          `向 ${letter.recipient} 发送信件「${letter.title}」`,
          ["mailbox"],
          [`mailbox:${letter.id}`],
          {},
          ["mailbox"]
        );
        return textResult(`已向 ${letter.recipient} 投递信件「${letter.title}」。`, {
          boardsAffected: ["mailbox"],
        });
      },
    },
    {
      name: "read_memory",
      label: "读取项目长期记忆",
      description: "读取存储在 PostgreSQL 中的项目架构记忆。",
      parameters: { type: "object", properties: {} },
      execute: async () => textResult((await readMemoryHot(ctx.slug)) || "(暂无记忆)"),
    },
    {
      name: "append_memory",
      label: "沉淀项目长期记忆",
      description: "将重要架构决策与团队偏好写入 PostgreSQL moot_memory。",
      parameters: {
        type: "object",
        properties: { heading: { type: "string" }, note: { type: "string" } },
        required: ["heading", "note"],
      },
      execute: async (_id, params: { heading: string; note: string }) => {
        await appendMemoryNote(ctx.slug, params.heading, params.note);
        return textResult(`已记录长期记忆「${params.heading}」。`);
      },
    },
    {
      name: "list_skills",
      label: "查看架构师技能",
      description: "列出全部已挂载的架构师与协作技能。",
      parameters: { type: "object", properties: {} },
      execute: async () => {
        const skills = await listAllSkills();
        return textResult(skills.map((s) => `- \`${s.id}\`: ${s.purpose}`).join("\n"));
      },
    },
    {
      name: "read_skill",
      label: "读取架构师技能全文",
      description: "按 ID 读取指定架构师技能规程。",
      parameters: {
        type: "object",
        properties: { skill_id: { type: "string" } },
        required: ["skill_id"],
      },
      execute: async (_id, params: { skill_id: string }) => {
        const s = await getSkillById(params.skill_id);
        return s ? textResult(s.content) : textResult(`未找到技能 ${params.skill_id}`, {}, true);
      },
    },
    {
      name: "update_project_meta",
      label: "更新项目元信息",
      description: "修改项目名称、定位或技术栈。",
      parameters: {
        type: "object",
        properties: {
          name: { type: "string" },
          tagline: { type: "string" },
          tech_stack: { type: "array", items: { type: "string" } },
        },
      },
      execute: async (_id, params: any) => {
        const updated = await updateProjectMeta(ctx.slug, {
          name: params.name,
          tagline: params.tagline,
          techStack: params.tech_stack,
        });
        await emitMutation(ctx, "update_project_meta", `更新项目元信息「${updated.name}」`, ["topology"], ["project"], {});
        return textResult(`已更新项目元信息「${updated.name}」。`);
      },
    },
    {
      name: "undo_last_mutation",
      label: "撤销最近一次变更",
      description: "回滚最近一次可撤销的数据库写入。",
      parameters: { type: "object", properties: {} },
      execute: async () => {
        const res = await undoLastMutation(ctx.slug);
        if (!res.undone) return textResult("没有可撤销的变更记录。");
        sseHub.broadcast(ctx.slug, "board_mutated", {
          slug: ctx.slug,
          boards: res.undone.boardsAffected.length ? res.undone.boardsAffected : ["topology", "tasks"],
          tool: "undo_last_mutation",
          summary: `已撤销：${res.undone.summary}`,
          ts: Date.now(),
        });
        return textResult(`已撤销：${res.undone.summary}`);
      },
    },
    {
      name: "get_project_snapshot",
      label: "获取项目全局摘要",
      description: "读取当前项目的全局态势摘要。",
      parameters: { type: "object", properties: {} },
      execute: async () => {
        const snap = await loadProjectSnapshot(ctx.slug);
        if (!snap) return textResult("项目不存在", {}, true);
        return textResult(
          JSON.stringify(
            {
              project: snap.meta.name,
              nodes: snap.topology.nodes.map((n) => ({ id: n.id, type: n.type, title: n.title })),
              domainsCount: snap.architecture.domains.length,
              tasksCount: snap.tasks.length,
              conflictsCount: snap.conflicts.length,
              uploadsCount: snap.uploads.length,
            },
            null,
            2
          )
        );
      },
    },
  ];

  // Wrap every mutating tool with PostgreSQL distributed exclusive resource lock
  const inferToolLockKey = (toolName: string, params: any): string => {
    const slug = ctx.slug;
    if (
      toolName === "create_task_memo" ||
      toolName === "update_task_memo" ||
      toolName === "transition_task_status" ||
      toolName === "delete_task_memo"
    ) {
      const tid = String(params?.task_id || params?.id || "").trim();
      return tid ? normalizeResourceKey(slug, `task:${tid}`) : normalizeResourceKey(slug, "tasks");
    }
    if (
      toolName === "upsert_flow_node" ||
      toolName === "remove_flow_node" ||
      toolName === "upsert_flow_edge" ||
      toolName === "remove_flow_edge" ||
      toolName === "sync_connector_node"
    ) {
      return normalizeResourceKey(slug, "dag:root");
    }
    if (
      toolName === "upsert_dag_child_node" ||
      toolName === "upsert_dag_child_edge" ||
      toolName === "remove_dag_child_node"
    ) {
      const pid = String(params?.parent_node_id || "root").trim();
      return normalizeResourceKey(slug, `dag:${pid}`);
    }
    if (toolName === "integrate_document_node_into_dag") {
      return normalizeResourceKey(slug, "dag:all");
    }
    if (
      toolName === "save_architecture" ||
      toolName === "upsert_domain" ||
      toolName === "upsert_edge" ||
      toolName === "save_domain_detail" ||
      toolName === "remove_domain" ||
      toolName === "save_contracts"
    ) {
      return normalizeResourceKey(slug, "architecture");
    }
    if (toolName === "save_prd" || toolName === "upsert_document_section") {
      const nid = String(params?.node_id || "node-prd").trim();
      return normalizeResourceKey(slug, `document:${nid}`);
    }
    if (toolName === "send_mailbox_letter") {
      return normalizeResourceKey(slug, "mailbox");
    }
    if (toolName === "undo_last_mutation" || toolName === "update_project_meta") {
      return normalizeResourceKey(slug, "global");
    }
    const nid = String(params?.node_id || "root").trim();
    return normalizeResourceKey(slug, `dag:${nid}`);
  };

  return rawTools.map((tool) => {
    if (!WRITE_TOOL_NAMES.has(tool.name)) return tool;
    const origExecute = tool.execute;
    return {
      ...tool,
      execute: async (toolCallId: string, params: any, signal?: AbortSignal, onUpdate?: any) => {
        try {
          return await withExclusiveResourceLock(
            inferToolLockKey(tool.name, params),
            {
              userId: ctx.actorId || ctx.actorName,
              name: ctx.actorName,
              source: ctx.actorSource || "moot",
              leaseToken: ctx.leaseToken,
            },
            { reason: tool.label },
            () => origExecute(toolCallId, params, signal, onUpdate)
          );
        } catch (err: any) {
          if (isLockConflictError(err)) {
            return textResult(
              JSON.stringify(err.toHttpPayload(), null, 2),
              { code: "LOCK_CONFLICT", lock: err.conflictingLock },
              true
            );
          }
          throw err;
        }
      },
    };
  });
}
