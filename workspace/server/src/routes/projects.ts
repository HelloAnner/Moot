import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import crypto from "node:crypto";
import multer from "multer";
import { Router, type Response } from "express";
import { requireAuth, requireSuperAdmin } from "./auth.js";
import {
  autoLayoutProjectCanvas,
  buildDownloadableTaskSpec,
  createProjectFolder,
  deleteDagNodeAndSubtree,
  getDagNodeById,
  getProjectIdBySlug,
  getProjectMeta,
  listProjects,
  listTasks,
  loadProjectSnapshot,
  markMailboxLetterRead,
  patchDagNode,
  patchTaskMemo,
  pickNonOverlappingDropPosition,
  readTopology,
  recordAuditEvent,
  undoLastMutation,
  upsertDagNode,
  writeConnectorCache,
  writeTopology,
} from "../store/project-store.js";
import {
  normalizeBitbucketConfigForStorage,
  parseBitbucketTarget,
  redactNodeForClient,
} from "../connectors/bitbucket.js";
import { L0_DOC_CARD_H, L0_DOC_CARD_W } from "../layout/spatial-layout.js";
import {
  getDocumentSectionByIdOrSlug,
  getDocumentSummary,
  listDocumentSections,
  resolveDocumentAssetBlobKey,
  searchDocumentSections,
} from "../store/document-store.js";
import {
  ingestProjectUpload,
  listProjectUploads,
  resolveBlobFilePath,
} from "../store/upload-store.js";
import { listNodeRecords } from "../store/node-instance-store.js";
import { sanitizeSlug } from "../store/fs-utils.js";
import {
  acquireResourceLock,
  isLockConflictError,
  listActiveProjectLocks,
  normalizeResourceKey,
  releaseResourceLock,
  withExclusiveResourceLock,
  type LockActor,
} from "../store/lock-store.js";
import {
  getBlueprintByType,
  runNodeConnectorSync,
  sanitizeNodeConfig,
} from "../nodes/registry.js";
import {
  addMemberToProjectAndSync,
  listPublicUsers,
  syncProjectMembersToUsers,
} from "../store/user-store.js";
import { sseHub } from "../sse/hub.js";
import { publishMootNotification } from "../mcp/mcp-push-hub.js";
import { sendMessageToMoot } from "../agent/moot-runtime.js";
import { dispatchDropFileAnalysisJob } from "../agent/drop-file-orchestrator.js";
import { autoInterceptChangedPrsOnSync } from "./evals.js";

function webActor(req: import("express").Request): LockActor {
  const u = req.currentUser!;
  const leaseToken =
    (req.header("x-moot-lease-token") || req.body?.leaseToken || "").toString().trim() || undefined;
  return {
    userId: u.id,
    name: u.name,
    source: "web",
    leaseToken,
  };
}

function handleRouteError(res: Response, err: any, fallbackMessage: string): void {
  if (isLockConflictError(err)) {
    res.status(409).json(err.toHttpPayload());
    return;
  }
  const status = typeof err?.status === "number" ? err.status : 400;
  res.status(status).json({ error: err?.message || fallbackMessage });
}

const upload = multer({
  storage: multer.diskStorage({
    destination: (_req, _file, cb) => cb(null, os.tmpdir()),
    filename: (_req, file, cb) => {
      const safe = file.originalname.replace(/[^a-zA-Z0-9._-]/g, "_").slice(-64);
      cb(null, `moot-upload-${Date.now()}-${safe}`);
    },
  }),
  limits: {
    fileSize: 600 * 1024 * 1024, // 600MB streaming disk upload for large files & archives
  },
});

export const projectsRouter = Router();

// Public read-only GET (secrets are redacted via redactNodeForClient); all write mutations require login
projectsRouter.use((req, res, next) => {
  if (req.method === "GET" || req.method === "HEAD" || req.method === "OPTIONS") {
    next();
    return;
  }
  requireAuth(req, res, next);
});

projectsRouter.get("/", async (_req, res) => {
  const projects = await listProjects();
  res.json({ projects });
});

projectsRouter.post("/", async (req, res) => {
  try {
    const user = req.currentUser!;
    const {
      name,
      slug,
      tagline,
      techStack,
      repoHint,
      members,
      prdContent,
      architectureNotes,
      autoDesignWithMoot,
    } = req.body || {};

    if (!name || !String(name).trim()) {
      res.status(400).json({ error: "请填写项目名称" });
      return;
    }

    const existingUsers = await listPublicUsers();
    const resolvedMembers =
      Array.isArray(members) && members.length > 0
        ? members
        : existingUsers.map((u) => ({
            id: u.id,
            name: u.name,
            role: u.role,
            avatarColor: u.avatarColor,
          }));

    const meta = await createProjectFolder({
      name: String(name).trim(),
      slug: slug ? String(slug).trim() : undefined,
      tagline: tagline ? String(tagline).trim() : undefined,
      techStack: Array.isArray(techStack)
        ? techStack.map((s: any) => String(s).trim()).filter(Boolean)
        : typeof techStack === "string"
        ? techStack.split(/[,，/\s]+/).map((s) => s.trim()).filter(Boolean)
        : [],
      repoHint: repoHint ? String(repoHint).trim() : undefined,
      members: resolvedMembers,
      prdContent: prdContent ? String(prdContent) : undefined,
      architectureNotes: architectureNotes ? String(architectureNotes) : undefined,
      createdBy: user.name,
    });

    await syncProjectMembersToUsers(meta.slug).catch(() => {});
    sseHub.broadcast("*", "project_created", { meta });

    if (autoDesignWithMoot && (prdContent?.trim() || architectureNotes?.trim())) {
      const kickoffPrompt = [
        `我刚新建了项目「${meta.name}」，并已把外部 PRD 切片存入 PostgreSQL${
          architectureNotes?.trim() ? "，同时附上了我们团队的架构思路" : ""
        }。`,
        `请你作为全局架构师 Moot：`,
        `1. 先用 \`get_document_outline\` 与 \`read_document_section\` 研读外部 PRD；`,
        `2. 设计清晰分层的可交互领域架构图，调用 \`save_architecture\` 与 \`save_contracts\` 落库；`,
        `3. 按依赖波次拆解首批无冲突悬浮任务卡（\`create_task_memo\`），写清独占路径与禁改边界；`,
        `4. 运行 \`detect_scope_conflicts\` 并投递开工引导信（\`send_mailbox_letter\`）。`,
      ].join("\n");

      void sendMessageToMoot({
        slug: meta.slug,
        senderId: user.id,
        senderName: user.name,
        text: kickoffPrompt,
        activeBoard: "architecture",
        sessionId: "main",
      });
    }

    const snapshot = await loadProjectSnapshot(meta.slug, user.name);
    res.status(201).json({ project: meta, snapshot });
  } catch (err: any) {
    res.status(400).json({ error: err?.message || "创建项目失败" });
  }
});

projectsRouter.get("/:slug/snapshot", async (req, res) => {
  try {
    const viewerName = req.currentUser?.name || "访客";
    const snapshot = await loadProjectSnapshot(String(req.params.slug), viewerName);
    if (!snapshot) {
      res.status(404).json({ error: "项目不存在" });
      return;
    }
    res.json({ snapshot });
  } catch (err: any) {
    res.status(400).json({ error: err?.message || "加载项目失败" });
  }
});

// ======================== Hierarchical Chunked Document APIs ========================

projectsRouter.get("/:slug/documents/:nodeId/outline", async (req, res) => {
  try {
    const projectId = await getProjectIdBySlug(String(req.params.slug));
    if (!projectId) {
      res.status(404).json({ error: "项目不存在" });
      return;
    }
    const document = await getDocumentSummary(projectId, String(req.params.nodeId));
    res.json({ document });
  } catch (err: any) {
    res.status(400).json({ error: err?.message || "读取文档目录失败" });
  }
});

projectsRouter.get("/:slug/documents/:nodeId/sections", async (req, res) => {
  try {
    const projectId = await getProjectIdBySlug(String(req.params.slug));
    if (!projectId) {
      res.status(404).json({ error: "项目不存在" });
      return;
    }
    const offset = Number(req.query.offset || 0);
    const limit = Number(req.query.limit || 20);
    const data = await listDocumentSections(projectId, String(req.params.nodeId), { offset, limit });
    res.json(data);
  } catch (err: any) {
    res.status(400).json({ error: err?.message || "读取文档章节失败" });
  }
});

projectsRouter.get("/:slug/documents/:nodeId/search", async (req, res) => {
  try {
    const projectId = await getProjectIdBySlug(String(req.params.slug));
    if (!projectId) {
      res.status(404).json({ error: "项目不存在" });
      return;
    }
    const q = String(req.query.q || "").trim();
    const hits = await searchDocumentSections(projectId, String(req.params.nodeId), q, 20);
    res.json({ query: q, hits });
  } catch (err: any) {
    res.status(400).json({ error: err?.message || "文档全文检索失败" });
  }
});

projectsRouter.get("/:slug/documents/:nodeId/sections/:sectionId", async (req, res) => {
  try {
    const projectId = await getProjectIdBySlug(String(req.params.slug));
    if (!projectId) {
      res.status(404).json({ error: "项目不存在" });
      return;
    }
    const section = await getDocumentSectionByIdOrSlug(
      projectId,
      String(req.params.nodeId),
      String(req.params.sectionId)
    );
    if (!section) {
      res.status(404).json({ error: "未找到该文档章节" });
      return;
    }
    res.json({ section });
  } catch (err: any) {
    res.status(400).json({ error: err?.message || "读取章节失败" });
  }
});

// ======================== Node Records & Uploads ========================

projectsRouter.get("/:slug/nodes/:nodeId/records", async (req, res) => {
  try {
    const projectId = await getProjectIdBySlug(String(req.params.slug));
    if (!projectId) {
      res.status(404).json({ error: "项目不存在" });
      return;
    }
    const records = await listNodeRecords(projectId, String(req.params.nodeId));
    res.json({ records });
  } catch (err: any) {
    res.status(400).json({ error: err?.message || "读取节点记录失败" });
  }
});

projectsRouter.get("/:slug/uploads", async (req, res) => {
  try {
    const projectId = await getProjectIdBySlug(String(req.params.slug));
    if (!projectId) {
      res.status(404).json({ error: "项目不存在" });
      return;
    }
    const uploads = await listProjectUploads(projectId, 30);
    res.json({ uploads });
  } catch (err: any) {
    res.status(400).json({ error: err?.message || "读取上传清单失败" });
  }
});

// ======================== Task Download & Mailbox ========================

projectsRouter.get("/:slug/tasks/:taskId/download", async (req, res) => {
  try {
    const built = await buildDownloadableTaskSpec(
      String(req.params.slug),
      String(req.params.taskId)
    );
    if (!built) {
      res.status(404).json({ error: "未找到该任务卡" });
      return;
    }
    res.setHeader("Content-Type", "text/markdown; charset=utf-8");
    res.setHeader(
      "Content-Disposition",
      `attachment; filename*=UTF-8''${encodeURIComponent(built.fileName)}`
    );
    res.send(built.content);
  } catch (err: any) {
    res.status(400).json({ error: err?.message || "导出任务文件失败" });
  }
});

projectsRouter.patch("/:slug/tasks/:taskId", async (req, res) => {
  try {
    const slug = String(req.params.slug);
    const taskId = String(req.params.taskId);
    const user = req.currentUser!;
    const { status, assignee, wave, handwritten_summary } = req.body || {};

    const updated = await withExclusiveResourceLock(
      normalizeResourceKey(slug, `task:${taskId}`),
      webActor(req),
      { reason: `更新任务 ${taskId}` },
      () =>
        patchTaskMemo(slug, taskId, {
          ...(typeof status === "string" ? { status: status as import("../types.js").TaskStatus } : {}),
          ...(typeof assignee === "string" ? { assignee } : {}),
          ...(typeof wave === "number" ? { wave } : {}),
          ...(typeof handwritten_summary === "string" ? { handwritten_summary } : {}),
        })
    );
    if (!updated) {
      res.status(404).json({ error: "未找到该任务卡" });
      return;
    }

    await recordAuditEvent(slug, {
      actor: user.name,
      tool: "quick_update_task",
      summary: `更新任务 ${updated.id} 状态为 ${updated.status}（${updated.assignee}）`,
      boardsAffected: ["tasks", "architecture", "topology"],
      changedFiles: [`tasks/${updated.id}.md`],
    });

    sseHub.broadcast(slug, "board_mutated", {
      slug,
      boards: ["tasks", "architecture", "topology"],
      entityIds: [updated.id, updated.domain_id, "node-tasks", "node-architecture"],
      tool: "quick_update_task",
      summary: `已更新 ${updated.id} 状态`,
      ts: Date.now(),
    });

    void publishMootNotification({
      projectSlug: slug,
      kind: "task_status_changed",
      severity: "info",
      actor: user.name,
      recipient: updated.assignee || "broadcast",
      title: `${updated.id} 状态更新为 ${updated.status}`,
      summary: `${user.name} 在看板中更新了「${updated.handwritten_summary}」(${updated.assignee} · ${updated.status})`,
      resourceUris: [`moot://projects/${slug}/tasks`, `moot://projects/${slug}/overview`],
      entityIds: [updated.id, updated.domain_id],
      payload: { taskId: updated.id, status: updated.status, assignee: updated.assignee },
    }).catch(() => {});

    res.json({ task: updated });
  } catch (err: any) {
    handleRouteError(res, err, "更新任务状态失败");
  }
});

projectsRouter.post("/:slug/mailbox/:letterId/read", async (req, res) => {
  try {
    const user = req.currentUser!;
    const ok = await markMailboxLetterRead(
      String(req.params.slug),
      String(req.params.letterId),
      user.name
    );
    res.json({ ok });
  } catch (err: any) {
    res.status(400).json({ error: err?.message || "标记已读失败" });
  }
});

// ======================== Universal Large File & Archive Upload ========================

projectsRouter.post("/:slug/upload", upload.single("file"), async (req, res) => {
  const slug = String(req.params.slug);
  const file = req.file;
  if (!file) {
    res.status(400).json({ error: "请选择要上传的文件或 .zip 压缩包" });
    return;
  }
  try {
    const meta = await getProjectMeta(slug);
    if (!meta || !meta.id) {
      res.status(404).json({ error: "项目不存在" });
      return;
    }
    let originalName = file.originalname;
    try {
      const decoded = Buffer.from(originalName, "latin1").toString("utf8");
      if (/[\u4e00-\u9fa5]/.test(decoded) && !/[\u4e00-\u9fa5]/.test(originalName)) {
        originalName = decoded;
      }
    } catch {
      // keep original
    }

    const scopeNodeId = req.body?.scopeNodeId ? String(req.body.scopeNodeId) : undefined;
    const ingestAsDocumentNodeId = req.body?.ingestAsDocumentNodeId
      ? String(req.body.ingestAsDocumentNodeId)
      : undefined;

    const result = await withExclusiveResourceLock(
      normalizeResourceKey(
        slug,
        ingestAsDocumentNodeId ? `document:${ingestAsDocumentNodeId}` : `dag:${scopeNodeId || "root"}`
      ),
      webActor(req),
      { reason: `上传文件 ${originalName}` },
      () =>
        ingestProjectUpload({
          projectId: meta.id!,
          slug,
          uploadedBy: req.currentUser!.name,
          tempFilePath: file.path,
          originalName,
          sizeBytes: file.size,
          scopeNodeId,
          ingestAsDocumentNodeId,
        })
    );

    await recordAuditEvent(slug, {
      actor: req.currentUser!.name,
      tool: "upload_project_file",
      summary: result.summaryText,
      boardsAffected: result.document ? ["prd", "topology"] : ["topology"],
      changedFiles: [result.upload.id],
    });
    sseHub.broadcast(slug, "board_mutated", {
      slug,
      boards: result.document ? ["prd", "topology"] : ["topology"],
      entityIds: scopeNodeId ? [scopeNodeId, "prd"] : ["prd"],
      tool: "upload_project_file",
      summary: result.summaryText,
      ts: Date.now(),
    });
    res.json({ upload: result });
  } catch (err: any) {
    handleRouteError(res, err, "上传解析失败");
  } finally {
    await fs.unlink(file.path).catch(() => {});
  }
});

// ======================== Canvas Drop-File -> Instant Document Node -> Moot Global DAG ========================

function decodeUploadedFilename(raw: string): string {
  try {
    const decoded = Buffer.from(raw, "latin1").toString("utf8");
    if (/[\u4e00-\u9fa5]/.test(decoded) && !/[\u4e00-\u9fa5]/.test(raw)) {
      return decoded;
    }
  } catch {
    // keep raw
  }
  return raw;
}

const PROTECTED_CORE_NODE_IDS = new Set([
  "node-prd",
  "node-architecture",
  "node-mailbox",
  "node-tasks",
  "node-bitbucket",
]);

projectsRouter.post("/:slug/canvas/drop-file", upload.single("file"), async (req, res) => {
  const slug = String(req.params.slug);
  const file = req.file;
  if (!file) {
    res.status(400).json({ error: "请拖入要生成节点的本地文件" });
    return;
  }
  try {
    const meta = await getProjectMeta(slug);
    if (!meta || !meta.id) {
      res.status(404).json({ error: "项目不存在" });
      return;
    }

    const user = req.currentUser!;
    const originalName = decodeUploadedFilename(file.originalname);
    const parentNodeIdRaw = req.body?.parentNodeId ? String(req.body.parentNodeId).trim() : "";
    const parentNodeId = parentNodeIdRaw || null;
    const scope = req.body?.scope ? String(req.body.scope).trim() : parentNodeId ? "subcanvas" : "root";
    const parsedDropX = req.body?.dropX !== undefined && req.body?.dropX !== "" ? Number(req.body.dropX) : undefined;
    const parsedDropY = req.body?.dropY !== undefined && req.body?.dropY !== "" ? Number(req.body.dropY) : undefined;
    const dropX = typeof parsedDropX === "number" && Number.isFinite(parsedDropX) ? parsedDropX : undefined;
    const dropY = typeof parsedDropY === "number" && Number.isFinite(parsedDropY) ? parsedDropY : undefined;

    const stemSlug = sanitizeSlug(path.basename(originalName, path.extname(originalName))).slice(0, 26) || "file";
    const nodeId = `doc-${stemSlug}-${crypto.randomBytes(2).toString("hex")}`;

    // 1. Stream file to Blob volume, extract/chunk into PostgreSQL documents + document_sections
    const ingest = await ingestProjectUpload({
      projectId: meta.id,
      slug,
      uploadedBy: user.name,
      tempFilePath: file.path,
      originalName,
      sizeBytes: file.size,
      scopeNodeId: parentNodeId || "root",
      ingestAsDocumentNodeId: nodeId,
      createFallbackDocument: true,
    });

    // 2. Atomically create the dynamic `document` node in PostgreSQL canvas_nodes with collision avoidance
    const nodeSize = { w: L0_DOC_CARD_W, h: L0_DOC_CARD_H };
    const createdNode = await withExclusiveResourceLock(
      normalizeResourceKey(slug, `dag:${parentNodeId || "root"}`),
      webActor(req),
      { reason: `拖入文件生成节点 ${originalName}` },
      async () => {
        const topology = await readTopology(slug);
        const siblingNodes = parentNodeId
          ? (topology.childNodes || []).filter((n) => n.parentNodeId === parentNodeId)
          : topology.nodes;
        const position = pickNonOverlappingDropPosition(siblingNodes, nodeSize, dropX, dropY);
        const node: import("../types.js").SpatialFlowNode = {
          id: nodeId,
          type: "document",
          parentNodeId,
          title: ingest.inferredTitle.slice(0, 40),
          subtitle: `${ingest.classification.categoryLabel} · ${user.name}`,
          accent: ingest.classification.accent,
          position,
          size: nodeSize,
          status: "analyzing",
          uploadId: ingest.upload.id,
          documentId: ingest.document?.id || null,
          config: {
            fileName: originalName,
            fileExt: ingest.fileExt,
            docCategory: ingest.classification.docCategory,
            author: user.name,
            summary: ingest.document?.summary || ingest.summaryText.slice(0, 140),
            tags: [],
            blobKey: ingest.primaryBlobKey || null,
            analysisStatus: "analyzing",
          },
        };
        await upsertDagNode(slug, node);
        return node;
      }
    );

    await recordAuditEvent(slug, {
      actor: user.name,
      tool: "canvas_drop_file",
      summary: `拖入文件「${originalName}」生成文档节点「${createdNode.title}」(${createdNode.id})`,
      boardsAffected: ["topology"],
      changedFiles: [`node:${createdNode.id}`, ingest.upload.id],
    });

    sseHub.broadcast(slug, "board_mutated", {
      slug,
      boards: ["topology"],
      entityIds: [createdNode.id],
      tool: "canvas_drop_file",
      summary: `已生成文档节点「${createdNode.title}」，Moot 正在理解并更新全局 DAG…`,
      ts: Date.now(),
    });

    // 3. Immediately kick off async Moot comprehension & global DAG wiring (non-blocking)
    const job = await dispatchDropFileAnalysisJob({
      slug,
      actorId: user.id,
      actorName: user.name,
      node: createdNode,
      ingest,
      scope,
    });

    res.status(201).json({
      node: createdNode,
      upload: ingest,
      document: ingest.document || null,
      job,
    });
  } catch (err: any) {
    handleRouteError(res, err, "拖入文件生成节点失败");
  } finally {
    await fs.unlink(file.path).catch(() => {});
  }
});

projectsRouter.patch("/:slug/canvas/nodes/:nodeId", async (req, res) => {
  try {
    const slug = String(req.params.slug);
    const nodeId = String(req.params.nodeId);
    const existing = await getDagNodeById(slug, nodeId);
    if (!existing) {
      res.status(404).json({ error: "未找到该画布节点" });
      return;
    }
    const { title, subtitle, position, config } = req.body || {};
    const updated = await withExclusiveResourceLock(
      normalizeResourceKey(slug, `dag:${existing.parentNodeId || "root"}`),
      webActor(req),
      { reason: `编辑画布节点 ${nodeId}` },
      () =>
        patchDagNode(slug, nodeId, {
          ...(typeof title === "string" && title.trim() ? { title: title.trim().slice(0, 48) } : {}),
          ...(typeof subtitle === "string" ? { subtitle: subtitle.trim().slice(0, 60) } : {}),
          ...(position && typeof position.x === "number" && typeof position.y === "number"
            ? { position: { x: Math.round(position.x), y: Math.round(position.y) } }
            : {}),
          ...(config && typeof config === "object" ? { config } : {}),
        })
    );
    sseHub.broadcast(slug, "board_mutated", {
      slug,
      boards: ["topology"],
      entityIds: [nodeId],
      tool: "patch_canvas_node",
      summary: `已更新画布节点「${updated?.title || nodeId}」`,
      ts: Date.now(),
    });
    res.json({ node: updated ? redactNodeForClient(updated) : null });
  } catch (err: any) {
    handleRouteError(res, err, "更新节点失败");
  }
});

projectsRouter.delete("/:slug/canvas/nodes/:nodeId", async (req, res) => {
  try {
    const slug = String(req.params.slug);
    const nodeId = String(req.params.nodeId);
    if (PROTECTED_CORE_NODE_IDS.has(nodeId)) {
      res.status(400).json({ error: "产研全景核心节点不可删除" });
      return;
    }
    const existing = await getDagNodeById(slug, nodeId);
    if (!existing) {
      res.status(404).json({ error: "未找到该画布节点" });
      return;
    }
    await withExclusiveResourceLock(
      normalizeResourceKey(slug, `dag:${existing.parentNodeId || "root"}`),
      webActor(req),
      { reason: `移除画布节点 ${nodeId}` },
      () => deleteDagNodeAndSubtree(slug, nodeId)
    );
    sseHub.broadcast(slug, "board_mutated", {
      slug,
      boards: ["topology"],
      entityIds: [nodeId],
      tool: "delete_canvas_node",
      summary: `已移除节点「${existing.title}」`,
      ts: Date.now(),
    });
    res.json({ ok: true, deletedNodeId: nodeId });
  } catch (err: any) {
    handleRouteError(res, err, "删除节点失败");
  }
});

projectsRouter.post("/:slug/canvas/auto-layout", async (req, res) => {
  try {
    const slug = String(req.params.slug);
    const meta = await getProjectMeta(slug);
    if (!meta) {
      res.status(404).json({ error: "项目不存在" });
      return;
    }
    const parentNodeIdRaw =
      typeof req.body?.parentNodeId === "string" ? req.body.parentNodeId.trim() : "";
    const parentNodeId = parentNodeIdRaw || null;
    const force = req.body?.force !== false;

    const result = await withExclusiveResourceLock(
      normalizeResourceKey(slug, `dag:${parentNodeId || "root"}`),
      webActor(req),
      { reason: `整理画布布局 (${parentNodeId || "root"})` },
      () => autoLayoutProjectCanvas(slug, { parentNodeId, force })
    );

    const boards: import("../types.js").BoardId[] =
      result.scope === "architecture" || result.scope === "domain"
        ? ["architecture", "topology"]
        : ["topology"];

    sseHub.broadcast(slug, "board_mutated", {
      slug,
      boards,
      entityIds: result.nodes.map((n) => n.id),
      tool: "canvas_auto_layout",
      summary: `已整理画布布局（${result.updatedCount} 个节点）`,
      ts: Date.now(),
    });

    res.json({ ok: true, ...result });
  } catch (err: any) {
    handleRouteError(res, err, "自动布局失败");
  }
});

projectsRouter.get("/:slug/blobs/*blobPath", async (req, res) => {
  try {
    const raw = req.params.blobPath;
    const rel = Array.isArray(raw) ? raw.join("/") : String(raw || "");
    const abs = await resolveBlobFilePath(rel);
    if (!abs) {
      res.status(404).send("Blob not found");
      return;
    }
    res.setHeader("Cache-Control", "public, max-age=3600");
    res.sendFile(path.resolve(abs));
  } catch {
    res.status(400).send("Invalid blob path");
  }
});

projectsRouter.get("/:slug/prd/assets/*assetPath", async (req, res) => {
  try {
    const slug = String(req.params.slug);
    const projectId = await getProjectIdBySlug(slug);
    if (!projectId) {
      res.status(404).send("Project not found");
      return;
    }
    const raw = req.params.assetPath;
    const rel = Array.isArray(raw) ? raw.join("/") : String(raw || "");
    const blobKey = await resolveDocumentAssetBlobKey(projectId, rel);
    const abs = blobKey ? await resolveBlobFilePath(blobKey) : await resolveBlobFilePath(rel);
    if (!abs) {
      res.status(404).send("Asset not found");
      return;
    }
    res.setHeader("Cache-Control", "public, max-age=3600");
    res.sendFile(path.resolve(abs));
  } catch {
    res.status(400).send("Invalid asset path");
  }
});

// ======================== Connectors & Undo ========================

projectsRouter.patch("/:slug/connectors/:nodeId/config", async (req, res) => {
  try {
    const slug = String(req.params.slug);
    const nodeId = String(req.params.nodeId);
    const { title, config: rawConfig } = req.body || {};

    const updated = await withExclusiveResourceLock(
      normalizeResourceKey(slug, "dag:root"),
      webActor(req),
      { reason: `更新连接器配置 ${nodeId}` },
      async () => {
        const topology = await readTopology(slug);
        const idx = topology.nodes.findIndex((n) => n.id === nodeId);
        if (idx < 0) return null;
        const node = topology.nodes[idx];
        const bp = await getBlueprintByType(node.type);
        if (!bp) return null;

        let cleanConfig: Record<string, any>;
        let repoSubtitle = node.subtitle;
        if (node.type === "bitbucket") {
          cleanConfig = normalizeBitbucketConfigForStorage(node.config || {}, rawConfig || {});
          const parsed = parseBitbucketTarget(cleanConfig);
          repoSubtitle = parsed.repoDisplay || "未绑定仓库";
        } else {
          cleanConfig = sanitizeNodeConfig(bp, { ...(node.config || {}), ...(rawConfig || {}) });
        }

        topology.nodes[idx] = {
          ...node,
          title: title ? String(title).trim() : node.title,
          subtitle: repoSubtitle,
          config: cleanConfig,
        };
        await writeTopology(slug, topology);

        const tasks = await listTasks(slug);
        const syncData = await runNodeConnectorSync(topology.nodes[idx], { tasks });
        if (syncData) {
          if (node.type === "bitbucket" && syncData.status === "connected") {
            const nextCfg = { ...topology.nodes[idx].config };
            if (syncData.repo?.projectKey) nextCfg.projectKey = syncData.repo.projectKey;
            if (syncData.repo?.slug) nextCfg.repoSlug = syncData.repo.slug;
            if (syncData.defaultBranch) nextCfg.defaultBranch = syncData.defaultBranch;
            topology.nodes[idx] = {
              ...topology.nodes[idx],
              subtitle: syncData.repoDisplay || repoSubtitle,
              config: nextCfg,
            };
            await writeTopology(slug, topology);
          }
          await writeConnectorCache(slug, nodeId, syncData, bp.connectorType || node.type);
        }
        return { node: redactNodeForClient(topology.nodes[idx]), data: syncData };
      }
    );

    if (!updated) {
      res.status(404).json({ error: "未找到该连接器节点" });
      return;
    }

    sseHub.broadcast(slug, "board_mutated", {
      slug,
      boards: ["topology"],
      entityIds: [nodeId],
      tool: "update_connector_config",
      summary: `更新连接器配置「${updated.node.title}」`,
      ts: Date.now(),
    });
    res.json(updated);
  } catch (err: any) {
    handleRouteError(res, err, "更新连接器配置失败");
  }
});

projectsRouter.post("/:slug/connectors/:nodeId/sync", async (req, res) => {
  try {
    const slug = String(req.params.slug);
    const nodeId = String(req.params.nodeId);

    const synced = await withExclusiveResourceLock(
      normalizeResourceKey(slug, "dag:root"),
      webActor(req),
      { reason: `同步连接器 ${nodeId}` },
      async () => {
        const topology = await readTopology(slug);
        const idx = topology.nodes.findIndex((n) => n.id === nodeId);
        if (idx < 0) return { notFound: true as const };
        const node = topology.nodes[idx];
        const tasks = await listTasks(slug);
        const syncData = await runNodeConnectorSync(node, { tasks });
        if (!syncData) return { unsupported: true as const, nodeType: node.type };

        let finalNode = node;
        if (node.type === "bitbucket" && syncData.status === "connected") {
          const nextCfg = { ...(node.config || {}) };
          if (syncData.repo?.projectKey) nextCfg.projectKey = syncData.repo.projectKey;
          if (syncData.repo?.slug) nextCfg.repoSlug = syncData.repo.slug;
          if (syncData.defaultBranch) nextCfg.defaultBranch = syncData.defaultBranch;
          finalNode = {
            ...node,
            subtitle: syncData.repoDisplay || node.subtitle,
            config: nextCfg,
          };
          topology.nodes[idx] = finalNode;
          await writeTopology(slug, topology);
        }

        await writeConnectorCache(slug, nodeId, syncData, node.type);
        return {
          notFound: false as const,
          unsupported: false as const,
          rawNode: finalNode,
          node: redactNodeForClient(finalNode),
          data: syncData,
        };
      }
    );

    if (synced.notFound) {
      res.status(404).json({ error: "未找到该连接器节点" });
      return;
    }
    if (synced.unsupported) {
      res.status(400).json({ error: `节点类型 ${synced.nodeType} 不包含外部连接器` });
      return;
    }

    sseHub.broadcast(slug, "board_mutated", {
      slug,
      boards: ["topology"],
      entityIds: [nodeId],
      tool: "sync_connector_node",
      summary: `已同步「${synced.node.title}」实时数据`,
      ts: Date.now(),
    });

    // Fire-and-forget PR Eval Gate auto-interception if enabled on this Bitbucket node
    if (synced.rawNode?.type === "bitbucket" && synced.data?.status === "connected") {
      void getProjectIdBySlug(slug).then((pid) => {
        if (!pid) return;
        return autoInterceptChangedPrsOnSync({
          projectId: pid,
          projectSlug: slug,
          node: synced.rawNode,
          syncResult: synced.data as any,
          triggeredBy: `${req.currentUser?.name || "system"} · 同步拦截`,
        });
      }).catch(() => {});
    }

    res.json({ node: synced.node, data: synced.data });
  } catch (err: any) {
    handleRouteError(res, err, "同步连接器失败");
  }
});

projectsRouter.post("/:slug/undo", async (req, res) => {
  try {
    const slug = String(req.params.slug);
    const result = await withExclusiveResourceLock(
      normalizeResourceKey(slug, "global"),
      webActor(req),
      { reason: "撤销最近一次变更" },
      () => undoLastMutation(slug)
    );
    if (!result.undone) {
      res.status(404).json({ error: "没有可撤销的变更记录" });
      return;
    }
    sseHub.broadcast(slug, "board_mutated", {
      slug,
      boards: result.undone.boardsAffected.length
        ? result.undone.boardsAffected
        : ["tasks", "prd", "architecture"],
      tool: "undo_last_mutation",
      summary: `已撤销：${result.undone.summary}`,
      ts: Date.now(),
    });
    res.json(result);
  } catch (err: any) {
    handleRouteError(res, err, "撤销失败");
  }
});

// ======================== Admin-Only Project Member Addition ========================

projectsRouter.post("/:slug/members", requireSuperAdmin, async (req, res) => {
  try {
    const slug = String(req.params.slug);
    const { name, role, specialty, avatarColor } = req.body || {};
    if (!name || !String(name).trim()) {
      res.status(400).json({ error: "请填写成员姓名" });
      return;
    }
    const result = await withExclusiveResourceLock(
      normalizeResourceKey(slug, "global"),
      webActor(req),
      { reason: `添加项目成员 ${String(name).trim()}` },
      () =>
        addMemberToProjectAndSync(slug, {
          name: String(name),
          role: role ? String(role) : undefined,
          specialty: specialty ? String(specialty) : undefined,
          avatarColor: avatarColor ? String(avatarColor) : undefined,
        })
    );

    await recordAuditEvent(slug, {
      actor: req.currentUser!.name,
      tool: "add_project_member",
      summary: `添加项目成员「${result.member.name}」并生成专属邀请链接`,
      boardsAffected: ["tasks", "topology"],
      changedFiles: ["project:members"],
    });

    sseHub.broadcast(slug, "board_mutated", {
      slug,
      boards: ["tasks", "topology"],
      entityIds: ["node-tasks"],
      tool: "add_project_member",
      summary: `新增成员「${result.member.name}」`,
      ts: Date.now(),
    });

    res.status(201).json(result);
  } catch (err: any) {
    handleRouteError(res, err, "添加项目成员失败");
  }
});

// ======================== Distributed Exclusive Locks API ========================

projectsRouter.get("/:slug/locks", async (req, res) => {
  try {
    const slug = String(req.params.slug);
    const locks = await listActiveProjectLocks(slug);
    res.json({ slug, locks });
  } catch (err: any) {
    handleRouteError(res, err, "读取排他锁状态失败");
  }
});

projectsRouter.post("/:slug/locks/acquire", async (req, res) => {
  try {
    const slug = String(req.params.slug);
    const { resourceKey, ttlSeconds, reason } = req.body || {};
    const result = await acquireResourceLock({
      projectSlug: slug,
      resourceKey: resourceKey ? String(resourceKey) : "global",
      actor: webActor(req),
      ttlSeconds: ttlSeconds !== undefined ? Number(ttlSeconds) : 120,
      reason: reason ? String(reason) : "",
    });
    res.status(201).json(result);
  } catch (err: any) {
    handleRouteError(res, err, "申请排他锁失败");
  }
});

projectsRouter.delete("/:slug/locks", async (req, res) => {
  try {
    const slug = String(req.params.slug);
    const resourceKey =
      typeof req.query.resourceKey === "string"
        ? req.query.resourceKey
        : req.body?.resourceKey
        ? String(req.body.resourceKey)
        : undefined;
    const leaseToken =
      typeof req.query.leaseToken === "string"
        ? req.query.leaseToken
        : req.body?.leaseToken
        ? String(req.body.leaseToken)
        : undefined;
    const result = await releaseResourceLock({
      projectSlug: slug,
      resourceKey,
      leaseToken,
      actor: webActor(req),
      isSuperAdmin: Boolean(req.currentUser?.isSuperAdmin),
    });
    res.json(result);
  } catch (err: any) {
    handleRouteError(res, err, "释放排他锁失败");
  }
});
