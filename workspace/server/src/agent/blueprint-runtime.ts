import crypto from "node:crypto";
import { Agent, type AgentTool } from "@earendil-works/pi-agent-core";
import type {
  BlueprintDataSchema,
  DataModelKind,
  RecommendedEdgeSpec,
  SpatialNodeAccent,
  VisualSpaceTokens,
} from "../types.js";
import {
  deleteCustomBlueprint,
  normalizeBlueprintId,
  saveCustomBlueprint,
} from "../store/blueprint-store.js";
import {
  getActiveVisualSpaceConfig,
  updateVisualSpaceConfig,
} from "../store/visual-space-store.js";
import {
  listConnectors,
  upsertConnectorItem,
} from "../store/connector-catalog-store.js";
import { isBuiltinBlueprintId, listAllBlueprints } from "../nodes/registry.js";
import { sseHub } from "../sse/hub.js";
import { resolveMootModel } from "./model-resolver.js";

export const ADMIN_SSE_CHANNEL = "__admin__";

export type AdminStudioSection = "visual-space" | "connectors" | "blueprints";

export interface BlueprintAssemblyJob {
  jobId: string;
  section: AdminStudioSection;
  actorName: string;
  targetBlueprintId?: string;
  targetConnectorId?: string;
  phase:
    | "analyzing"
    | "designing_schema"
    | "crafting_ui"
    | "seeding_preview"
    | "completed"
    | "error";
  statusLabel: string;
  assembledBlueprintIds: string[];
  startedAt: string;
}

const activeAssemblyJobs = new Map<string, BlueprintAssemblyJob>();

export function listActiveAssemblyJobs(): BlueprintAssemblyJob[] {
  return Array.from(activeAssemblyJobs.values());
}

function textResult(text: string, details: Record<string, unknown> = {}, isError = false) {
  return {
    content: [{ type: "text" as const, text }],
    details,
    isError,
  };
}

function broadcastStage(job: BlueprintAssemblyJob, extra: Record<string, any> = {}) {
  sseHub.broadcast(ADMIN_SSE_CHANNEL, "blueprint_assembly_stage", {
    job,
    activeJobs: listActiveAssemblyJobs(),
    ts: Date.now(),
    ...extra,
  });
}

const VALID_ACCENTS = new Set<SpatialNodeAccent>([
  "blue",
  "emerald",
  "amber",
  "violet",
  "cyan",
  "slate",
  "rose",
]);

function createAdminStudioTools(job: BlueprintAssemblyJob): AgentTool<any>[] {
  return [
    {
      name: "get_visual_space_config",
      label: "读取全局视觉空间美学配置",
      description: "查看当前生效的《天鹅挽歌》视觉空间令牌与参考母版。",
      parameters: { type: "object", properties: {} },
      execute: async () => {
        const cfg = await getActiveVisualSpaceConfig();
        return textResult(JSON.stringify(cfg, null, 2));
      },
    },
    {
      name: "update_visual_space_config",
      label: "更新全局视觉空间美学令牌",
      description: "调整全站画布底色、微点阵、卡片圆角、留白密度或流光色带，实时同步到全部工作台。",
      parameters: {
        type: "object",
        properties: {
          name: { type: "string" },
          description: { type: "string" },
          tokens: {
            type: "object",
            properties: {
              canvasBg: { type: "string" },
              dotColor: { type: "string" },
              dotGapPx: { type: "number" },
              surfaceBg: { type: "string" },
              surfaceRadiusPx: { type: "number" },
              accentPrimary: { type: "string" },
              glowPalette: { type: "array", items: { type: "string" } },
              density: { type: "string", enum: ["airy", "balanced", "compact"] },
              typographyScale: { type: "string", enum: ["editorial", "studio", "crisp"] },
            },
          },
        },
      },
      execute: async (
        _id,
        params: { name?: string; description?: string; tokens?: Partial<VisualSpaceTokens> }
      ) => {
        job.phase = "crafting_ui";
        job.statusLabel = "正在调校《天鹅挽歌》全局美学令牌…";
        broadcastStage(job);

        const updated = await updateVisualSpaceConfig({
          name: params.name,
          description: params.description,
          tokens: params.tokens,
        });

        sseHub.broadcast(ADMIN_SSE_CHANNEL, "visual_space_mutated", {
          visualSpace: updated,
          ts: Date.now(),
        });
        sseHub.broadcast("*", "visual_space_mutated", {
          visualSpace: updated,
          ts: Date.now(),
        });
        return textResult(`已更新全局视觉空间「${updated.name}」。`);
      },
    },
    {
      name: "list_connectors",
      label: "检视外部原子连接器目录",
      description: "查看所有可用及规划中的外部连接器及其暴露的 outputSchema 与样例数据。",
      parameters: { type: "object", properties: {} },
      execute: async () => {
        const items = await listConnectors();
        const lines = items.map(
          (c) =>
            `- \`${c.id}\`「${c.name}」[${c.category} · ${c.status}]：${c.tagline} | 输出字段：${Object.keys(c.outputSchema).join(", ")}`
        );
        return textResult(lines.join("\n"));
      },
    },
    {
      name: "upsert_connector_config",
      label: "新增或更新外部连接器定义",
      description: "注册新的外部连接器生态能力或更新已有连接器的默认配置与样例数据。",
      parameters: {
        type: "object",
        properties: {
          id: { type: "string" },
          category: { type: "string", enum: ["code", "project", "docs", "ops"] },
          name: { type: "string" },
          tagline: { type: "string" },
          description: { type: "string" },
          status: { type: "string", enum: ["active", "planned"] },
          icon: { type: "string" },
          accent: { type: "string" },
          default_config: { type: "object" },
          output_schema: { type: "object" },
          sample_payload: { type: "object" },
        },
        required: ["id"],
      },
      execute: async (_id, params: any) => {
        job.phase = "designing_schema";
        job.statusLabel = `正在配置连接器「${params.name || params.id}」…`;
        broadcastStage(job);

        const saved = await upsertConnectorItem({
          id: params.id,
          category: params.category,
          name: params.name,
          tagline: params.tagline,
          description: params.description,
          status: params.status,
          icon: params.icon,
          accent: params.accent,
          defaultConfig: params.default_config,
          outputSchema: params.output_schema,
          samplePayload: params.sample_payload,
        });
        const all = await listConnectors();
        sseHub.broadcast(ADMIN_SSE_CHANNEL, "connectors_mutated", {
          connector: saved,
          connectors: all,
          ts: Date.now(),
        });
        return textResult(`已更新连接器「${saved.name}」(${saved.id})。`);
      },
    },
    {
      name: "list_component_blueprints",
      label: "查看已有组件蓝图与数据契约",
      description: "查看全局所有内置与自定义组件蓝图、数据契约和层级关系。",
      parameters: { type: "object", properties: {} },
      execute: async () => {
        const all = await listAllBlueprints();
        const lines = all.map(
          (b) =>
            `- \`${b.id}\`「${b.name}」[${b.builtin ? "内置" : "自定义"} v${b.version}] | model:${b.dataModelKind} | connector:${b.connectorType || "无"} | scopes:[${b.allowedScopes.join(",")}] | children:[${b.allowedChildren.join(",")}] | fields:[${(b.dataSchema?.fields || []).map((f) => f.key).join(",")}]`
        );
        return textResult(lines.join("\n"));
      },
    },
    {
      name: "upsert_component_blueprint",
      label: "创造或重塑高自由度空间组件蓝图",
      description:
        "同时定义组件的【外貌：surface_code 画布态 JSX + interior_code 进入态 JSX】、【PostgreSQL 数据存储契约：data_model_kind + data_schema + filling_instructions】以及【真实场景 preview_mock 数据】，落库 PostgreSQL 并实时刷新实景预览舞台。",
      parameters: {
        type: "object",
        properties: {
          id: {
            type: "string",
            description: "英文短标识（下划线风格，如 release_gate、load_test_radar、adr_vault）",
          },
          name: { type: "string", description: "组件中文名称（2-8 字，优雅克制）" },
          description: { type: "string", description: "一句话说明该组件的业务用途与视觉氛围" },
          icon: {
            type: "string",
            description:
              "Lucide 图标名：shield-check / rocket / activity / gauge / bug / file-text / layers / git-branch / cpu / database / sparkles / compass / inbox / check-circle / flame / radio",
          },
          accent: {
            type: "string",
            enum: ["blue", "emerald", "amber", "violet", "cyan", "slate", "rose"],
          },
          data_model_kind: {
            type: "string",
            enum: ["collection", "document", "graph", "stream", "connector", "metrics"],
            description: "组件在 PostgreSQL 绑定的数据模型类型（绝大多数自定义业务组件用 collection / metrics / stream）",
          },
          connector_type: {
            type: "string",
            description: "可选：挂载的外部连接器 ID（如 bitbucket、webhook）",
          },
          allowed_scopes: {
            type: "array",
            items: { type: "string" },
            description: "允许挂载的父级空间，一级全景节点填 [\"root\"]，下级子组件填父蓝图 ID",
          },
          allowed_children: {
            type: "array",
            items: { type: "string" },
            description: "进入后允许创建的下一级子组件蓝图 ID 列表",
          },
          cardinality: { type: "string", enum: ["singleton", "multi"] },
          default_subtitle: { type: "string", description: "画布外立面极简副标题" },
          data_schema: {
            type: "object",
            description: "严格定义 PostgreSQL node_records 中每条数据的分组、状态枚举与 payload 字段契约，直接指导项目统筹者 Moot 调工具填数！",
            properties: {
              recordKind: {
                type: "string",
                enum: ["card", "metric", "event", "graph_node", "kv", "document", "connector"],
              },
              groupLabel: { type: "string", description: "分组维度名称，如「检查阶段」「环境」「风险域」" },
              allowedGroups: { type: "array", items: { type: "string" } },
              allowedStatuses: { type: "array", items: { type: "string" } },
              fields: {
                type: "array",
                items: {
                  type: "object",
                  properties: {
                    key: { type: "string" },
                    label: { type: "string" },
                    type: {
                      type: "string",
                      enum: ["string", "number", "boolean", "enum", "string[]", "markdown", "date", "url"],
                    },
                    required: { type: "boolean" },
                    enumValues: { type: "array", items: { type: "string" } },
                    description: { type: "string" },
                    example: { type: "string" },
                  },
                  required: ["key", "label", "type", "description"],
                },
              },
            },
            required: ["recordKind", "fields"],
          },
          filling_instructions: {
            type: "string",
            description: "写给项目统筹者 Moot 的填数操作规范：收到 PRD、架构或上传压缩包时，如何抽取并填充本组件的 PostgreSQL 记录。",
          },
          recommended_edges: {
            type: "array",
            items: {
              type: "object",
              properties: {
                direction: { type: "string", enum: ["from", "to"] },
                peerType: { type: "string" },
                label: { type: "string" },
                kind: { type: "string", enum: ["flow", "sync", "event", "feedback", "webhook"] },
                dashed: { type: "boolean" },
              },
              required: ["direction", "peerType", "label", "kind"],
            },
          },
          surface_code: {
            type: "string",
            description:
              "画布悬浮态 React JSX 组件代码（函数签名：function Surface({ node, records, connector, stats, SwanUI, Icons, onEnter }) { ... return (<div ...>...</div>); }）。必须精致克制、符合《天鹅挽歌》亮白柔雾悬浮美学，禁止深黑底色与廉价霓虹，直接消费真实 records/stats 数据。",
          },
          interior_code: {
            type: "string",
            description:
              "双击进入后内部空间 React JSX 组件代码（函数签名：function Interior({ node, records, connector, stats, SwanUI, Icons, onSelectRecord, onSyncConnector }) { ... return (<div ...>...</div>); }）。发挥最高视觉创造力（可含电影感大号 KPI、细光带进度、自定义 SVG 图表、状态筛选、悬浮卡群、交互式抽屉等），直接消费真实 records 数据。",
          },
          preview_mock: {
            type: "object",
            description:
              "真实产研场景 Mock 数据，必须包含 `records` 数组（4-8 条逼真记录，每条含 id, recordKind, groupKey, title, status, ownerName, summary, bodyMd, tags, payload，且 payload 严格对齐 data_schema.fields），以及可选 `connector` 与 `summary`。",
          },
        },
        required: [
          "id",
          "name",
          "description",
          "data_model_kind",
          "allowed_scopes",
          "data_schema",
          "filling_instructions",
          "surface_code",
          "interior_code",
          "preview_mock",
        ],
      },
      execute: async (_id, params: any) => {
        const safeId = normalizeBlueprintId(params.id);

        job.phase = "designing_schema";
        job.statusLabel = `正在定义「${params.name}」的 PostgreSQL 数据契约…`;
        broadcastStage(job);

        const accent: SpatialNodeAccent =
          params.accent && VALID_ACCENTS.has(params.accent as SpatialNodeAccent)
            ? (params.accent as SpatialNodeAccent)
            : "cyan";

        const dataModelKind = (params.data_model_kind || "collection") as DataModelKind;
        const dataSchema: BlueprintDataSchema = {
          recordKind: params.data_schema?.recordKind || "card",
          groupLabel: params.data_schema?.groupLabel,
          allowedGroups: Array.isArray(params.data_schema?.allowedGroups)
            ? params.data_schema.allowedGroups
            : undefined,
          allowedStatuses: Array.isArray(params.data_schema?.allowedStatuses)
            ? params.data_schema.allowedStatuses
            : undefined,
          fields: Array.isArray(params.data_schema?.fields) ? params.data_schema.fields : [],
        };

        job.phase = "crafting_ui";
        job.statusLabel = `正在编织「${params.name}」双态空间视觉代码…`;
        broadcastStage(job);

        const saved = await saveCustomBlueprint({
          id: safeId,
          name: String(params.name).trim(),
          description: String(params.description || "").trim(),
          icon: String(params.icon || "sparkles").trim(),
          accent,
          viewPrimitive: "custom",
          dataPrimitive:
            params.connector_type === "bitbucket"
              ? "connector:bitbucket"
              : params.connector_type
              ? "connector:webhook"
              : dataModelKind === "document"
              ? "storage:markdown"
              : dataModelKind === "graph"
              ? "storage:graph"
              : dataModelKind === "stream"
              ? "storage:stream"
              : "storage:collection",
          dataModelKind,
          connectorType: params.connector_type ? String(params.connector_type).trim() : undefined,
          allowedScopes: Array.isArray(params.allowed_scopes) && params.allowed_scopes.length > 0
            ? params.allowed_scopes
            : ["root"],
          allowedChildren: Array.isArray(params.allowed_children) ? params.allowed_children : [],
          cardinality: params.cardinality === "singleton" ? "singleton" : "multi",
          defaultTitle: String(params.name).trim(),
          defaultSubtitle: params.default_subtitle?.trim() || undefined,
          defaultSize: { w: 308, h: 256 },
          hasConnector: Boolean(params.connector_type),
          configSchema: [],
          dataSchema,
          fillingInstructions: String(params.filling_instructions || "").trim(),
          recommendedEdges: Array.isArray(params.recommended_edges)
            ? (params.recommended_edges as RecommendedEdgeSpec[])
            : [],
          surfaceCode: String(params.surface_code || "").trim(),
          interiorCode: String(params.interior_code || "").trim(),
          previewMock:
            params.preview_mock && typeof params.preview_mock === "object"
              ? params.preview_mock
              : {},
          agentHint: String(params.filling_instructions || "").slice(0, 140),
        });

        job.phase = "seeding_preview";
        job.statusLabel = `已注入真实场景 Mock 数据，正在点亮「${saved.name}」实景预览…`;
        if (!job.assembledBlueprintIds.includes(saved.id)) {
          job.assembledBlueprintIds.push(saved.id);
        }

        const allBlueprints = await listAllBlueprints();
        sseHub.broadcast(ADMIN_SSE_CHANNEL, "blueprint_mutated", {
          blueprint: saved,
          blueprints: allBlueprints,
          job,
          ts: Date.now(),
        });
        sseHub.broadcast("*", "blueprint_mutated", {
          blueprint: saved,
          ts: Date.now(),
        });

        return textResult(
          `已创造/更新组件蓝图「${saved.name}」(${saved.id} v${saved.version})：已定义 ${saved.dataSchema.fields.length} 个结构化字段、双态受控 JSX 渲染代码与真实场景 Mock 数据，落库 PostgreSQL 并实时生效。`,
          { blueprintId: saved.id }
        );
      },
    },
    {
      name: "delete_component_blueprint",
      label: "删除自定义组件蓝图",
      description: "删除一个自定义分子组件蓝图（内置核心蓝图受保护不可删除）。",
      parameters: {
        type: "object",
        properties: {
          id: { type: "string" },
        },
        required: ["id"],
      },
      execute: async (_id, params: { id: string }) => {
        if (isBuiltinBlueprintId(params.id)) {
          return textResult(`「${params.id}」是系统内置核心蓝图，不可删除。`, {}, true);
        }
        const ok = await deleteCustomBlueprint(params.id);
        if (!ok) return textResult(`未找到自定义蓝图 ${params.id}`, {}, true);
        const allBlueprints = await listAllBlueprints();
        sseHub.broadcast(ADMIN_SSE_CHANNEL, "blueprint_mutated", {
          deletedId: params.id,
          blueprints: allBlueprints,
          ts: Date.now(),
        });
        return textResult(`已删除自定义组件蓝图 ${params.id}。`);
      },
    },
  ];
}

async function runAdminStudioJob(
  job: BlueprintAssemblyJob,
  prompt: string,
  targetBlueprintId?: string,
  targetConnectorId?: string
): Promise<void> {
  try {
    const [runtime, existing, connectors, visualSpace] = await Promise.all([
      resolveMootModel(),
      listAllBlueprints(),
      listConnectors(),
      getActiveVisualSpaceConfig(),
    ]);

    const systemPrompt = [
      "你是 Moot 的「空间组件造物架构师与美学总监」，当前运行在超级管理员的【全局配置模式】中。",
      "你的创造自由度是最高的：你不再局限于任何死板模板，而是直接为每一个组件蓝图设计：",
      "1. **它的外貌（最高自由度受控 React JSX）**：包括 `surface_code`（悬浮在项目全局数据流画布上的精炼卡片）与 `interior_code`（双击进入后的完整沉浸式空间页面）；",
      "2. **它的数据怎么存、字段怎么填（PostgreSQL 强数据契约）**：通过 `data_schema` 与 `filling_instructions` 明确声明每一条 `node_records` 记录的分组、状态与 `payload` 自定义字段，让项目统筹者 Moot 以后调工具就能按契约精准落库；",
      "3. **它的真实感预览数据（`preview_mock`）**：绝不留空或写 Lorem ipsum，直接编造 4-7 条极其逼真的产研协作数据，让管理员在中央预览舱所见即所得！",
      "",
      "## 美学护栏（《天鹅挽歌》Swan Song 静谧悬浮美学 — 严守！）",
      `- 全局基底：画布底色 \`${visualSpace.tokens.canvasBg}\`，纸面柔白半透 \`bg-white/90\` + 极细边框 \`border-slate-200/75\` + 弥散轻阴影 \`shadow-[0_12px_36px_-18px_rgba(15,23,42,0.12)]\`。`,
      "- **严格禁止**：深黑/赛博朋克背景、刺眼大面积高饱和渐变、廉价粗边框、臃肿后台灰表格、多余教学说明文案。",
      "- **高度提倡**：电影字幕感大号轻量数字（`font-light tracking-tight tabular-nums`）、1.5px 细进度光带、小巧状态微光点、精致 SVG 环形图/趋势折线/阶段轨道、宽裕呼吸留白、优雅的交互状态切换（如分组筛选/选中卡片右侧滑出详情）。",
      "",
      "## 沙箱 JSX 编写规范（务必严格遵守，确保一次编译通过！）",
      "- **禁止**任何 `import` / `export` 语句！代码必须是单个函数声明：",
      "  - `surface_code` 必须定义 `function Surface({ node, records, connector, stats, SwanUI, Icons, onEnter }) { ... }`",
      "  - `interior_code` 必须定义 `function Interior({ node, records, connector, stats, SwanUI, Icons, onSelectRecord, onSyncConnector }) { ... }`",
      "- 可直接使用已注入的全局变量：`React`、`useState`、`useMemo`、`Icons`（含 `ShieldCheck`, `Rocket`, `Activity`, `CheckCircle2`, `AlertTriangle`, `Clock`, `GitBranch`, `Layers`, `Sparkles`, `ArrowUpRight`, `RefreshCw`, `User`, `Tag`, `Flame`, `Gauge`, `Search`, `Filter`, `Check`, `XCircle`, `Zap`, `Compass`, `Boxes`, `FileText`, `Inbox`）、以及 `SwanUI`（含 `Card`, `Badge`, `Metric`, `ProgressBar`, `ProgressRing`, `StatusDot`, `Pill`, `Empty`）。",
      "- **禁止**使用 `window`、`document`、`fetch`、`localStorage`、`eval`。",
      "- 对 `records` 与 `record.payload` 做空值安全访问（如 `(records || []).map(...)`、`r.payload?.severity || 'P1'`），保证空数据与真数据都优雅渲染。",
      "- `surface_code` 卡片需紧凑精致（宽度约 280-320px，高度自适应 200-280px），展示标题、核心指标/光带、2-4 条关键条目预览，并在右下角提供轻量「进入空间」视觉提示。",
      "- `interior_code` 面向宽屏空间（`max-w-6xl mx-auto`），展示头部态势/指标光带 + 交互式筛选或分组视图 + 悬浮卡片/轨道/图表 + 点击某条记录时可展开详情面板！",
      "",
      "## 当前可用外部原子连接器",
      ...connectors.map(
        (c) => `- \`${c.id}\` (${c.name} · ${c.status}): ${c.tagline}`
      ),
      "",
      "## 当前已有组件蓝图",
      ...existing.map(
        (b) =>
          `- \`${b.id}\`「${b.name}」[${b.builtin ? "内置" : "自定义"} v${b.version}] | model:${b.dataModelKind} | scopes:[${b.allowedScopes.join(",")}]`
      ),
      "",
      "## 执行纪律",
      "- 收到管理员指令后，**不要反问，立刻调用对应写工具落库**（`upsert_component_blueprint` / `update_visual_space_config` / `upsert_connector_config`）。",
      "- 如果管理员在「组件蓝图管理」要求新建或修改组件，务必产出完整、优雅、可立即运行的 `surface_code` + `interior_code` + 严格 `data_schema` + 清晰 `filling_instructions` + 4-6 条逼真 `preview_mock.records`。",
    ].join("\n");

    const tools = createAdminStudioTools(job);
    const agent = new Agent({
      initialState: {
        systemPrompt,
        model: runtime.model,
        thinkingLevel: "off",
        tools,
        messages: [],
      },
      streamFn: (model, context, options) => runtime.models.streamSimple(model, context, options),
      getApiKey: () => runtime.apiKey,
      toolExecution: "sequential",
    });

    const prefix =
      job.section === "visual-space"
        ? "[当前位于：全局配置 → 视觉空间美学台]\n"
        : job.section === "connectors"
        ? `[当前位于：全局配置 → 外部连接器中心${targetConnectorId ? ` · 聚焦连接器 ${targetConnectorId}` : ""}]\n`
        : targetBlueprintId
        ? `[当前位于：全局配置 → 组件蓝图管理 · 正在重塑蓝图 ${targetBlueprintId}（保留或升级其 ID）]\n`
        : "[当前位于：全局配置 → 组件蓝图管理 · 创造全新自由空间组件]\n";

    await agent.prompt(`${prefix}${prompt.trim()}`);
    await agent.waitForIdle();

    job.phase = "completed";
    job.statusLabel = "装配完成";
  } catch (err: any) {
    console.error(`[moot-admin-studio:${job.jobId}] failed:`, err?.message || err);
    job.phase = "error";
    job.statusLabel = "装配受阻";
    sseHub.broadcast(ADMIN_SSE_CHANNEL, "spatial_notice", {
      slug: ADMIN_SSE_CHANNEL,
      tone: "warning",
      message: `配置执行失败：${err?.message || String(err)}`,
      ts: Date.now(),
    });
  } finally {
    activeAssemblyJobs.delete(job.jobId);
    const [blueprints, visualSpace, connectors] = await Promise.all([
      listAllBlueprints(),
      getActiveVisualSpaceConfig(),
      listConnectors(),
    ]);
    broadcastStage(job, { blueprints, visualSpace, connectors });
  }
}

export function dispatchBlueprintAssembly(input: {
  actorName: string;
  text: string;
  section?: AdminStudioSection;
  targetBlueprintId?: string;
  targetConnectorId?: string;
}): { accepted: true; job: BlueprintAssemblyJob; activeJobs: BlueprintAssemblyJob[] } {
  const section: AdminStudioSection = input.section || "blueprints";
  const job: BlueprintAssemblyJob = {
    jobId: `asm-${Date.now().toString(36)}-${crypto.randomBytes(3).toString("hex")}`,
    section,
    actorName: input.actorName,
    targetBlueprintId: input.targetBlueprintId,
    targetConnectorId: input.targetConnectorId,
    phase: "analyzing",
    statusLabel:
      section === "visual-space"
        ? "Moot 正在理解全局美学意图…"
        : section === "connectors"
        ? "Moot 正在检视连接器契约…"
        : "Moot 正在构思组件外貌与 PostgreSQL 数据契约…",
    assembledBlueprintIds: [],
    startedAt: new Date().toISOString(),
  };

  activeAssemblyJobs.set(job.jobId, job);
  broadcastStage(job);

  void runAdminStudioJob(job, input.text, input.targetBlueprintId, input.targetConnectorId);

  return { accepted: true, job, activeJobs: listActiveAssemblyJobs() };
}
