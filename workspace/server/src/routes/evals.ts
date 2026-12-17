import crypto from "node:crypto";
import { Router, type NextFunction, type Request, type Response } from "express";
import { config } from "../config.js";
import { requireAuth } from "./auth.js";
import { getProjectIdBySlug, readTopology, writeConnectorCache } from "../store/project-store.js";
import { listTasks } from "../store/project-store.js";
import { runNodeConnectorSync } from "../nodes/registry.js";
import { fetchBitbucketPrEvalContext } from "../connectors/bitbucket.js";
import {
  applyEvalRunnerEvents,
  autoInterceptChangedPrsOnSync,
  cancelEvalRun,
  claimNextQueuedEvalRun,
  enqueuePrEvalRun,
  getEvalRunDetail,
  getEvalRunnerStatus,
  listNodeEvalOverview,
  recordRunnerHeartbeat,
  type EvalRunnerIncomingEvent,
} from "../store/eval-store.js";

function requireEvalRunnerAuth(req: Request, res: Response, next: NextFunction): void {
  const raw = String(req.header("authorization") || "").trim();
  const bearer = raw.toLowerCase().startsWith("bearer ") ? raw.slice(7).trim() : "";
  const headerSecret = String(req.header("x-moot-runner-secret") || "").trim();
  const provided = bearer || headerSecret;
  if (!provided || provided !== config.evalRunnerSecret) {
    res.status(401).json({ error: "Eval Runner 鉴权失败" });
    return;
  }
  next();
}

// ======================== 1. User-Facing Eval Gate APIs (/v1/projects/:slug/evals) ========================

export const projectEvalsRouter = Router({ mergeParams: true });
// Public read-only GET for shareable PR Eval Gate & DAG URLs; mutating actions require login
projectEvalsRouter.use((req, res, next) => {
  if (req.method === "GET" || req.method === "HEAD" || req.method === "OPTIONS") {
    next();
    return;
  }
  requireAuth(req, res, next);
});

projectEvalsRouter.get("/nodes/:nodeId/runs", async (req, res) => {
  try {
    const slug = String((req.params as any).slug);
    const nodeId = String(req.params.nodeId);
    const projectId = await getProjectIdBySlug(slug);
    if (!projectId) {
      res.status(404).json({ error: "项目不存在" });
      return;
    }
    const overview = await listNodeEvalOverview(projectId, nodeId);
    res.json(overview);
  } catch (err: any) {
    res.status(400).json({ error: err?.message || "读取 PR 评测列表失败" });
  }
});

projectEvalsRouter.get("/runs/:runId", async (req, res) => {
  try {
    const slug = String((req.params as any).slug);
    const runId = String(req.params.runId);
    const projectId = await getProjectIdBySlug(slug);
    if (!projectId) {
      res.status(404).json({ error: "项目不存在" });
      return;
    }
    const detail = await getEvalRunDetail(projectId, runId);
    if (!detail) {
      res.status(404).json({ error: "未找到该评测运行记录" });
      return;
    }
    res.json({
      ...detail,
      runnerStatus: getEvalRunnerStatus(),
    });
  } catch (err: any) {
    res.status(400).json({ error: err?.message || "读取评测详情失败" });
  }
});

projectEvalsRouter.post("/nodes/:nodeId/prs/:prId/run", async (req, res) => {
  try {
    const slug = String((req.params as any).slug);
    const nodeId = String(req.params.nodeId);
    const prId = String(req.params.prId);
    const tierMode = req.body?.tierMode === "full" ? "full" : "diff";

    const projectId = await getProjectIdBySlug(slug);
    if (!projectId) {
      res.status(404).json({ error: "项目不存在" });
      return;
    }
    const topology = await readTopology(slug);
    const node = topology.nodes.find((n) => n.id === nodeId);
    if (!node || node.type !== "bitbucket") {
      res.status(404).json({ error: "未找到该代码交付节点" });
      return;
    }

    const prCtx = await fetchBitbucketPrEvalContext(node.config || {}, prId);
    const run = await enqueuePrEvalRun({
      projectId,
      projectSlug: slug,
      nodeId,
      prId: prCtx.prId,
      prTitle: prCtx.title,
      sourceBranch: prCtx.sourceBranch,
      targetBranch: prCtx.targetBranch,
      sourceCommit: prCtx.sourceCommit,
      targetCommit: prCtx.targetCommit,
      changedFiles: prCtx.changedFiles,
      conflicted: prCtx.conflicted,
      triggerSource: "manual",
      triggeredBy: req.currentUser?.name || "member",
      tierMode,
    });

    res.status(201).json({ run, runnerStatus: getEvalRunnerStatus() });
  } catch (err: any) {
    res.status(400).json({ error: err?.message || "触发 PR 自动化评测失败" });
  }
});

projectEvalsRouter.post("/runs/:runId/cancel", async (req, res) => {
  try {
    const slug = String((req.params as any).slug);
    const runId = String(req.params.runId);
    const projectId = await getProjectIdBySlug(slug);
    if (!projectId) {
      res.status(404).json({ error: "项目不存在" });
      return;
    }
    const run = await cancelEvalRun(projectId, runId);
    if (!run) {
      res.status(404).json({ error: "未找到该评测运行记录" });
      return;
    }
    res.json({ run });
  } catch (err: any) {
    res.status(400).json({ error: err?.message || "中止评测失败" });
  }
});

// ======================== 2. Bitbucket Server Webhook Receiver (/v1/webhooks/bitbucket/:slug/:nodeId) ========================

export const bitbucketWebhookRouter = Router();

bitbucketWebhookRouter.post("/:slug/:nodeId", async (req, res) => {
  try {
    const slug = String((req.params as any).slug);
    const nodeId = String(req.params.nodeId);
    const eventKey = String(req.header("x-event-key") || req.body?.eventKey || "").trim();

    if (eventKey === "diagnostics:ping") {
      res.json({ ok: true, event: "diagnostics:ping" });
      return;
    }

    const projectId = await getProjectIdBySlug(slug);
    if (!projectId) {
      res.status(404).json({ error: "项目不存在" });
      return;
    }
    const topology = await readTopology(slug);
    const node = topology.nodes.find((n) => n.id === nodeId);
    if (!node || node.type !== "bitbucket") {
      res.status(404).json({ error: "未找到该 Bitbucket 节点" });
      return;
    }

    // Optional HMAC-SHA256 verification if webhookSecret is configured on the node
    const webhookSecret = String(node.config?.webhookSecret || "").trim();
    const hubSig = String(req.header("x-hub-signature") || "").trim();
    if (webhookSecret && hubSig) {
      const expected =
        "sha256=" +
        crypto.createHmac("sha256", webhookSecret).update(JSON.stringify(req.body || {})).digest("hex");
      if (hubSig !== expected) {
        res.status(401).json({ error: "Webhook 签名校验失败" });
        return;
      }
    }

    // Refresh Bitbucket PR snapshot asynchronously
    const tasks = await listTasks(slug).catch(() => []);
    void runNodeConnectorSync(node, { tasks })
      .then((syncData) => {
        if (syncData) return writeConnectorCache(slug, nodeId, syncData, node.type);
      })
      .catch(() => {});

    const prObj = req.body?.pullRequest || req.body?.pullrequest;
    const prId = prObj?.id !== undefined ? String(prObj.id) : "";
    const interceptEvents = new Set([
      "pr:opened",
      "pr:from_ref_updated",
      "pr:modified",
      "pullrequest:created",
      "pullrequest:updated",
    ]);

    if (!prId || (eventKey && !interceptEvents.has(eventKey))) {
      res.json({ ok: true, ignored: true, eventKey });
      return;
    }

    const prCtx = await fetchBitbucketPrEvalContext(node.config || {}, prId);
    const tierMode = node.config?.evalDefaultTier === "full" ? "full" : "diff";
    const run = await enqueuePrEvalRun({
      projectId,
      projectSlug: slug,
      nodeId,
      prId: prCtx.prId,
      prTitle: prCtx.title,
      sourceBranch: prCtx.sourceBranch,
      targetBranch: prCtx.targetBranch,
      sourceCommit: prCtx.sourceCommit,
      targetCommit: prCtx.targetCommit,
      changedFiles: prCtx.changedFiles,
      conflicted: prCtx.conflicted,
      triggerSource: "webhook",
      triggeredBy: `Bitbucket Webhook (${eventKey || "pr_updated"})`,
      tierMode,
    });

    res.status(202).json({ ok: true, runId: run.id, prId: run.prId, status: run.status });
  } catch (err: any) {
    res.status(400).json({ error: err?.message || "处理 Bitbucket Webhook 失败" });
  }
});

// ======================== 3. Internal Eval Runner Worker APIs (/v1/eval-runner) ========================

export const evalRunnerRouter = Router();
evalRunnerRouter.use(requireEvalRunnerAuth);

evalRunnerRouter.post("/heartbeat", (req, res) => {
  const status = recordRunnerHeartbeat({
    runnerId: String(req.body?.runnerId || "eval-runner"),
    host: String(req.body?.host || "moss-dev-2"),
    concurrency: Number(req.body?.concurrency || 2),
    activeRunIds: Array.isArray(req.body?.activeRunIds) ? req.body.activeRunIds : [],
  });
  res.json({ ok: true, status });
});

evalRunnerRouter.post("/claim", async (req, res) => {
  try {
    const runnerId = String(req.body?.runnerId || "eval-runner");
    const job = await claimNextQueuedEvalRun(runnerId);
    res.json({ job });
  } catch (err: any) {
    res.status(500).json({ error: err?.message || "领单失败" });
  }
});

evalRunnerRouter.post("/runs/:runId/events", async (req, res) => {
  try {
    const runId = String(req.params.runId);
    const events: EvalRunnerIncomingEvent[] = Array.isArray(req.body?.events)
      ? req.body.events
      : req.body?.event
      ? [req.body.event]
      : [];
    if (!events.length) {
      res.json({ ok: true, canceled: false });
      return;
    }
    const result = await applyEvalRunnerEvents(runId, events);
    res.json({ ok: true, ...result });
  } catch (err: any) {
    res.status(500).json({ error: err?.message || "写入评测事件失败" });
  }
});

// Helper exported for projects.ts sync hook
export { autoInterceptChangedPrsOnSync };
