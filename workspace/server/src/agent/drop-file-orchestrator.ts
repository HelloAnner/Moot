import type { SpatialFlowEdge, SpatialFlowNode } from "../types.js";
import type { UniversalIngestResult } from "../store/upload-store.js";
import {
  autoLayoutProjectCanvas,
  deleteEdgesTouchingNode,
  getDagNodeById,
  loadProjectSnapshot,
  readTopology,
  upsertDagEdge,
  upsertDagNode,
} from "../store/project-store.js";
import { L0_DOC_CARD_H, L0_DOC_CARD_W } from "../layout/spatial-layout.js";
import { normalizeResourceKey, withExclusiveResourceLock } from "../store/lock-store.js";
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
 * - If the node is still `analyzing`, cleanly converges it to `materialized`.
 * - If dropped on L0 and matched to a concrete architecture domain (and not a global PRD),
 *   automatically files it into that domain's L2 subcanvas, wires a clean component edge,
 *   auto-layouts both L2 and L0, and broadcasts a clickable ambient notice.
 * - Otherwise keeps it on the current canvas, wires sensible default edge(s), and runs auto-layout.
 */
export async function fallbackMaterializeDroppedNode(
  slug: string,
  nodeId: string,
  ingest: UniversalIngestResult,
  reason?: string
): Promise<boolean> {
  return withExclusiveResourceLock(
    normalizeResourceKey(slug, "dag:all"),
    { userId: "moot-system", name: "Moot", source: "moot" },
    { reason: `文档节点落库收敛 ${nodeId}`, waitMs: 500 },
    async () => {
      const current = await getDagNodeById(slug, nodeId);
      if (!current) return false;
      if (current.status === "materialized" && current.config?.analysisStatus === "materialized") {
        return false;
      }

  const snap = await loadProjectSnapshot(slug);
  const originalParentId = current.parentNodeId || null;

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

  const cat = ingest.classification.docCategory;
  const shouldRouteToDomain = Boolean(!originalParentId && matchedDomain && cat !== "prd");
  const targetParentId = shouldRouteToDomain ? matchedDomain!.id : originalParentId;

  const existingSummary =
    current.config?.summary ||
    ingest.document?.summary ||
    ingest.summaryText.slice(0, 140);

  if (shouldRouteToDomain) {
    await deleteEdgesTouchingNode(slug, nodeId, null);
  }

  const materialized: SpatialFlowNode = {
    ...current,
    parentNodeId: targetParentId,
    size: { w: L0_DOC_CARD_W, h: L0_DOC_CARD_H },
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
        : shouldRouteToDomain && matchedDomain
        ? `已理解并归位至「${matchedDomain.name}」子空间，双击即可阅读完整内容。`
        : "已落库切片并完成默认拓扑关联，双击即可阅读完整内容。",
      analyzedAt: new Date().toISOString(),
    },
  };
  await upsertDagNode(slug, materialized);

  const touchedIds = new Set<string>([nodeId]);

  if (shouldRouteToDomain && matchedDomain) {
    const targetComp =
      matchedDomain.components?.find((c) =>
        sampleLower.includes(c.name.toLowerCase())
      ) || matchedDomain.components?.[0];
    if (targetComp) {
      await upsertDagEdge(slug, {
        id: `subedge-${nodeId}-${targetComp.id}`,
        parentNodeId: matchedDomain.id,
        from: nodeId,
        to: targetComp.id,
        label: "设计方案输入",
        kind: "flow",
        color: "#3f76ff",
      });
      touchedIds.add(targetComp.id);
    }
    touchedIds.add("node-architecture");
    touchedIds.add(matchedDomain.id);

    await autoLayoutProjectCanvas(slug, { parentNodeId: matchedDomain.id, force: true });
    await autoLayoutProjectCanvas(slug, { parentNodeId: null, force: true });

    sseHub.broadcast(slug, "spatial_notice", {
      slug,
      tone: "info",
      message: `「${materialized.title}」已理解并归位至 ${matchedDomain.name}`,
      actionLabel: "查看文档",
      actionView: { kind: "document", nodeId: materialized.id },
      highlightNodeId: "node-architecture",
      durationMs: 3200,
      ts: Date.now(),
    });
  } else {
    const siblingNodes = targetParentId
      ? (snap?.topology?.childNodes || []).filter((n) => n.parentNodeId === targetParentId)
      : snap?.topology?.nodes || [];
    const siblingEdges = targetParentId
      ? (snap?.topology?.childEdges || []).filter((e) => e.parentNodeId === targetParentId)
      : snap?.topology?.edges || [];
    const siblingIds = new Set(siblingNodes.map((n) => n.id));
    siblingIds.add(nodeId);

    const hasAnyEdge = siblingEdges.some((e) => e.from === nodeId || e.to === nodeId);
    if (!hasAnyEdge && !targetParentId) {
      const candidateEdges: Array<{
        from: string;
        to: string;
        label: string;
        kind: SpatialFlowEdge["kind"];
        color: string;
        dashed?: boolean;
      }> = [];

      if (cat === "prd" || cat === "meeting") {
        if (siblingIds.has("node-prd")) {
          candidateEdges.push({
            from: nodeId,
            to: "node-prd",
            label: cat === "meeting" ? "评审补充" : "需求细化",
            kind: "flow",
            color: "#3f76ff",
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
            label: "架构输入",
            kind: "flow",
            color: "#3f76ff",
          });
        }
      } else if (siblingIds.has("node-prd")) {
        candidateEdges.push({
          from: nodeId,
          to: "node-prd",
          label: "参考输入",
          kind: "event",
          color: "#6366f1",
          dashed: true,
        });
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
    } else if (!hasAnyEdge && targetParentId) {
      // Inside a specific domain subcanvas, link to first matching component if any
      const dom = (snap?.architecture?.domains || []).find((d) => d.id === targetParentId);
      const targetComp =
        dom?.components?.find((c) => sampleLower.includes(c.name.toLowerCase())) ||
        dom?.components?.[0];
      if (targetComp) {
        await upsertDagEdge(slug, {
          id: `subedge-${nodeId}-${targetComp.id}`,
          parentNodeId: targetParentId,
          from: nodeId,
          to: targetComp.id,
          label: "设计输入",
          kind: "flow",
          color: "#3f76ff",
        });
        touchedIds.add(targetComp.id);
      }
    }

    await autoLayoutProjectCanvas(slug, { parentNodeId: targetParentId, force: true });
  }

  sseHub.broadcast(slug, "board_mutated", {
    slug,
    boards: shouldRouteToDomain ? ["topology", "architecture"] : ["topology"],
    entityIds: Array.from(touchedIds),
    tool: "drop_file_fallback_materialize",
    summary: `文档节点「${materialized.title}」已就绪`,
    ts: Date.now(),
  });
  return true;
    }
  );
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
        `- \`${n.id}\` [${n.type}] 「${n.title}」${
          n.id === input.node.id ? " ◀══ 【刚刚拖入的新文档节点】" : ""
        }`
    )
    .join("\n");

  const edgesList = siblingEdges
    .map((e) => `- ${e.from} → ${e.to} [${e.kind}] 「${e.label}」`)
    .join("\n");

  const domainsList = (snap?.architecture?.domains || [])
    .map((d) => {
      const comps = (d.components || [])
        .map((c) => `${c.id}(${c.name})`)
        .join(", ");
      return `- \`${d.id}\`「${d.name}」(负责人:${d.owner}, 分层:${d.layer || "domain"})：${d.responsibility} | roots:[${d.code_roots.join(", ")}]${
        comps ? ` | 子模块:[${comps}]` : ""
      }`;
    })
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
    "### 当前同层画布 DAG 既有节点",
    nodesList || "(无)",
    "",
    "### 当前同层既有逻辑连线",
    edgesList || "(无)",
    "",
    "### 项目现有架构领域及其内部子模块（领域专项文档将自动归位到对应领域 L2 子空间）",
    domainsList || "(暂无领域)",
    "",
    "### 项目现有任务卡",
    tasksList || "(暂无任务)",
    "",
    "### 请你立即执行以下操作（必须调用工具落库！）",
    `1. 深度理解这份文档：判断它是 **归属于某个具体架构领域的专项设计/开发/接口文档**，还是 **全系统级的顶层全局文档**（如总纲 PRD、全系统级 RFC）。`,
    `2. **立刻调用 \`integrate_document_node_into_dag\`**，传入 \`node_id="${input.node.id}"\`：`,
    "   - 给出精炼的 `title`（≤24字）、`subtitle`（如 `支付域方案 · Levy`）、`doc_category`、`author`、`domain_id`、`domain_name`、`summary`（高密度 1-2 句摘要）、`tags`（2-3 个词）；",
    parentNodeId
      ? `   - 本文件拖入在子画布 \`${parentNodeId}\` 内部，保持留在当前子画布，并建立 1~2 条与当前子空间模块/节点的高信噪比有向连线（标签 3~6 字）；`
      : [
          "   - **智能领域分流规则（保持 L0 静谧整洁）**：",
          "     - 若该文档明确归属于上方某个具体架构领域（如 `domain-payment`），请正确填写 `domain_id` 与 `domain_name` 且设置 `placement_scope=\"domain\"`——系统会自动将其优雅归位至对应领域的 L2 子画布并排齐，同时在 `edges` 中填写与该领域内部子模块 ID（如 `comp-pay-dedup`）的 1~2 条连线；",
          "     - 只有**真正的全系统顶层全局文档**（如新总纲 PRD、全局技术规范 RFC）才设置 `placement_scope=\"root\"` 留在 L0 Rank 0 文档列，并连接 `node-prd` 或相关顶层节点；",
        ].join("\n"),
    "   - **无需猜测或传入任何像素坐标**，系统会在落库后自动运行确定性空间 DAG 布局算法完成对齐与零重叠排布。",
    "3. 只需聚焦于理解文档并更新 DAG 节点归属、元信息与连线，不要擅自重写原有 PRD 或删除既有任务。",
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
