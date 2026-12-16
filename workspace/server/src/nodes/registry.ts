import type {
  ComponentBlueprint,
  FlowNodeType,
  SpatialFlowNode,
  SpatialScope,
  TaskMemo,
} from "../types.js";
import { runDataPrimitiveSync } from "../primitives/catalog.js";
import {
  BUILTIN_BLUEPRINTS,
  getBlueprintById,
  isBuiltinBlueprintId,
  listStoredBlueprints,
} from "../store/blueprint-store.js";

export { BUILTIN_BLUEPRINTS, isBuiltinBlueprintId };

export async function listAllBlueprints(scope?: SpatialScope): Promise<ComponentBlueprint[]> {
  const all = await listStoredBlueprints();
  if (!scope) return all;
  return all.filter((item) => item.allowedScopes.includes(scope));
}

export async function getBlueprintByType(type: string): Promise<ComponentBlueprint | null> {
  return getBlueprintById(type);
}

export function sanitizeNodeConfig(
  blueprint: ComponentBlueprint,
  rawConfig?: Record<string, any>
): Record<string, any> {
  if (!rawConfig || typeof rawConfig !== "object") return {};
  const schemaKeys = (blueprint.configSchema || []).map((f) => f.key);
  const allowed = new Set(schemaKeys);
  allowed.add("displayBlueprintId");
  const restrictKeys = schemaKeys.length > 0;
  const out: Record<string, any> = {};
  for (const [k, v] of Object.entries(rawConfig)) {
    if (restrictKeys && !allowed.has(k)) continue;
    if (v === undefined || v === null) continue;
    if (typeof v === "string") {
      const str = v.trim();
      if (str) out[k] = str;
    } else if (typeof v === "boolean" || typeof v === "number") {
      out[k] = v;
    } else if (Array.isArray(v)) {
      out[k] = v.filter((item) => item !== undefined && item !== null);
    } else if (typeof v === "object") {
      out[k] = v;
    }
  }
  return out;
}

export async function validateFlowNodeCreation(
  rawType: string,
  existingNodes: SpatialFlowNode[],
  targetId?: string
): Promise<
  { ok: true; blueprint: ComponentBlueprint; type: FlowNodeType } | { ok: false; error: string }
> {
  const normalized = String(rawType || "").trim().toLowerCase();
  const blueprint = await getBlueprintByType(normalized);
  const rootSupported = (await listAllBlueprints("root"))
    .map((s) => `${s.type}(${s.label})`)
    .join("、");

  if (!blueprint) {
    return {
      ok: false,
      error: `系统暂不支持「${rawType}」节点类型，禁止凭空创建。当前一级业务流程支持：${rootSupported}`,
    };
  }
  if (!blueprint.allowedScopes.includes("root")) {
    return {
      ok: false,
      error: `「${blueprint.label}」(${blueprint.type}) 仅允许创建在 ${blueprint.allowedScopes.join("/")} 层级中，不能直接放在一级全景流。`,
    };
  }
  if (blueprint.cardinality === "singleton") {
    const dup = existingNodes.find((n) => n.type === blueprint.type && n.id !== targetId);
    if (dup) {
      return {
        ok: false,
        error: `「${blueprint.label}」为单例节点（已存在 ${dup.id}），请直接更新已有节点而不要重复创建。`,
      };
    }
  }
  return { ok: true, blueprint, type: blueprint.type };
}

export async function runNodeConnectorSync(
  node: SpatialFlowNode,
  options?: { tasks?: TaskMemo[] }
): Promise<Record<string, any> | null> {
  const bp = await getBlueprintByType(node.type);
  if (!bp || (!bp.hasConnector && !bp.connectorType)) return null;
  const primitiveId =
    bp.connectorType === "bitbucket"
      ? "connector:bitbucket"
      : bp.connectorType === "webhook"
      ? "connector:webhook"
      : bp.dataPrimitive;
  return runDataPrimitiveSync(primitiveId, node.config || {}, options);
}
