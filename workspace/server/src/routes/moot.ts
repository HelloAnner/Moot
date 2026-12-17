import { Router } from "express";
import { requireAuth } from "./auth.js";
import { getProjectMeta, readChatHistory } from "../store/project-store.js";
import {
  getConversationTraceDetail,
  listConversationTraces,
} from "../store/trace-store.js";
import { listAllSkills, registerCustomSkill } from "../store/skill-store.js";
import { isMootBusy, listActiveJobs, resetMootSession, sendMessageToMoot } from "../agent/moot-runtime.js";
import { resolveMootModel } from "../agent/model-resolver.js";
import type { BoardId } from "../types.js";

export const mootRouter = Router();

// Public read-only active job ring telemetry (no prompt/trace/chat leakage)
mootRouter.get("/projects/:slug/jobs", async (req, res) => {
  const slug = String(req.params.slug);
  const meta = await getProjectMeta(slug);
  if (!meta) {
    res.status(404).json({ error: "项目不存在" });
    return;
  }
  res.json({ jobs: listActiveJobs(slug) });
});

mootRouter.use(requireAuth);

mootRouter.get("/skills", async (_req, res) => {
  const skills = await listAllSkills();
  res.json({
    skills: skills.map(({ content: _omit, ...rest }) => rest),
  });
});

mootRouter.post("/skills", async (req, res) => {
  try {
    const { name, purpose, body, pack } = req.body || {};
    if (!name || !body) {
      res.status(400).json({ error: "请提供技能名称与 SKILL.md 内容" });
      return;
    }
    const created = await registerCustomSkill({
      name: String(name),
      purpose: String(purpose || name),
      body: String(body),
      pack: pack ? String(pack) : "custom",
    });
    const { content: _omit, ...summary } = created;
    res.status(201).json({ skill: summary });
  } catch (err: any) {
    res.status(400).json({ error: err?.message || "注册技能失败" });
  }
});

mootRouter.get("/status", async (_req, res) => {
  try {
    const runtime = await resolveMootModel();
    const skills = await listAllSkills();
    res.json({
      ready: true,
      model: runtime.label,
      skillCount: skills.length,
    });
  } catch (err: any) {
    res.json({
      ready: false,
      error: err?.message || "LLM 未配置",
      skillCount: (await listAllSkills()).length,
    });
  }
});

mootRouter.get("/projects/:slug/history", async (req, res) => {
  const slug = String(req.params.slug);
  const sessionId = String(req.query.sessionId || "main");
  const meta = await getProjectMeta(slug);
  if (!meta) {
    res.status(404).json({ error: "项目不存在" });
    return;
  }
  const messages = await readChatHistory(slug, sessionId);
  res.json({
    messages,
    busy: isMootBusy(slug),
    jobs: listActiveJobs(slug),
  });
});

mootRouter.post("/projects/:slug/chat", async (req, res) => {
  try {
    const slug = String(req.params.slug);
    const meta = await getProjectMeta(slug);
    if (!meta) {
      res.status(404).json({ error: "项目不存在" });
      return;
    }
    const user = req.currentUser!;
    const {
      text,
      activeBoard,
      focusedEntityId,
      focusContext,
      mode,
      sessionId,
      attachedPrd,
      attachedArchNotes,
    } = req.body || {};

    const chunks: string[] = [];
    if (text && String(text).trim()) chunks.push(String(text).trim());
    if (attachedPrd && String(attachedPrd).trim()) {
      chunks.push(
        `\n\n【附带外部 PRD 文档内容（请沉淀至 prd/PRD.md 并按需联动更新架构图、契约与任务纸条）】\n\`\`\`markdown\n${String(
          attachedPrd
        ).trim()}\n\`\`\``
      );
    }
    if (attachedArchNotes && String(attachedArchNotes).trim()) {
      chunks.push(
        `\n\n【附带人类架构思路与约束】\n${String(attachedArchNotes).trim()}`
      );
    }

    const finalPrompt = chunks.join("\n").trim();
    if (!finalPrompt) {
      res.status(400).json({ error: "请输入内容或附带 PRD 文档" });
      return;
    }

    const result = await sendMessageToMoot({
      slug,
      senderId: user.id,
      senderName: user.name,
      text: finalPrompt,
      activeBoard: activeBoard as BoardId | undefined,
      focusedEntityId: focusedEntityId ? String(focusedEntityId) : undefined,
      focusContext:
        focusContext && typeof focusContext === "object"
          ? {
              canvasKind: focusContext.canvasKind ? String(focusContext.canvasKind) : undefined,
              canvasNodeId: focusContext.canvasNodeId ? String(focusContext.canvasNodeId) : undefined,
              canvasTitle: focusContext.canvasTitle ? String(focusContext.canvasTitle) : undefined,
              canvasDepth:
                typeof focusContext.canvasDepth === "number" ? focusContext.canvasDepth : undefined,
              scopeType: String(focusContext.scopeType || "root"),
              scopeId: focusContext.scopeId ? String(focusContext.scopeId) : undefined,
              scopeLabel: focusContext.scopeLabel ? String(focusContext.scopeLabel) : undefined,
              breadcrumb: Array.isArray(focusContext.breadcrumb)
                ? focusContext.breadcrumb.map((b: any) => String(b))
                : undefined,
              visibleItemIds: Array.isArray(focusContext.visibleItemIds)
                ? focusContext.visibleItemIds.map((x: any) => String(x)).slice(0, 40)
                : undefined,
            }
          : undefined,
      mode: mode === "steer" || mode === "followUp" ? mode : "auto",
      sessionId: sessionId ? String(sessionId) : "main",
    });

    res.status(202).json(result);
  } catch (err: any) {
    res.status(500).json({ error: err?.message || "Moot 对话失败" });
  }
});

mootRouter.get("/projects/:slug/traces", async (req, res) => {
  const slug = String(req.params.slug);
  const meta = await getProjectMeta(slug);
  if (!meta) {
    res.status(404).json({ error: "项目不存在" });
    return;
  }
  const limit = req.query.limit ? Number(req.query.limit) : 30;
  const canvasNodeId = req.query.canvasNodeId ? String(req.query.canvasNodeId) : undefined;
  const traces = await listConversationTraces(slug, { limit, canvasNodeId });
  res.json({ traces });
});

mootRouter.get("/projects/:slug/traces/:traceId", async (req, res) => {
  const slug = String(req.params.slug);
  const trace = await getConversationTraceDetail(slug, String(req.params.traceId));
  if (!trace) {
    res.status(404).json({ error: "未找到该对话 Trace 记录" });
    return;
  }
  res.json({ trace });
});

mootRouter.post("/projects/:slug/reset", async (req, res) => {
  const slug = String(req.params.slug);
  const sessionId = String(req.body?.sessionId || "main");
  await resetMootSession(slug, sessionId);
  res.json({ ok: true });
});
