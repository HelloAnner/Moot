import crypto from "node:crypto";
import { Agent, type AgentEvent, type AgentTool } from "@earendil-works/pi-agent-core";
import type { BoardId, ChatToolTrace, ChatTurnRecord, LockHolderSource } from "../types.js";
import {
  appendChatTurn,
  clearChatSession,
  listTasks,
  loadProjectSnapshot,
  readChatHistory,
  readMemoryHot,
  readSoul,
  upsertPersistentJob,
} from "../store/project-store.js";
import { listAllSkills } from "../store/skill-store.js";
import { listAllBlueprints } from "../nodes/registry.js";
import {
  captureDagSnapshot,
  finishConversationTrace,
  startConversationTrace,
  type DagSnapshotRecord,
  type TraceBlockedCallRecord,
  type TraceToolCallRecord,
} from "../store/trace-store.js";
import { sseHub } from "../sse/hub.js";
import { resolveMootModel } from "./model-resolver.js";
import { createMootTools, type MootToolContext } from "./tools.js";

export interface SpatialFocusContext {
  canvasKind?: string;
  canvasNodeId?: string;
  canvasTitle?: string;
  canvasDepth?: number;
  scopeType: string;
  scopeId?: string;
  scopeLabel?: string;
  breadcrumb?: string[];
  visibleItemIds?: string[];
}

export interface SendChatInput {
  slug: string;
  senderId: string;
  senderName: string;
  senderRole?: string;
  actorSource?: LockHolderSource;
  leaseToken?: string;
  text: string;
  activeBoard?: BoardId;
  focusedEntityId?: string;
  focusContext?: SpatialFocusContext;
  mode?: "auto" | "steer" | "followUp";
  sessionId?: string;
  allowGlobalDagOrchestration?: boolean;
  postJobHook?: (outcome: {
    succeeded: boolean;
    error?: string;
    mutatedEntityIds: string[];
  }) => Promise<void>;
}

export interface MootChatSyncOutcome {
  jobId: string;
  status: "completed" | "error";
  reply: string;
  error?: string;
  toolCalls: Array<{
    toolName: string;
    label: string;
    summary: string;
    isError: boolean;
    boardsAffected?: BoardId[];
  }>;
  mutatedBoards: BoardId[];
  mutatedEntityIds: string[];
}

type TestChatRunner = (input: SendChatInput) => Promise<MootChatSyncOutcome>;
let testChatRunner: TestChatRunner | null = null;

export function setMootChatTestRunnerForTests(runner: TestChatRunner | null): void {
  testChatRunner = runner;
}

export interface ActiveSpatialJob {
  jobId: string;
  slug: string;
  senderName: string;
  scopeType: string;
  scopeId?: string;
  scopeLabel: string;
  boards: BoardId[];
  entityIds: string[];
  startedAt: string;
}

export interface SendChatResponse {
  accepted: boolean;
  queued: boolean;
  job: ActiveSpatialJob;
  activeJobs: ActiveSpatialJob[];
}

type ExtraToolFactory = (ctx: MootToolContext) => AgentTool<any>[];

const extraToolFactories: ExtraToolFactory[] = [];

/** Allows registering custom Pi-Agent tools onto Moot dynamically. */
export function registerMootToolFactory(factory: ExtraToolFactory): void {
  extraToolFactories.push(factory);
}

// Active background mutation jobs per project (persists across client navigation / disconnects!)
const activeJobsByProject = new Map<string, Map<string, ActiveSpatialJob>>();
// Per-component serialization chains so edits on DIFFERENT components run concurrently,
// while rapid consecutive edits on the SAME component execute cleanly in order.
const targetChains = new Map<string, Promise<void>>();
// Keep handles to running agents only for explicit reset/abort
const runningAgents = new Map<string, Set<Agent>>();

export function listActiveJobs(slug: string): ActiveSpatialJob[] {
  const map = activeJobsByProject.get(slug);
  return map ? Array.from(map.values()) : [];
}

export function isMootBusy(slug: string): boolean {
  return listActiveJobs(slug).length > 0;
}

function registerJob(job: ActiveSpatialJob): ActiveSpatialJob[] {
  let map = activeJobsByProject.get(job.slug);
  if (!map) {
    map = new Map();
    activeJobsByProject.set(job.slug, map);
  }
  map.set(job.jobId, job);
  return Array.from(map.values());
}

function removeJob(slug: string, jobId: string): ActiveSpatialJob[] {
  const map = activeJobsByProject.get(slug);
  if (map) {
    map.delete(jobId);
    if (map.size === 0) activeJobsByProject.delete(slug);
  }
  return listActiveJobs(slug);
}

function inferToolBoards(toolName: string): BoardId[] {
  if (
    toolName.includes("flow_") ||
    toolName.includes("dag_") ||
    toolName === "integrate_document_node_into_dag" ||
    toolName.includes("connector") ||
    toolName.includes("topology") ||
    toolName.includes("molecule")
  ) {
    return ["topology"];
  }
  if (toolName.includes("prd")) return ["prd"];
  if (toolName.includes("architecture") || toolName.includes("domain") || toolName.includes("edge")) {
    return ["architecture"];
  }
  if (toolName.includes("task")) return ["tasks", "architecture"];
  if (toolName.includes("contract") || toolName.includes("mailbox")) return ["mailbox"];
  return [];
}

function extractEntityIdsFromArgs(args: any): string[] {
  if (!args || typeof args !== "object") return [];
  const ids: string[] = [];
  if (typeof args.node_id === "string") ids.push(args.node_id);
  if (typeof args.task_id === "string") ids.push(args.task_id);
  if (typeof args.domain_id === "string") ids.push(args.domain_id);
  if (typeof args.id === "string") ids.push(args.id);
  if (typeof args.from === "string") ids.push(args.from);
  if (typeof args.to === "string") ids.push(args.to);
  if (Array.isArray(args.domains)) {
    for (const d of args.domains) {
      if (d && typeof d.id === "string") ids.push(d.id);
    }
  }
  if (Array.isArray(args.components)) {
    for (const c of args.components) {
      if (c && typeof c.id === "string") ids.push(c.id);
    }
  }
  if (Array.isArray(args.edges)) {
    for (const e of args.edges) {
      if (e && typeof e.from === "string") ids.push(e.from);
      if (e && typeof e.to === "string") ids.push(e.to);
    }
  }
  return ids;
}

function inferInitialTargets(input: SendChatInput): {
  boards: BoardId[];
  entityIds: string[];
  targetKey: string;
  scopeType: string;
  scopeId?: string;
  scopeLabel: string;
} {
  const fc = input.focusContext;
  const scopeType = fc?.scopeType || (input.activeBoard === "prd" ? "prd" : input.activeBoard === "architecture" ? "architecture" : input.activeBoard === "mailbox" ? "mailbox" : "root");
  const scopeId = fc?.scopeId || input.focusedEntityId;
  const scopeLabel = fc?.scopeLabel || scopeId || "全局数据流";

  const boards = new Set<BoardId>();
  const entityIds = new Set<string>();

  if (scopeType === "prd") {
    boards.add("prd");
    entityIds.add("prd");
  } else if (
    scopeType === "document" ||
    scopeType === "bitbucket" ||
    scopeType === "molecule" ||
    scopeType === "molecule_item"
  ) {
    boards.add("topology");
    if (scopeId) entityIds.add(scopeId);
  } else if (scopeType === "architecture" || scopeType === "domain" || scopeType === "component") {
    boards.add("architecture");
    if (scopeId) entityIds.add(scopeId);
  } else if (scopeType === "tasks" || scopeType === "task") {
    boards.add("tasks");
    if (scopeId && scopeId !== "tasks") entityIds.add(scopeId);
  } else if (scopeType === "mailbox") {
    boards.add("mailbox");
    entityIds.add("mailbox");
  } else {
    // Root canvas: infer hints from natural language keywords so relevant stage(s) glow immediately
    const lower = input.text.toLowerCase();
    if (/bitbucket|仓库|代码库|节点|管线|连线|连接器/.test(lower)) boards.add("topology");
    if (/prd|需求|文档/.test(lower)) boards.add("prd");
    if (/架构|领域|子模块|模块/.test(lower)) boards.add("architecture");
    if (/任务|卡片|状态|负责人|边界|t-\d+/i.test(lower)) boards.add("tasks");
    if (/契约|信箱|通知|冲突/.test(lower)) boards.add("mailbox");
    const taskMatches = input.text.match(/\bT-\d+\b/gi);
    if (taskMatches) {
      boards.add("tasks");
      for (const m of taskMatches) entityIds.add(m.toUpperCase());
    }
    if (boards.size === 0) {
      boards.add("topology");
      boards.add("architecture");
      boards.add("tasks");
    }
  }

  const targetKey = scopeId || scopeType || "root";
  return {
    boards: Array.from(boards),
    entityIds: Array.from(entityIds),
    targetKey,
    scopeType,
    scopeId,
    scopeLabel,
  };
}

function inferCanvasNodeId(fc?: SpatialFocusContext): string | undefined {
  if (fc?.canvasNodeId) return fc.canvasNodeId;
  const kind = fc?.canvasKind || fc?.scopeType;
  if (kind === "tasks" || kind === "task") return "node-tasks";
  if (kind === "prd") return "node-prd";
  if (kind === "architecture" || kind === "domain" || kind === "component") return "node-architecture";
  if (kind === "mailbox") return "node-mailbox";
  if (kind === "bitbucket" || kind === "molecule" || kind === "molecule_item") {
    return fc?.scopeId;
  }
  return undefined;
}

/**
 * Hard Runtime Canvas Scope Guardrail:
 * When the user has drilled into a specific canvas (depth > 0), prevent Moot from
 * accidentally mutating OTHER unrelated canvases (e.g. overwriting PRD or editing
 * another root node while the user is standing inside `tasks` or `molecule`).
 */
function checkCanvasScopeGuardrail(
  toolName: string,
  args: any,
  userPrompt: string,
  fc?: SpatialFocusContext,
  allowGlobalDagOrchestration = false
): string | null {
  if (allowGlobalDagOrchestration) return null;
  const canvasKind = fc?.canvasKind || fc?.scopeType || "root";
  const depth = fc?.canvasDepth ?? (canvasKind === "root" ? 0 : 1);
  if (depth <= 0 || canvasKind === "root") return null;

  const canvasNodeId = inferCanvasNodeId(fc);
  const canvasTitle = fc?.canvasTitle || fc?.scopeLabel || canvasKind;
  const lowerPrompt = userPrompt.toLowerCase();

  // Only allow touching PRD from another canvas if user explicitly asks to modify PRD
  if (
    (toolName === "save_prd" || toolName === "upsert_document_section") &&
    canvasKind !== "prd" &&
    !/(prd|需求文档|产品文档)/i.test(lowerPrompt)
  ) {
    return `越界拦截：用户当前正位于画布「${canvasTitle}」(${canvasKind}, node=${canvasNodeId || "-"})，并未要求修改 PRD！严禁调用 ${toolName} 改动其他画布。请严格只操作当前画布「${canvasTitle}」。`;
  }

  // When inside a child canvas, forbid creating/modifying/removing OTHER root nodes or creating sibling clones
  if (
    toolName === "upsert_flow_node" ||
    toolName === "remove_flow_node" ||
    toolName === "upsert_flow_edge" ||
    toolName === "remove_flow_edge"
  ) {
    const explicitlyMentionsRoot = /(根画布|全局画布|一级画布|全局数据流|加一个.*节点|新增.*节点)/.test(userPrompt);
    if (!explicitlyMentionsRoot) {
      const targetId = String(args?.id || args?.node_id || "").trim();
      if (toolName === "upsert_flow_node" && (!targetId || targetId !== canvasNodeId)) {
        return `越界拦截：用户当前正身处画布「${canvasTitle}」(${canvasNodeId}) 内部，说「这里/当前页面」是指当前画布本身！严禁在根画布新建平行节点或修改其他节点(${targetId || "新节点"})。若要把当前画布切换为某个蓝图（如 feishu_issue）的展示形态，请直接调用 \`apply_blueprint_to_current_canvas(node_id="${canvasNodeId}", blueprint_id="...", records=[...])\`！`;
      }
      if (toolName !== "upsert_flow_node") {
        return `越界拦截：用户当前位于画布「${canvasTitle}」(${canvasNodeId}) 内部，禁止修改根画布连线或删除其他节点。`;
      }
    }
  }

  // Lock node_records & apply_blueprint_to_current_canvas to current canvas node OR its nested sub-nodes (prefix `sub-`)
  if (
    toolName === "upsert_node_record" ||
    toolName === "batch_upsert_node_records" ||
    toolName === "delete_node_record" ||
    toolName === "mutate_molecule_node_data" ||
    toolName === "apply_blueprint_to_current_canvas"
  ) {
    const targetNodeId = String(args?.node_id || "").trim();
    const isNestedSubNode = targetNodeId.startsWith("sub-");
    if (canvasNodeId && targetNodeId && targetNodeId !== canvasNodeId && !isNestedSubNode) {
      return `越界拦截：用户当前位于画布「${canvasTitle}」(${canvasNodeId})，严禁写入无关同级节点 ${targetNodeId}！请将 node_id 设为 "${canvasNodeId}"（或通过 upsert_dag_child_node 在当前画布下新建 sub-* 子画布后再写入）。`;
    }
  }

  return null;
}

async function buildSystemPrompt(
  slug: string,
  fc?: SpatialFocusContext
): Promise<string> {
  const [soul, memory, skills, snap] = await Promise.all([
    readSoul(slug),
    readMemoryHot(slug, 200),
    listAllSkills(),
    loadProjectSnapshot(slug),
  ]);

  const canvasKind = fc?.canvasKind || fc?.scopeType || "root";
  const canvasNodeId = inferCanvasNodeId(fc);
  const canvasTitle = fc?.canvasTitle || fc?.scopeLabel || "全局数据流";
  const canvasDepth = fc?.canvasDepth ?? (canvasKind === "root" ? 0 : 1);

  const skillIndex = skills
    .map((s) => `- \`${s.id}\` (${s.pack}): ${s.purpose}`)
    .join("\n");

  const rootBlueprints = await listAllBlueprints("root");
  const rootNodeTypes = rootBlueprints
    .map((s) => {
      const fields = (s.dataSchema?.fields || [])
        .map((f) => `${f.key}${f.required ? "*" : ""}:${f.type}`)
        .join(",");
      return `- \`${s.type}\`「${s.label}」(${s.builtin ? "内置" : "自定义"} · ${s.cardinality} · model=${s.dataModelKind})${
        fields ? ` | 字段:[${fields}]` : ""
      }${s.fillingInstructions ? ` | 填数规范:${s.fillingInstructions.slice(0, 120)}` : ""}`;
    })
    .join("\n");

  const recentUploadsSummary = snap?.uploads?.length
    ? snap.uploads
        .slice(0, 5)
        .map(
          (u) =>
            `- \`${u.id}\`「${u.originalName}」(${(u.byteSize / 1024 / 1024).toFixed(2)} MB, ${u.manifest.length} 个文件): ${u.summary}`
        )
        .join("\n")
    : "(暂无上传文件)";

  const allDagNodes = [...(snap?.topology?.nodes || []), ...(snap?.topology?.childNodes || [])];
  const childrenByParent = new Map<string, typeof allDagNodes>();
  for (const n of allDagNodes) {
    const key = n.parentNodeId || "__root__";
    const arr = childrenByParent.get(key) || [];
    arr.push(n);
    childrenByParent.set(key, arr);
  }
  const renderDagTree = (parentKey: string, depth: number): string[] => {
    const list = childrenByParent.get(parentKey) || [];
    const out: string[] = [];
    for (const n of list) {
      const marker = canvasNodeId && n.id === canvasNodeId ? "  ◀══ 【用户当前正身处此画布】" : "";
      const displayBp = n.config?.displayBlueprintId ? ` (视图蓝图=${n.config.displayBlueprintId})` : "";
      out.push(`${"  ".repeat(depth)}- \`${n.id}\` [${n.type}${displayBp}] 「${n.title}」${marker}`);
      out.push(...renderDagTree(n.id, depth + 1));
    }
    return out;
  };
  const fullDagTreeText = renderDagTree("__root__", 0).join("\n") || "(默认四节点)";

  const projectBrief = snap
    ? [
        `项目名称：${snap.meta.name}（slug: ${snap.meta.slug}）`,
        `一句话目标：${snap.meta.tagline}`,
        `技术栈：${snap.meta.techStack.join(" / ") || "待定"}`,
        `成员名册：${snap.meta.members.map((m) => `${m.name}（${m.role}）`).join("、") || "暂无"}`,
        `当前概览：${snap.architecture.domains.length} 个架构域，${snap.tasks.length} 张任务卡，${snap.conflicts.length} 个路径预警，${snap.uploads.length} 次大文件/压缩包上传`,
        "",
        "### 全系统多层 DAG 空间拓扑（你拥有全局视角，所有层级配置均实时入库 PostgreSQL）",
        fullDagTreeText,
      ].join("\n")
    : "";

  const canvasLockSection =
    canvasDepth > 0
      ? [
          "## 【最高优先级 · 全局视角 × 当前画布精准锚定】",
          `- **用户此刻正身处画布**：「${canvasTitle}」`,
          `- **画布类型 (canvasKind)**：\`${canvasKind}\` ｜ **画布节点 ID (canvasNodeId)**：\`${canvasNodeId || "无"}\` ｜ **层级深度**：Depth ${canvasDepth}`,
          fc?.breadcrumb?.length ? `- **当前路径**：${fc.breadcrumb.join(" › ")}` : "",
          fc?.scopeId && fc.scopeId !== canvasNodeId
            ? `- **画布内正聚焦的具体子项**：\`${fc.scopeId}\`（${fc.scopeLabel || ""}）`
            : "",
          fc?.visibleItemIds?.length
            ? `- **当前画布可见条目 ID**：${fc.visibleItemIds.slice(0, 25).join(", ")}`
            : "",
          "- **核心协作原则**：",
          `  1. **精准锚定「当前页面」**：用户说的「这里 / 这里面 / 当前页面 / 这些组件」**首先 100% 指向当前画布「${canvasTitle}」(${canvasNodeId || canvasKind})**，绝不能搞错页面！`,
          `  2. **支持原地变形与多层 DAG 向下延展**：`,
          `     - 若用户想把当前页面的组件整体切换为某个蓝图（如 \`feishu_issue\` 飞书问题）的悬浮展示 → 直接调 \`apply_blueprint_to_current_canvas(node_id="${canvasNodeId || ""}", blueprint_id="...", records=[...])\`；`,
          `     - 若当前页面下需要继续拆出多个子页面/子画布 → 调 \`upsert_dag_child_node(parent_node_id="${canvasNodeId || ""}", ...)\` 与 \`upsert_dag_child_edge\`，把下层 DAG 持久化入库 PostgreSQL；`,
          `     - 你可以随时调用 \`read_dag_subtree\` 从全局视角探索每一层及其下层节点，自主判断当前子树与下游是否需要联动优化。`,
          "  3. **严禁误伤无关兄弟画布**：修改当前画布时，除非用户明确提及或存在真实的跨层契约变更，否则严禁误改无关兄弟节点（例如在 `tasks` 里切换展示组件时，绝不能覆盖 `PRD` 或篡改 `上线门禁` 标题，也绝不能在根画布复制一个冗余平行节点）！",
        ]
          .filter(Boolean)
          .join("\n")
      : [
          "## 【当前所在画布：Depth 0 全局动态数据流根画布】",
          fc?.scopeId
            ? `- 用户在根画布上单击选中了节点「${fc.scopeLabel || fc.scopeId}」(${fc.scopeId})。`
            : "- 用户正在俯瞰整个多层 DAG 的第一层全局数据流；你可以从全局视角调整顶层节点、连线，也可以探索并联动优化任意下层子画布。",
        ].join("\n");

  return [
    soul.trim(),
    "",
    "---",
    canvasLockSection,
    "",
    "## 当前项目全局坐标",
    projectBrief,
    "",
    "## 已上传的大文件与压缩包（可用 `list_project_uploads` / `read_upload_file` 按需深读）",
    recentUploadsSummary,
    "",
    "## 已注册组件蓝图与 PostgreSQL 数据填充契约（严格遵守！）",
    rootNodeTypes,
    "",
    "## 分层作用域与数据落库铁律（静态精雕组件 × 动态多层级 DAG）",
    "- **严禁凭空捏造未注册节点类型**：Phase 1 核心组件类型（`prd`、`document`、`architecture`、`tasks`、`mailbox`、`bitbucket`）均由纯代码精雕呈现，而画布与子空间中的 DAG 节点数量与连线永远动态数据驱动。",
    "- **拖入文档自动编排全局 DAG**：当收到画布拖入文档分析任务时，务必结合全局拓扑、架构域与任务列表调用 `integrate_document_node_into_dag`，精炼文档标题/分类/作者/归属域/摘要，并建立 1~3 条高信噪比有向逻辑连线，同时收敛节点状态为 `materialized`。",
    "- **超长文档分层切片读写**：PRD 与所有动态 `document` 节点均按章节切片存在 PostgreSQL；读改长文优先用 `get_document_outline` → `read_document_section` / `search_document_sections` → `upsert_document_section`。",
    "",
    "## 项目长期记忆（PostgreSQL 热加载）",
    memory.trim() || "(暂无记录)",
    "",
    "## 可随时调用的全局架构师技能（通过 `read_skill` 读取完整规程）",
    skillIndex || "(暂无技能)",
    "",
    "## 环境式静默执行约定（重要）",
    "- 前台界面不展示任何对话气泡——用户直接通过当前画布组件的实时变化看到你的工作成果。",
    "- 收到合法指令后，**务必立刻直接调用写工具落库 PostgreSQL**，不要只给文字建议而不执行工具。",
  ].join("\n");
}

function extractTextFromAssistantMessage(msg: any): string {
  if (!msg || !Array.isArray(msg.content)) return "";
  return msg.content
    .filter((b: any) => b?.type === "text" && typeof b.text === "string")
    .map((b: any) => b.text)
    .join("");
}

async function executeJob(
  input: SendChatInput,
  job: ActiveSpatialJob
): Promise<MootChatSyncOutcome> {
  const fc = input.focusContext;
  const canvasKind = fc?.canvasKind || fc?.scopeType || "root";
  const canvasNodeId = inferCanvasNodeId(fc);
  const canvasTitle = fc?.canvasTitle || fc?.scopeLabel || "全局数据流";
  // Isolate chat history strictly per canvas so conversations on other canvases NEVER leak across!
  const sessionId =
    input.sessionId && input.sessionId !== "main"
      ? input.sessionId
      : `canvas:${canvasKind}:${canvasNodeId || fc?.scopeId || "root"}`;

  const contextTag = [
    `[来自成员: ${input.senderName}]`,
    `[当前所在画布: ${canvasTitle} | canvasKind=${canvasKind} | canvasNodeId=${canvasNodeId || "root"} | depth=${fc?.canvasDepth ?? (canvasKind === "root" ? 0 : 1)}]`,
    fc?.breadcrumb?.length ? `[路径: ${fc.breadcrumb.join(" › ")}]` : "",
    fc?.scopeId && fc.scopeId !== canvasNodeId
      ? `[画布内正聚焦子项: ${fc.scopeLabel || fc.scopeId} (${fc.scopeId})]`
      : "",
    fc?.visibleItemIds?.length
      ? `[当前画布可见条目: ${fc.visibleItemIds.slice(0, 20).join(", ")}]`
      : "",
  ]
    .filter(Boolean)
    .join(" ");

  const decoratedPrompt = `${contextTag}\n用户指令（严格作用于当前画布「${canvasTitle}」）：${input.text.trim()}`;

  const traces: ChatToolTrace[] = [];
  const detailedToolCalls: TraceToolCallRecord[] = [];
  const pendingToolCalls = new Map<string, { args: Record<string, any>; startedMs: number }>();
  const blockedCalls: TraceBlockedCallRecord[] = [];
  const mutatedBoards = new Set<BoardId>();
  const mutatedEntityIds = new Set<string>(job.entityIds);

  let agent: Agent | null = null;
  let unsubscribe: (() => void) | null = null;
  const startedAtMs = Date.now();
  let beforeSnapshot: DagSnapshotRecord | null = null;
  let traceId: string | null = null;
  let finalText = "";
  let traceStatus: "completed" | "error" = "completed";
  let traceError: string | undefined;

  try {
    const runtime = await resolveMootModel();
    beforeSnapshot = await captureDagSnapshot(input.slug, "before").catch(() => null);
    traceId = await startConversationTrace({
      jobId: job.jobId,
      slug: input.slug,
      sessionId,
      actorId: input.senderId,
      actorName: input.senderName,
      canvasKind,
      canvasNodeId,
      canvasTitle,
      canvasDepth: fc?.canvasDepth ?? (canvasKind === "root" ? 0 : 1),
      breadcrumb: fc?.breadcrumb || [],
      focusContext: (fc || {}) as Record<string, any>,
      userInput: input.text.trim(),
      decoratedPrompt,
      modelLabel: runtime.label,
      beforeSnapshot,
    }).catch(() => null);

    const systemPrompt = await buildSystemPrompt(input.slug, fc);
    const history = await readChatHistory(input.slug, sessionId);

    const userTurn: ChatTurnRecord = {
      id: `turn-${Date.now().toString(36)}-${crypto.randomBytes(2).toString("hex")}`,
      role: "user",
      senderId: input.senderId,
      senderName: input.senderName,
      activeBoard: input.activeBoard,
      focusedEntityId: input.focusedEntityId,
      text: input.text.trim(),
      timestamp: new Date().toISOString(),
    };
    await appendChatTurn(input.slug, userTurn, sessionId);

    const toolCtx: MootToolContext = {
      slug: input.slug,
      actorId: input.senderId,
      actorName: input.senderName,
      actorSource: input.actorSource || "moot",
      leaseToken: input.leaseToken,
      onBoardMutated: (boards) => {
        for (const b of boards) mutatedBoards.add(b);
      },
    };
    const tools: AgentTool<any>[] = [
      ...createMootTools(toolCtx),
      ...extraToolFactories.flatMap((fn) => fn(toolCtx)),
    ];
    const toolLabelMap = new Map(tools.map((t) => [t.name, t.label]));

    // Keep lightweight recent memory (last 8 turns) without polluting parallel jobs
    const replayedMessages = history.slice(-8).map((h) =>
      h.role === "user"
        ? {
            role: "user" as const,
            content: [{ type: "text" as const, text: `[${h.senderName || "成员"}] ${h.text}` }],
            timestamp: Date.parse(h.timestamp) || Date.now(),
          }
        : {
            role: "assistant" as const,
            content: [{ type: "text" as const, text: h.text }],
            api: runtime.model.api,
            provider: runtime.model.provider,
            model: runtime.model.id,
            usage: {
              input: 0,
              output: 0,
              cacheRead: 0,
              cacheWrite: 0,
              totalTokens: 0,
              cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 },
            },
            stopReason: "stop" as const,
            timestamp: Date.parse(h.timestamp) || Date.now(),
          }
    );

    let toolExecDepth = 0;
    agent = new Agent({
      initialState: {
        systemPrompt,
        model: runtime.model,
        thinkingLevel: "off",
        tools,
        messages: replayedMessages,
      },
      streamFn: (model, context, options) => runtime.models.streamSimple(model, context, options),
      getApiKey: () => runtime.apiKey,
      toolExecution: "sequential",
      beforeToolCall: async ({ toolCall, args }) => {
        toolExecDepth += 1;
        if (toolExecDepth > 28) {
          return {
            block: true,
            reason: "单次后台修改已达安全工具调用上限（28次）。",
            terminate: true,
          };
        }
        if (toolCall.name === "remove_domain") {
          const domainId = (args as any)?.domain_id;
          const tasks = await listTasks(input.slug);
          const activeInDomain = tasks.filter(
            (t) => t.domain_id === domainId && t.status !== "done"
          );
          if (activeInDomain.length > 0) {
            return {
              block: true,
              reason: `领域 ${domainId} 下仍有 ${activeInDomain.length} 张未完成任务，禁止直接删除。`,
            };
          }
        }

        // Enforce strict active-canvas isolation so Moot never corrupts other canvases!
        const scopeViolation = checkCanvasScopeGuardrail(
          toolCall.name,
          args,
          input.text,
          input.focusContext,
          Boolean(input.allowGlobalDagOrchestration)
        );
        if (scopeViolation) {
          blockedCalls.push({
            toolName: toolCall.name,
            args: args && typeof args === "object" ? (args as Record<string, any>) : {},
            reason: scopeViolation,
            timestamp: new Date().toISOString(),
          });
          return {
            block: true,
            reason: scopeViolation,
          };
        }

        pendingToolCalls.set(toolCall.id, {
          args: args && typeof args === "object" ? (args as Record<string, any>) : {},
          startedMs: Date.now(),
        });

        // Dynamically expand the glowing ring to exact boards/entities being touched by this tool!
        const nextBoards = inferToolBoards(toolCall.name);
        const nextIds = extractEntityIdsFromArgs(args);
        let changed = false;
        for (const b of nextBoards) {
          if (!job.boards.includes(b)) {
            job.boards.push(b);
            changed = true;
          }
        }
        for (const id of nextIds) {
          mutatedEntityIds.add(id);
          if (!job.entityIds.includes(id)) {
            job.entityIds.push(id);
            changed = true;
          }
        }
        if (changed) {
          sseHub.broadcast(input.slug, "spatial_job_updated", {
            slug: input.slug,
            job,
            activeJobs: listActiveJobs(input.slug),
            ts: Date.now(),
          });
        }
        return undefined;
      },
    });

    let agentSet = runningAgents.get(input.slug);
    if (!agentSet) {
      agentSet = new Set();
      runningAgents.set(input.slug, agentSet);
    }
    agentSet.add(agent);

    unsubscribe = agent.subscribe((event: AgentEvent) => {
      if (event.type === "tool_execution_end") {
        const firstText =
          event.result?.content?.find((c: any) => c.type === "text")?.text || "";
        const summary = firstText.split("\n")[0].slice(0, 140);
        const pending = pendingToolCalls.get(event.toolCallId);
        pendingToolCalls.delete(event.toolCallId);
        traces.push({
          toolCallId: event.toolCallId,
          toolName: event.toolName,
          label: toolLabelMap.get(event.toolName) || event.toolName,
          summary,
          isError: event.isError,
          boardsAffected: event.result?.details?.boardsAffected,
        });
        detailedToolCalls.push({
          toolCallId: event.toolCallId,
          toolName: event.toolName,
          label: toolLabelMap.get(event.toolName) || event.toolName,
          args: pending?.args || {},
          resultSummary: firstText.slice(0, 600),
          isError: Boolean(event.isError),
          durationMs: pending ? Math.max(0, Date.now() - pending.startedMs) : 0,
          boardsAffected: event.result?.details?.boardsAffected,
        });
      }
    });

    await agent.prompt(decoratedPrompt);
    await agent.waitForIdle();

    const allMsgs = agent.state.messages;
    const lastAssistant = [...allMsgs].reverse().find((m: any) => m.role === "assistant") as any;
    finalText =
      extractTextFromAssistantMessage(lastAssistant).trim() || "已完成后台静默更新。";

    const assistantTurn: ChatTurnRecord = {
      id: `turn-${Date.now().toString(36)}-${crypto.randomBytes(2).toString("hex")}`,
      role: "assistant",
      senderName: "Moot",
      text: finalText,
      toolTraces: traces,
      timestamp: new Date().toISOString(),
    };
    await appendChatTurn(input.slug, assistantTurn, sessionId);
  } catch (err: any) {
    traceStatus = "error";
    traceError = err?.message || String(err);
    console.error(`[moot-job:${job.jobId}] background execution failed:`, traceError);
  } finally {
    unsubscribe?.();
    if (agent) {
      runningAgents.get(input.slug)?.delete(agent);
    }
    if (input.postJobHook) {
      await input
        .postJobHook({
          succeeded: traceStatus === "completed",
          error: traceError,
          mutatedEntityIds: Array.from(mutatedEntityIds),
        })
        .catch((hookErr) => {
          console.error(`[moot-job:${job.jobId}] postJobHook failed:`, hookErr?.message || hookErr);
        });
    }
    if (traceId) {
      await finishConversationTrace({
        traceId,
        slug: input.slug,
        status: traceStatus,
        assistantOutput: finalText,
        errorMessage: traceError,
        toolCalls: detailedToolCalls,
        blockedCalls,
        mutatedBoards: Array.from(mutatedBoards.size ? mutatedBoards : job.boards),
        mutatedEntityIds: Array.from(mutatedEntityIds),
        beforeSnapshot,
        startedAtMs,
      }).catch((e) => console.error("[moot-trace] failed to finalize trace:", e?.message || e));
    }
    void upsertPersistentJob({
      id: job.jobId,
      slug: input.slug,
      targetKey: job.scopeId || job.scopeType,
      scope: job.scopeLabel,
      status: "done",
      summary: input.text.slice(0, 120),
      actor: input.senderName,
    }).catch(() => {});
    const remaining = removeJob(input.slug, job.jobId);
    sseHub.broadcast(input.slug, "spatial_job_finished", {
      slug: input.slug,
      jobId: job.jobId,
      mutatedBoards: Array.from(mutatedBoards.size ? mutatedBoards : job.boards),
      mutatedEntityIds: Array.from(mutatedEntityIds),
      activeJobs: remaining,
      ts: Date.now(),
    });
  }

  return {
    jobId: job.jobId,
    status: traceStatus,
    reply: finalText || (traceError ? `执行失败：${traceError}` : "已完成后台静默更新。"),
    error: traceError,
    toolCalls: traces.map((t) => ({
      toolName: t.toolName,
      label: t.label,
      summary: t.summary,
      isError: Boolean(t.isError),
      boardsAffected: t.boardsAffected,
    })),
    mutatedBoards: Array.from(mutatedBoards.size ? mutatedBoards : job.boards),
    mutatedEntityIds: Array.from(mutatedEntityIds),
  };
}

/**
 * Synchronous Moot orchestration execution (used by MCP `moot_chat`):
 * Runs the full Moot global brain turn with real member identity, persists updates
 * to PostgreSQL, broadcasts SSE to all online collaborators, and awaits the structured outcome.
 */
export async function runMootChatSync(input: SendChatInput): Promise<MootChatSyncOutcome> {
  if (testChatRunner) {
    return testChatRunner(input);
  }
  const inferred = inferInitialTargets(input);
  const job: ActiveSpatialJob = {
    jobId: `job-${Date.now().toString(36)}-${crypto.randomBytes(3).toString("hex")}`,
    slug: input.slug,
    senderName: input.senderName,
    scopeType: inferred.scopeType,
    scopeId: inferred.scopeId,
    scopeLabel: inferred.scopeLabel,
    boards: inferred.boards,
    entityIds: inferred.entityIds,
    startedAt: new Date().toISOString(),
  };

  const activeJobs = registerJob(job);
  void upsertPersistentJob({
    id: job.jobId,
    slug: input.slug,
    targetKey: inferred.targetKey,
    scope: inferred.scopeLabel,
    status: "running",
    summary: input.text.slice(0, 120),
    actor: input.senderName,
  }).catch(() => {});
  sseHub.broadcast(input.slug, "spatial_job_started", {
    slug: input.slug,
    job,
    activeJobs,
    ts: Date.now(),
  });

  const chainKey = `${input.slug}:${inferred.targetKey}`;
  const prevChain = targetChains.get(chainKey) || Promise.resolve();
  let outcome!: MootChatSyncOutcome;
  const nextChain = prevChain
    .catch(() => {})
    .then(async () => {
      outcome = await executeJob(input, job);
    })
    .finally(() => {
      if (targetChains.get(chainKey) === nextChain) {
        targetChains.delete(chainKey);
      }
    });
  targetChains.set(chainKey, nextChain);
  await nextChain;
  return outcome;
}

/**
 * Fire-and-forget ambient background dispatcher:
 * - Returns immediately so user can navigate away, close the page, or edit another component right away.
 * - Edits on different components run concurrently in parallel; rapid edits on the same component chain in order.
 */
export async function sendMessageToMoot(input: SendChatInput): Promise<SendChatResponse> {
  const inferred = inferInitialTargets(input);
  const job: ActiveSpatialJob = {
    jobId: `job-${Date.now().toString(36)}-${crypto.randomBytes(3).toString("hex")}`,
    slug: input.slug,
    senderName: input.senderName,
    scopeType: inferred.scopeType,
    scopeId: inferred.scopeId,
    scopeLabel: inferred.scopeLabel,
    boards: inferred.boards,
    entityIds: inferred.entityIds,
    startedAt: new Date().toISOString(),
  };

  const activeJobs = registerJob(job);
  void upsertPersistentJob({
    id: job.jobId,
    slug: input.slug,
    targetKey: inferred.targetKey,
    scope: inferred.scopeLabel,
    status: "running",
    summary: input.text.slice(0, 120),
    actor: input.senderName,
  }).catch(() => {});
  sseHub.broadcast(input.slug, "spatial_job_started", {
    slug: input.slug,
    job,
    activeJobs,
    ts: Date.now(),
  });

  const chainKey = `${input.slug}:${inferred.targetKey}`;
  const prevChain = targetChains.get(chainKey) || Promise.resolve();
  const nextChain = prevChain
    .catch(() => {})
    .then(async () => {
      await executeJob(input, job);
    })
    .finally(() => {
      if (targetChains.get(chainKey) === nextChain) {
        targetChains.delete(chainKey);
      }
    });
  targetChains.set(chainKey, nextChain);

  return {
    accepted: true,
    queued: activeJobs.length > 1,
    job,
    activeJobs,
  };
}

export async function resetMootSession(slug: string, sessionId = "main"): Promise<void> {
  const set = runningAgents.get(slug);
  if (set) {
    for (const ag of set) {
      try {
        ag.abort();
      } catch {
        // ignore
      }
    }
    runningAgents.delete(slug);
  }
  activeJobsByProject.delete(slug);
  await clearChatSession(slug, sessionId);
  sseHub.broadcast(slug, "spatial_job_finished", {
    slug,
    jobId: "reset",
    mutatedBoards: [],
    mutatedEntityIds: [],
    activeJobs: [],
    ts: Date.now(),
  });
}
