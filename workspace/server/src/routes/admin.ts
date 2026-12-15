import { Router } from "express";
import { requireSuperAdmin } from "./auth.js";
import { ALL_ATOMIC_PRIMITIVES, DATA_PRIMITIVES, VIEW_PRIMITIVES } from "../primitives/catalog.js";
import { isBuiltinBlueprintId, listAllBlueprints } from "../nodes/registry.js";
import { deleteCustomBlueprint } from "../store/blueprint-store.js";
import { getActiveVisualSpaceConfig } from "../store/visual-space-store.js";
import { listConnectors } from "../store/connector-catalog-store.js";
import {
  ADMIN_SSE_CHANNEL,
  dispatchBlueprintAssembly,
  listActiveAssemblyJobs,
  type AdminStudioSection,
} from "../agent/blueprint-runtime.js";
import { sseHub } from "../sse/hub.js";

export const adminRouter = Router();

adminRouter.use(requireSuperAdmin);

adminRouter.get("/studio", async (_req, res) => {
  const [visualSpace, connectors, blueprints] = await Promise.all([
    getActiveVisualSpaceConfig(),
    listConnectors(),
    listAllBlueprints(),
  ]);
  res.json({
    visualSpace,
    connectors,
    primitives: {
      all: ALL_ATOMIC_PRIMITIVES,
      view: VIEW_PRIMITIVES,
      data: DATA_PRIMITIVES,
    },
    blueprints,
    activeJobs: listActiveAssemblyJobs(),
  });
});

adminRouter.post("/blueprints/assemble", async (req, res) => {
  const { text, section, targetBlueprintId, targetConnectorId } = req.body || {};
  const prompt = String(text || "").trim();
  if (!prompt) {
    res.status(400).json({ error: "请描述你的配置或组件构想" });
    return;
  }
  const validSection: AdminStudioSection =
    section === "visual-space" || section === "connectors" ? section : "blueprints";
  const result = dispatchBlueprintAssembly({
    actorName: req.currentUser!.name,
    text: prompt,
    section: validSection,
    targetBlueprintId: targetBlueprintId ? String(targetBlueprintId) : undefined,
    targetConnectorId: targetConnectorId ? String(targetConnectorId) : undefined,
  });
  res.status(202).json(result);
});

adminRouter.delete("/blueprints/:id", async (req, res) => {
  const id = String(req.params.id);
  if (isBuiltinBlueprintId(id)) {
    res.status(400).json({ error: "内置核心蓝图受保护，不可删除" });
    return;
  }
  const ok = await deleteCustomBlueprint(id);
  if (!ok) {
    res.status(404).json({ error: "未找到该自定义分子蓝图" });
    return;
  }
  const blueprints = await listAllBlueprints();
  sseHub.broadcast(ADMIN_SSE_CHANNEL, "blueprint_mutated", {
    deletedId: id,
    blueprints,
    ts: Date.now(),
  });
  sseHub.broadcast("*", "blueprint_mutated", {
    deletedId: id,
    ts: Date.now(),
  });
  res.json({ ok: true, blueprints });
});
