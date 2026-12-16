import type { SpatialFlowEdge, SpatialFlowNode } from "../types.js";
import type { UniversalIngestResult } from "../store/upload-store.js";
import {
  getDagNodeById,
  loadProjectSnapshot,
  readTopology,
  upsertDagEdge,
  upsertDagNode,
} from "../store/project-store.js";
import { sseHub } from "../sse/hub.js";
import { sendMessageToMoot, type ActiveSpatialJob } from "./moot-runtime.js";

export interface DispatchDropFileInput {
  slug: string;
  actorId: string;
  actorName: string;
  node: SpatialFlowNode;
  ingest: UniversalIngestResult;
  scope: string;
}

/**
 * Deterministic fallback materializer:
 * Runs after the background Moot job settles (or if LLM is unavailable/errors).
 * If the node is still in `analyzing`, cleanly converges it to `materialized`
 * with heuristic domain matching + 1-2 sensible edges so the node NEVER hangs
 * in a spinning state and NEVER loses uploaded content.
 */
export async function fallbackMaterializeDroppedNode(
  slug: string,
  nodeId: string,
  ingest: UniversalIngestResult,
  reason?: string
): Promise<boolean> {
  const current = await getDagNodeById(slug, nodeId);
  if (!current) return false;
  if (current.status === "materialized" && current.config?.analysisStatus === "materialized") {
    return false;
  }

  const snap = await loadProjectSnapshot(slug);
  const parentNodeId = current.parentNodeId || null;
  const siblingNodes = parentNodeId
    ? (snap?.topology?.childNodes || []).filter((n) => n.parentNodeId === parentNodeId)
    : snap?.topology?.nodes || [];
  const siblingEdges = parentNodeId
    ? (snap?.topology?.childEdges || []).filter((e) => e.parentNodeId === parentNodeId)
    : snap?.topology?.edges || [];
  const siblingIds = new Set(siblingNodes.map((n) => n.id));
  siblingIds.add(nodeId);

  // Best-effort match against existing architecture domains
  const sampleLower = `${ingest.fileName}\n${ingest.textPreview}`.toLowerCase();
  const matchedDomain = (snap?.architecture?.domains || []).find((d) => {
    const idPart = d.id.replace(/^domain-/, "").toLowerCase();
    return (
      sampleLower.includes(d.name.toLowerCase()) ||
      (idPart.length >= 3 && sampleLower.includes(idPart)) ||
      d.code_roots.some((r) => r.length >= 5 && sampleLower.includes(r.toLowerCase()))
    );
  });

  const existingSummary =
    current.config?.summary ||
    ingest.document?.summary ||
    ingest.summaryText.slice(0, 140);

  const materialized: SpatialFlowNode = {
    ...current,
    status: "materialized",
    config: {
      ...(current.config || {}),
      ...(matchedDomain
        ? { domainId: matchedDomain.id, domainName: matchedDomain.name }
        : {}),
      summary: existingSummary,
      analysisStatus: "fallback",
      analysisSummary: reason
        ? `已落库切片并完成本地规则关联（${reason.slice(0, 60)}）`
        : "已落库切片并完成默认拓扑关联，双击即可阅读完整内容。",
      analyzedAt: new Date().toISOString(),
    },
  };
  await upsertDagNode(slug, materialized);

  // Wire sensible default edges ONLY if this node has no edges yet on its canvas
  const hasAnyEdge = siblingEdges.some((e) => e.from === nodeId || e.to === nodeId);
  const touchedIds = new Set<string>([nodeId]);

  if (!hasAnyEdge && !parentNodeId) {
    const candidateEdges: Array<{
      from: string;
      to: string;
      label: string;
      kind: SpatialFlowEdge["kind"];
      color: string;
      dashed?: boolean;
    }> = [];
    const cat = ingest.classification.docCategory;

    if (cat === "prd" || cat === "meeting") {
      if (siblingIds.has("node-prd")) {
        candidateEdges.push({
          from: nodeId,
          to: "node-prd",
          label: cat === "meeting" ? "评审结论补充" : "需求细化输入",
          kind: "flow",
          color: "#3f76ff",
        });
      }
      if (siblingIds.has("node-mailbox") && cat === "meeting") {
        candidateEdges.push({
          from: nodeId,
          to: "node-mailbox",
          label: "决策同步",
          kind: "event",
          color: "#d97706",
          dashed: true,
        });
      }
    } else if (cat === "architecture" || cat === "design" || cat === "api_spec") {
      if (siblingIds.has("node-prd")) {
        candidateEdges.push({
          from: "node-prd",
          to: nodeId,
          label: "需求依据",
          kind: "event",
          color: "#6366f1",
          dashed: true,
        });
      }
      if (siblingIds.has("node-architecture")) {
        candidateEdges.push({
          from: nodeId,
          to: "node-architecture",
          label: matchedDomain ? `${matchedDomain.name.slice(0, 6)}方案` : "架构方案输入",
          kind: "flow",
          color: "#16a34a",
        });
      }
      if (cat === "api_spec" && siblingIds.has("node-mailbox")) {
        candidateEdges.push({
          from: nodeId,
          to: "node-mailbox",
          label: "契约约束同步",
          kind: "sync",
          color: "#d97706",
        });
      }
    } else {
      if (siblingIds.has("node-architecture")) {
        candidateEdges.push({
          from: nodeId,
          to: "node-architecture",
          label: "技术设计参考",
          kind: "event",
          color: "#3f76ff",
          dashed: true,
        });
      }
      if (siblingIds.has("node-tasks")) {
        candidateEdges.push({
          from: nodeId,
          to: "node-tasks",
          label: "研发实现参考",
          kind: "flow",
          color: "#6366f1",
        });
      }
    }

    for (const c of candidateEdges.slice(0, 2)) {
      await upsertDagEdge(slug, {
        id: `edge-${c.from}-${c.to}`,
        parentNodeId: null,
        from: c.from,
        to: c.to,
        label: c.label,
        kind: c.kind,
        color: c.color,
        dashed: c.dashed,
      });
      touchedIds.add(c.from);
      touchedIds.add(c.to);
    }
  }

  sseHub.broadcast(slug, "board_mutated", {
    slug,
    boards: ["topology"],
    entityIds: Array.from(touchedIds),
    tool: "drop_file_fallback_materialize",
    summary: `文档节点「${materialized.title}」已就绪`,
    ts: Date.now(),
  });
  return true;
}

async function buildDropFileOrchestrationPrompt(
  input: DispatchDropFileInput
): Promise<string> {
  const [snap, topo] = await Promise.all([
    loadProjectSnapshot(input.slug),
    readTopology(input.slug),
  ]);

  const parentNodeId = input.node.parentNodeId || null;
  const siblingNodes = parentNodeId
    ? (topo.childNodes || []).filter((n) => n.parentNodeId === parentNodeId)
    : topo.nodes;
  const siblingEdges = parentNodeId
    ? (topo.childEdges || []).filter((e) => e.parentNodeId === parentNodeId)
    : topo.edges;

  const nodesList = siblingNodes
    .map(
      (n) =>
        `- \`${n.id}\` [${n.type}] 「${n.title}」(${n.subtitle || ""}) @(${n.position.x},${n.position.y})${
          n.id === input.node.id ? " ◀══ 【刚刚拖入的新文档节点】" : ""
        }`
    )
    .join("\n");

  const edgesList = siblingEdges
    .map((e) => `- ${e.from} → ${e.to} [${e.kind}] 「${e.label}」`)
    .join("\n");

  const domainsList = (snap?.architecture?.domains || [])
    .map(
      (d) =>
        `- \`${d.id}\`「${d.name}」(负责人:${d.owner}, 分层:${d.layer || "domain"})：${d.responsibility} | roots:[${d.code_roots.join(", ")}]`
    )
    .join("\n");

  const tasksList = (snap?.tasks || [])
    .slice(0, 20)
    .map(
      (t) =>
        `- \`${t.id}\` [${t.status}] (${t.assignee} · ${t.domain_id}) ${t.handwritten_summary}`
    )
    .join("\n");

  const tocLines = (input.ingest.document?.toc || [])
    .slice(0, 25)
    .map((t) => `${"  ".repeat(Math.max(0, t.level - 1))}- [${t.slug}] ${t.heading}`)
    .join("\n");

  const preview = input.ingest.textPreview.slice(0, 4200);

  return [
    `成员 **${input.actorName}** 刚刚向画布（scope=${input.scope}, parentNodeId=${parentNodeId || "L0根画布"}）直接拖入了本地文件 \`${input.ingest.fileName}\`。`,
    `系统已将其流式落盘并切片入库 PostgreSQL，在画布上瞬间生成了文档节点 \`${input.node.id}\`（upload_id=\`${input.ingest.upload.id}\`），当前正亮起旋转流光环等待你完成语义理解与全局 DAG 编排。`,
    "",
    "### 新拖入文档的目录大纲",
    tocLines || "(单节文档)",
    "",
    "### 新拖入文档的内容前瞻（若需深读其余章节可调用 `read_document_section` 或 `read_upload_file`）",
    "```markdown",
    preview || "(二进制/无纯文本前瞻)",
    "```",
    "",
    "### 当前同层画布 DAG 既有节点（连线端点必须来自以下节点 ID）",
    nodesList || "(无)",
    "",
    "### 当前同层既有逻辑连线",
    edgesList || "(无)",
    "",
    "### 项目现有架构领域",
    domainsList || "(暂无领域)",
    "",
    "### 项目现有任务卡",
    tasksList || "(暂无任务)",
    "",
    "### 请你立即执行以下操作（必须调用工具落库！）",
    `1. 深度理解这份文档：它是什么类型（需求补充 / 架构设计 / 个人技术方案 / 接口规格 / 评审决策 / 研发笔记）、作者是谁（优先从正文识别，否则填上传人 ${input.actorName}）、属于哪个业务领域、与现有 PRD / 系统架构 / 协作契约 / 任务卡 / 其他文档节点的真实上下游关系。`,
    `2. **立刻调用 \`integrate_document_node_into_dag\`**，传入 \`node_id="${input.node.id}"\`：`,
    "   - 给出精炼的 `title`（≤24字）、`subtitle`（如 `支付域方案 · Levy`）、`doc_category`、`author`、`domain_id`、`domain_name`、`summary`（高密度 1-2 句摘要，严禁空话）、`tags`（2-4 个词）与合适 `accent`；",
    "   - `suggested_placement` 默认填 `\"keep\"`（尊重用户手拖落点；仅当该文档与某节点强绑定且当前位置很远时才微调）；",
    "   - 在 `edges` 中建立 **1~3 条高信噪比有向逻辑连线**（每条必须包含 `" +
      input.node.id +
      "` 作为 `from` 或 `to`，另一端为上方同层既有节点 ID；标签严格控制在 **3~8 个汉字**，如 `支付重试方案`、`需求细化`、`指导 T-002 实现`、`接口约束同步`）。",
    "3. 只需聚焦于理解文档并更新全局 DAG 节点元信息与连线，不要擅自重写原有 PRD 或删除既有任务。",
  ].join("\n");
}

export async function dispatchDropFileAnalysisJob(
  input: DispatchDropFileInput
): Promise<ActiveSpatialJob | null> {
  try {
    const prompt = await buildDropFileOrchestrationPrompt(input);
    const parentNodeId = input.node.parentNodeId || null;
    const dispatched = await sendMessageToMoot({
      slug: input.slug,
      senderId: input.actorId,
      senderName: input.actorName,
      text: prompt,
      activeBoard: "topology",
      focusedEntityId: input.node.id,
      sessionId: `drop:${input.node.id}`,
      allowGlobalDagOrchestration: true,
      focusContext: {
        canvasKind: parentNodeId ? input.scope : "root",
        canvasNodeId: parentNodeId || undefined,
        canvasTitle: parentNodeId ? `子画布 ${parentNodeId}` : "产研全景画布",
        canvasDepth: parentNodeId ? 1 : 0,
        scopeType: "document",
        scopeId: input.node.id,
        scopeLabel: input.node.title,
      },
      postJobHook: async (outcome) => {
        await fallbackMaterializeDroppedNode(
          input.slug,
          input.node.id,
          input.ingest,
          outcome.error
        );
      },
    });
    return dispatched.job;
  } catch (err: any) {
    console.error("[drop-file-orchestrator] dispatch failed, running fallback:", err?.message || err);
    await fallbackMaterializeDroppedNode(
      input.slug,
      input.node.id,
      input.ingest,
      err?.message || "Moot 暂不可用"
    );
    return null;
  }
}
