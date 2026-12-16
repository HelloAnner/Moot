import { dbQuery } from "../db/pool.js";
import type {
  BlueprintDataSchema,
  ComponentBlueprint,
  DataModelKind,
  DataPrimitiveId,
  SpatialNodeAccent,
  ViewPrimitiveId,
} from "../types.js";
import { getDataPrimitiveSpec } from "../primitives/catalog.js";

export function normalizeBlueprintId(raw: string): string {
  const cleaned = String(raw || "")
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9_-]+/g, "_")
    .replace(/-/g, "_")
    .replace(/^_+|_+$/g, "")
    .slice(0, 48);
  return cleaned || "custom_molecule";
}

function defaultDataPrimitiveFor(kind: DataModelKind, connectorType?: string): DataPrimitiveId {
  if (kind === "connector" && connectorType === "bitbucket") return "connector:bitbucket";
  if (kind === "connector") return "connector:webhook";
  if (kind === "document") return "storage:markdown";
  if (kind === "graph") return "storage:graph";
  if (kind === "stream") return "storage:stream";
  return "storage:collection";
}

export const BUILTIN_BLUEPRINTS: ComponentBlueprint[] = [
  {
    id: "document",
    type: "document",
    name: "文档节点",
    label: "文档节点",
    description:
      "承载团队成员拖入任意层级画布的个人开发设计、架构方案、接口规格、调研报告、PDF/YAML/JSON 或图文资料，自动分层切片入库并由 Moot 关联至全局 DAG。",
    builtin: true,
    icon: "file-text",
    accent: "slate",
    viewPrimitive: "gallery-doc",
    dataPrimitive: "storage:markdown",
    dataModelKind: "document",
    allowedScopes: ["root", "architecture", "domain", "tasks", "mailbox", "document"],
    allowedChildren: [],
    cardinality: "multi",
    defaultTitle: "未命名文档",
    defaultSubtitle: "Markdown 文档",
    defaultAccent: "slate",
    defaultSize: { w: 264, h: 148 },
    configSchema: [],
    dataSchema: {
      recordKind: "document",
      fields: [
        { key: "docCategory", label: "文档分类", type: "enum", enumValues: ["prd", "architecture", "design", "api_spec", "dev_note", "meeting", "reference"], description: "文档业务分类" },
        { key: "author", label: "作者/上传人", type: "string", description: "文档作者或提交成员" },
        { key: "domainId", label: "归属领域 ID", type: "string", description: "关联的架构领域 ID" },
        { key: "summary", label: "核心摘要", type: "string", description: "1-2 句高密度摘要" },
      ],
    },
    fillingInstructions:
      "拖入画布自动切片入库 PostgreSQL documents/document_sections，并通过 integrate_document_node_into_dag 更新元信息与全局 DAG 逻辑连线。",
    previewMock: {
      title: "支付回调重试与幂等增强方案",
      docCategory: "design",
      author: "Levy",
      domainName: "支付回调与验签域",
      summary: "针对第三方支付通道超时抖动，引入指数退避重试队列与死信补偿巡检。",
      tags: ["支付重试", "幂等设计", "Wave 2"],
      sectionCount: 4,
      totalChars: 3420,
    },
    version: 1,
    agentHint: "支持无限多例动态生长，拖入本地文件瞬间创建并自动关联全局 DAG。",
  },
  {
    id: "prd",
    type: "prd",
    name: "PRD 需求源",
    label: "PRD 需求源",
    description: "承载外部导入的超长 Markdown 与多图文压缩包需求真值，分层切片存储并驱动下游架构与任务拆解。",
    builtin: true,
    icon: "book-open",
    accent: "blue",
    viewPrimitive: "gallery-doc",
    dataPrimitive: "storage:markdown",
    dataModelKind: "document",
    allowedScopes: ["root"],
    allowedChildren: [],
    cardinality: "singleton",
    defaultTitle: "PRD 需求源",
    defaultSubtitle: "PostgreSQL 分层切片",
    defaultAccent: "blue",
    defaultSize: { w: 264, h: 176 },
    configSchema: [],
    dataSchema: {
      recordKind: "document",
      fields: [
        { key: "heading", label: "章节标题", type: "string", required: true, description: "Markdown 标题层级", example: "2. 订单生命周期与状态机" },
        { key: "contentMd", label: "章节正文", type: "markdown", required: true, description: "含图片链接的 Markdown 正文" },
      ],
    },
    fillingInstructions:
      "超长文档自动按标题层级切片存入 PostgreSQL document_sections；修改需求时优先调用 get_document_outline 与 upsert_document_section 局部修订目标章节。",
    previewMock: {
      title: "星火订单与履约系统 · 产品需求文档",
      sectionCount: 5,
      totalChars: 14820,
      assetCount: 6,
      toc: [
        { id: "sec-1", heading: "1. 背景与核心目标", level: 2, summary: "峰值 300 笔/分钟，支付回调 100% 幂等" },
        { id: "sec-2", heading: "2. 订单生命周期与状态机", level: 2, summary: "created → paid → fulfilling → completed 有界跃迁" },
        { id: "sec-3", heading: "3. 支付回调与安全验签", level: 2, summary: "HMAC-SHA256 与 ±300s 防重放校验" },
        { id: "sec-4", heading: "4. 履约派单与滞留告警", level: 2, summary: "超过 2 小时未拣货自动推送异常告警" },
      ],
      sampleMarkdown:
        "## 1. 背景与核心目标\n\n解决多渠道订单状态分散、支付重复回调导致重复发货问题。首期由 3 名研发在 2 周内并行落地。\n\n- **吞吐基线**：峰值 `300 笔/分钟`，支付回调 100% 幂等\n- **分层切片**：超长图文 `.zip` 自动解压并按章节入库 PostgreSQL，秒级全文检索\n\n## 2. 订单生命周期与状态机\n\n严格遵循单向有界状态机：`created → paid → fulfilling → completed`；未发货状态均可幂等取消。",
    },
    version: 1,
    agentHint: "单一需求真值，支持超长图文 .zip 压缩包分层切片入库。",
  },
  {
    id: "architecture",
    type: "architecture",
    name: "系统领域架构",
    label: "系统领域架构",
    description: "系统顶层业务领域与内部子模块拓扑空间，清晰界定代码根目录归属与跨领域契约连线。",
    builtin: true,
    icon: "compass",
    accent: "emerald",
    viewPrimitive: "spatial-graph",
    dataPrimitive: "storage:graph",
    dataModelKind: "graph",
    allowedScopes: ["root"],
    allowedChildren: ["arch_domain"],
    cardinality: "singleton",
    defaultTitle: "系统领域架构",
    defaultSubtitle: "领域与契约拓扑",
    defaultAccent: "emerald",
    defaultSize: { w: 264, h: 176 },
    configSchema: [],
    dataSchema: {
      recordKind: "graph_node",
      fields: [
        { key: "name", label: "领域名称", type: "string", required: true, description: "业务限界上下文名", example: "订单状态核心域" },
        { key: "layer", label: "架构分层", type: "enum", enumValues: ["experience", "orchestration", "domain", "foundation"], description: "所在分层" },
        { key: "code_roots", label: "代码根目录", type: "string[]", required: true, description: "独占代码目录边界" },
      ],
    },
    fillingInstructions: "调用 save_architecture 与 save_domain_detail 维护领域边界、内部子模块及跨领域契约流。",
    previewMock: {
      version: 2,
      summary: "四域模块化单体架构：体验台消费契约 API，支付域负责验签幂等，订单域独享状态机写权，履约域订阅事件异步推进。",
      domains: [
        { id: "d1", name: "履约前端工作台域", layer: "experience", owner: "林溪", componentCount: 3, taskCount: 2, accent: "blue" },
        { id: "d2", name: "订单状态核心域", layer: "domain", owner: "Anner", componentCount: 3, taskCount: 2, accent: "emerald" },
        { id: "d3", name: "支付回调与验签域", layer: "orchestration", owner: "Levy", componentCount: 2, taskCount: 2, accent: "amber" },
        { id: "d4", name: "履约派单与通知域", layer: "foundation", owner: "Levy", componentCount: 2, taskCount: 1, accent: "violet" },
      ],
      edges: [
        { from: "履约前端工作台域", to: "订单状态核心域", label: "查询订单与发起取消" },
        { from: "支付回调与验签域", to: "订单状态核心域", label: "验签通过 → 确认支付" },
        { from: "订单状态核心域", to: "履约派单与通知域", label: "OrderPaid 领域事件" },
      ],
    },
    version: 1,
    agentHint: "按 DDD 与分层架构维护领域与连线。",
  },
  {
    id: "mailbox",
    type: "mailbox",
    name: "契约与协作信箱",
    label: "契约与协作信箱",
    description: "聚合跨领域共享接口契约、代码路径冲突雷达与 Moot 定向协调通知。",
    builtin: true,
    icon: "inbox",
    accent: "amber",
    viewPrimitive: "stream-split",
    dataPrimitive: "storage:stream",
    dataModelKind: "stream",
    allowedScopes: ["root"],
    allowedChildren: [],
    cardinality: "singleton",
    defaultTitle: "契约与协作信箱",
    defaultSubtitle: "契约与冲突雷达",
    defaultAccent: "amber",
    defaultSize: { w: 460, h: 76 },
    configSchema: [],
    dataSchema: {
      recordKind: "event",
      fields: [
        { key: "recipient", label: "收件人", type: "string", required: true, description: "成员名或 broadcast" },
        { key: "kind", label: "信件类型", type: "enum", enumValues: ["task_ready", "contract_or_prd_delta", "scope_conflict", "handoff_note"], description: "通知分类" },
        { key: "title", label: "标题", type: "string", required: true, description: "高信噪比摘要标题" },
      ],
    },
    fillingInstructions: "修改契约、发现代码路径重叠或上游任务完工解锁下游时，调用 send_mailbox_letter 精准派信。",
    previewMock: {
      unreadCount: 3,
      conflicts: [
        { taskA: "T-002", taskB: "T-004", path: "services/api/src/routes/index.ts", severity: "medium" },
      ],
      contracts: ["1. 订单状态枚举与查询契约", "2. 支付回调内部契约", "3. 领域事件契约"],
      letters: [
        { id: "m1", kind: "task_ready", recipient: "Anner", title: "#T-004 已就绪，可下载纸条开工", summary: "前置 #T-001 已完成，核心状态机已解锁。", time: "10 分钟前" },
        { id: "m2", kind: "scope_conflict", recipient: "Anner", title: "热点文件提醒：routes/index.ts 路径重叠", summary: "建议在各自域内导出子 Router 避免合并冲突。", time: "25 分钟前" },
        { id: "m3", kind: "contract_or_prd_delta", recipient: "林溪", title: "OrderDTO 已补充 cancelReason 字段", summary: "可基于最新契约并行完成侧滑抽屉。", time: "1 小时前" },
      ],
    },
    version: 1,
    agentHint: "用于跨成员接口变更同步与冲突通知。",
  },
  {
    id: "tasks",
    type: "tasks",
    name: "悬浮任务空间",
    label: "悬浮任务空间",
    description: "承载可并行执行的无冲突悬浮任务卡，支持状态流转、依赖连线、路径冲突检测与自包含开工包导出。",
    builtin: true,
    icon: "kanban",
    accent: "violet",
    viewPrimitive: "floating-cluster",
    dataPrimitive: "storage:collection",
    dataModelKind: "collection",
    allowedScopes: ["root"],
    allowedChildren: ["task_card"],
    cardinality: "singleton",
    defaultTitle: "悬浮任务空间",
    defaultSubtitle: "无冲突并行任务卡",
    defaultAccent: "violet",
    defaultSize: { w: 264, h: 176 },
    configSchema: [],
    dataSchema: {
      recordKind: "card",
      groupLabel: "执行状态",
      allowedGroups: ["in_progress", "ready", "review_or_blocked", "backlog", "done"],
      allowedStatuses: ["backlog", "ready", "in_progress", "review_or_blocked", "done"],
      fields: [
        { key: "handwritten_summary", label: "一句话标题", type: "string", required: true, description: "24 字以内清晰目标" },
        { key: "assignee", label: "负责人", type: "string", required: true, description: "预期执行成员" },
        { key: "owned_paths", label: "独占代码路径", type: "string[]", required: true, description: "防冲突写边界" },
      ],
    },
    fillingInstructions: "调用 create_task_memo / update_task_memo 写入 PostgreSQL tasks 表，务必写清 owned_paths、out_of_scope 与 depends_on。",
    previewMock: {
      doneCount: 1,
      totalCount: 6,
      tasks: [
        { id: "T-002", title: "实现支付回调 HMAC 验签与防重放", status: "in_progress", assignee: "Levy", wave: 2, domain: "支付回调与验签域" },
        { id: "T-003", title: "搭建订单履约列表与时间轴抽屉", status: "in_progress", assignee: "林溪", wave: 2, domain: "履约前端工作台域" },
        { id: "T-004", title: "实现订单有界状态机与幂等取消", status: "ready", assignee: "Anner", wave: 2, domain: "订单状态核心域" },
        { id: "T-006", title: "打通支付回调到订单状态端到端联调", status: "review_or_blocked", assignee: "Anner", wave: 3, domain: "支付回调与验签域" },
        { id: "T-001", title: "敲定共享类型与订单基础表结构", status: "done", assignee: "Anner", wave: 1, domain: "订单状态核心域" },
      ],
    },
    version: 1,
    agentHint: "每张任务卡落库 PostgreSQL 并支持导出自包含 Markdown 开工包。",
  },
  {
    id: "bitbucket",
    type: "bitbucket",
    name: "Bitbucket 代码仓库",
    label: "Bitbucket 代码仓库",
    description:
      "一级研发交付节点：直连 Bitbucket Cloud 与自建 Server/DC，实时同步分支、开放 PR 与提交记录，按 T-xxx 自动关联任务卡。",
    builtin: true,
    icon: "git-branch",
    accent: "cyan",
    viewPrimitive: "connector-hub",
    dataPrimitive: "connector:bitbucket",
    dataModelKind: "connector",
    connectorType: "bitbucket",
    allowedScopes: ["root"],
    allowedChildren: [],
    cardinality: "multi",
    defaultTitle: "Bitbucket 代码仓库",
    defaultSubtitle: "未绑定仓库",
    defaultAccent: "cyan",
    defaultSize: { w: 264, h: 176 },
    hasConnector: true,
    configSchema: getDataPrimitiveSpec("connector:bitbucket")?.configSchema || [],
    dataSchema: {
      recordKind: "connector",
      fields: [
        { key: "projectKey", label: "Workspace / Project Key", type: "string", required: true, description: "Bitbucket 空间或项目标识" },
        { key: "repoSlug", label: "仓库名称", type: "string", required: true, description: "仓库 Slug" },
        { key: "defaultBranch", label: "主干分支", type: "string", required: false, description: "默认 main" },
      ],
    },
    fillingInstructions: "配置 projectKey/repoSlug 后调用 sync_connector_node 拉取真实分支、PR 与提交快照写入 connector_snapshots。",
    recommendedEdges: [
      { direction: "from", peerType: "tasks", label: "分支与 PR 交付", kind: "flow" },
      { direction: "to", peerType: "architecture", label: "代码合并回流", kind: "feedback", dashed: true },
    ],
    previewMock: {
      repoFullName: "spark-team/order-hub",
      defaultBranch: "main",
      connected: true,
      pullRequests: [
        { id: "PR-148", title: "feat(payment): HMAC-SHA256 验签与 5 分钟防重放窗口", author: "Levy", sourceBranch: "feat/T-002-hmac-verify", targetBranch: "main", state: "OPEN", linkedTasks: ["T-002"] },
        { id: "PR-151", title: "feat(orders): 有界状态机与幂等取消核心逻辑", author: "Anner", sourceBranch: "feat/T-004-order-fsm", targetBranch: "main", state: "OPEN", linkedTasks: ["T-004"] },
      ],
      branches: ["main", "feat/T-002-hmac-verify", "feat/T-003-order-drawer", "feat/T-004-order-fsm"],
      commits: [
        { hash: "7b12e84", message: "test(payment): 覆盖超时 6 分钟与篡改签名用例 T-002", author: "Levy", time: "18 分钟前" },
        { hash: "5d90a11", message: "ui(orders): 订单侧滑时间轴抽屉与筛选栏 T-003", author: "林溪", time: "42 分钟前" },
      ],
    },
    version: 1,
    agentHint: "绑定仓库地址与 Project/Repo 后自动拉取 PR 与分支。",
  },
  {
    id: "arch_domain",
    type: "arch_domain",
    name: "架构业务领域",
    label: "架构业务领域",
    description: "二级系统架构空间中的业务限界上下文节点（体验/编排/核心域/基础支撑）。",
    builtin: true,
    icon: "layers",
    accent: "blue",
    viewPrimitive: "spatial-graph",
    dataPrimitive: "storage:graph",
    dataModelKind: "graph",
    allowedScopes: ["architecture"],
    allowedChildren: ["arch_component"],
    cardinality: "multi",
    defaultTitle: "新业务域",
    defaultAccent: "blue",
    configSchema: [],
    dataSchema: {
      recordKind: "graph_node",
      fields: [
        { key: "name", label: "领域名", type: "string", required: true, description: "限界上下文名称" },
        { key: "owner", label: "负责人", type: "string", required: true, description: "领域 Owner" },
        { key: "responsibility", label: "职责边界", type: "string", required: true, description: "核心职责" },
      ],
    },
    fillingInstructions: "在系统架构空间内通过 save_architecture 或 save_domain_detail 维护该领域与内部子模块。",
    previewMock: {
      name: "订单状态核心域",
      layer: "domain",
      owner: "Anner",
      responsibility: "订单聚合根、有界状态机流转、取消幂等校验与事件发布",
      codeRoots: ["services/api/src/domains/orders/"],
      components: [
        { id: "c1", name: "OrderDTO & 表结构", kind: "contract", tasks: ["T-001"] },
        { id: "c2", name: "有界状态机引擎", kind: "service", tasks: ["T-004"] },
        { id: "c3", name: "订单应用服务与事件总线", kind: "worker", tasks: ["T-004", "T-006"] },
      ],
    },
    version: 1,
  },
  {
    id: "arch_component",
    type: "arch_component",
    name: "领域内部子模块",
    label: "领域内部子模块",
    description: "三级领域内部空间中的具体工程组件节点（UI / 网关 / 服务 / Worker / 事件流 / 存储 / 契约）。",
    builtin: true,
    icon: "boxes",
    accent: "emerald",
    viewPrimitive: "focus-card",
    dataPrimitive: "storage:graph",
    dataModelKind: "graph",
    allowedScopes: ["domain"],
    allowedChildren: ["task_card"],
    cardinality: "multi",
    defaultTitle: "新子模块",
    defaultAccent: "emerald",
    configSchema: [],
    dataSchema: {
      recordKind: "graph_node",
      fields: [
        { key: "name", label: "子模块名", type: "string", required: true, description: "组件名", example: "有界状态机引擎" },
        { key: "kind", label: "模块类型", type: "enum", enumValues: ["service", "ui", "store", "queue", "worker", "gateway", "contract"], description: "组件角色" },
        { key: "code_paths", label: "代码路径", type: "string[]", required: true, description: "实际源码文件" },
      ],
    },
    fillingInstructions: "通过 save_domain_detail 维护单个领域的内部组件、代码路径与支撑任务映射。",
    previewMock: {
      name: "有界状态机引擎",
      kind: "service",
      domainName: "订单状态核心域",
      owner: "Anner",
      responsibility: "强约束 created → paid → fulfilling → completed 与幂等取消跃迁，拦截非法状态回滚。",
      codePaths: ["services/api/src/domains/orders/state-machine.ts", "services/api/src/domains/orders/transitions.ts"],
      upstream: [{ name: "OrderDTO & 表结构", relation: "状态枚举约束" }],
      downstream: [{ name: "订单应用服务与事件总线", relation: "校验跃迁后落库发事件" }],
      supportingTasks: [
        { id: "T-004", title: "实现订单有界状态机与幂等取消", status: "ready", assignee: "Anner" },
        { id: "T-006", title: "打通支付回调到订单状态端到端联调", status: "review_or_blocked", assignee: "Anner" },
      ],
    },
    version: 1,
  },
  {
    id: "task_card",
    type: "task_card",
    name: "悬浮任务卡",
    label: "悬浮任务卡",
    description: "悬浮任务空间中的单个可执行研发任务（含独占路径、共享热点、禁触边界与验收标准，一键导出开工包）。",
    builtin: true,
    icon: "check-circle",
    accent: "violet",
    viewPrimitive: "focus-card",
    dataPrimitive: "storage:collection",
    dataModelKind: "collection",
    allowedScopes: ["tasks"],
    allowedChildren: [],
    cardinality: "multi",
    defaultTitle: "新任务卡",
    defaultAccent: "violet",
    configSchema: [],
    dataSchema: {
      recordKind: "card",
      fields: [
        { key: "handwritten_summary", label: "任务标题", type: "string", required: true, description: "一句话目标" },
        { key: "owned_paths", label: "独占修改路径", type: "string[]", required: true, description: "独占边界" },
        { key: "out_of_scope", label: "禁改边界", type: "string[]", required: false, description: "禁止触碰区域" },
      ],
    },
    fillingInstructions: "调用 create_task_memo / update_task_memo 精准维护任务边界与验收清单。",
    previewMock: {
      id: "T-004",
      title: "实现订单有界状态机与幂等取消",
      status: "ready",
      assignee: "Anner",
      wave: 2,
      domain: "订单状态核心域",
      ownedPaths: ["services/api/src/domains/orders/state-machine.ts", "services/api/src/domains/orders/service.ts"],
      sharedTouchpoints: ["services/api/src/routes/index.ts"],
      outOfScope: ["services/api/src/domains/payments/**", "apps/web/**"],
      dependsOn: ["T-001"],
      blocks: ["T-005", "T-006"],
      checklist: [
        { text: "覆盖全部合法与非法状态跃迁单元测试", done: true },
        { text: "重复调用 markPaid 保持幂等且不重复发事件", done: false },
        { text: "取消已发货订单必须返回 409 冲突码", done: false },
      ],
    },
    version: 1,
  },
];

const BUILTIN_IDS = new Set(BUILTIN_BLUEPRINTS.map((b) => b.id));

export function isBuiltinBlueprintId(id: string): boolean {
  return BUILTIN_IDS.has(normalizeBlueprintId(id));
}

function mapRow(row: any): ComponentBlueprint {
  const dataModelKind = (row.data_model_kind || "collection") as DataModelKind;
  const connectorType = row.connector_type || undefined;
  const dataPrimitive = (row.data_primitive || defaultDataPrimitiveFor(dataModelKind, connectorType)) as DataPrimitiveId;
  const dataSchema: BlueprintDataSchema =
    row.data_schema && typeof row.data_schema === "object" && Array.isArray(row.data_schema.fields)
      ? row.data_schema
      : { recordKind: "card", fields: [] };
  return {
    id: row.id,
    type: row.id,
    name: row.name,
    label: row.name,
    description: row.description || "",
    builtin: Boolean(row.is_builtin),
    icon: row.icon || "sparkles",
    accent: (row.accent || "blue") as SpatialNodeAccent,
    viewPrimitive: (row.view_primitive || "custom") as ViewPrimitiveId,
    dataPrimitive,
    dataModelKind,
    connectorType,
    allowedScopes: Array.isArray(row.allowed_scopes) && row.allowed_scopes.length > 0 ? row.allowed_scopes : ["root"],
    allowedChildren: Array.isArray(row.allowed_children) ? row.allowed_children : [],
    cardinality: row.cardinality === "singleton" ? "singleton" : "multi",
    defaultTitle: row.default_title || row.name,
    defaultSubtitle: row.default_subtitle || undefined,
    defaultAccent: (row.accent || "blue") as SpatialNodeAccent,
    defaultSize: row.default_size || { w: 300, h: 248 },
    hasConnector: Boolean(connectorType || dataModelKind === "connector"),
    configSchema: Array.isArray(row.config_schema) ? row.config_schema : [],
    dataSchema,
    fillingInstructions: row.filling_instructions || "",
    recommendedEdges: Array.isArray(row.recommended_edges) ? row.recommended_edges : [],
    surfaceCode: row.surface_code || undefined,
    interiorCode: row.interior_code || undefined,
    previewMock: row.preview_mock && typeof row.preview_mock === "object" ? row.preview_mock : {},
    agentHint: row.agent_hint || undefined,
    version: Number(row.version || 1),
    createdAt: row.created_at ? new Date(row.created_at).toISOString() : undefined,
    updatedAt: row.updated_at ? new Date(row.updated_at).toISOString() : undefined,
  };
}

export async function ensureBuiltinBlueprintsSeed(): Promise<void> {
  for (const bp of BUILTIN_BLUEPRINTS) {
    await dbQuery(
      `INSERT INTO component_blueprints
        (id, name, description, is_builtin, icon, accent, view_primitive, data_primitive, data_model_kind, connector_type,
         allowed_scopes, allowed_children, cardinality, default_title, default_subtitle, default_size,
         config_schema, data_schema, filling_instructions, recommended_edges, surface_code, interior_code, preview_mock, agent_hint, version)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16::jsonb,$17::jsonb,$18::jsonb,$19,$20::jsonb,$21,$22,$23::jsonb,$24,$25)
       ON CONFLICT (id) DO UPDATE SET
         config_schema = CASE
           WHEN component_blueprints.is_builtin AND component_blueprints.id = 'bitbucket' THEN EXCLUDED.config_schema
           ELSE component_blueprints.config_schema
         END`,
      [
        bp.id,
        bp.name,
        bp.description,
        true,
        bp.icon,
        bp.accent,
        bp.viewPrimitive,
        bp.dataPrimitive,
        bp.dataModelKind,
        bp.connectorType || null,
        bp.allowedScopes,
        bp.allowedChildren,
        bp.cardinality,
        bp.defaultTitle,
        bp.defaultSubtitle || null,
        bp.defaultSize ? JSON.stringify(bp.defaultSize) : null,
        JSON.stringify(bp.configSchema || []),
        JSON.stringify(bp.dataSchema || { recordKind: "card", fields: [] }),
        bp.fillingInstructions || "",
        JSON.stringify(bp.recommendedEdges || []),
        bp.surfaceCode || null,
        bp.interiorCode || null,
        JSON.stringify(bp.previewMock || {}),
        bp.agentHint || null,
        bp.version || 1,
      ]
    );
  }
}

export async function listStoredBlueprints(): Promise<ComponentBlueprint[]> {
  await ensureBuiltinBlueprintsSeed();
  const res = await dbQuery(
    `SELECT * FROM component_blueprints
     ORDER BY is_builtin ASC, created_at DESC, id ASC`
  );
  return res.rows.map(mapRow);
}

export async function listCustomBlueprints(): Promise<ComponentBlueprint[]> {
  const res = await dbQuery(
    "SELECT * FROM component_blueprints WHERE is_builtin = FALSE ORDER BY updated_at DESC"
  );
  return res.rows.map(mapRow);
}

export async function getBlueprintById(id: string): Promise<ComponentBlueprint | null> {
  await ensureBuiltinBlueprintsSeed();
  const clean = normalizeBlueprintId(id);
  const res = await dbQuery("SELECT * FROM component_blueprints WHERE id = $1 LIMIT 1", [clean]);
  return res.rows[0] ? mapRow(res.rows[0]) : null;
}

export async function saveCustomBlueprint(
  input: Omit<ComponentBlueprint, "builtin" | "type" | "label" | "defaultAccent" | "version"> & {
    builtin?: boolean;
    version?: number;
  }
): Promise<ComponentBlueprint> {
  const id = normalizeBlueprintId(input.id);
  const existing = await getBlueprintById(id);
  const isBuiltin = existing?.builtin ?? Boolean(input.builtin);
  const dataModelKind: DataModelKind = input.dataModelKind || existing?.dataModelKind || "collection";
  const connectorType = input.connectorType ?? existing?.connectorType;
  const dataPrimitive: DataPrimitiveId =
    input.dataPrimitive || existing?.dataPrimitive || defaultDataPrimitiveFor(dataModelKind, connectorType);
  const viewPrimitive: ViewPrimitiveId =
    input.viewPrimitive ||
    (input.surfaceCode || input.interiorCode ? "custom" : existing?.viewPrimitive || "custom");
  const nextVersion = (existing?.version || 0) + 1;

  const res = await dbQuery(
    `INSERT INTO component_blueprints
      (id, name, description, is_builtin, icon, accent, view_primitive, data_primitive, data_model_kind, connector_type,
       allowed_scopes, allowed_children, cardinality, default_title, default_subtitle, default_size,
       config_schema, data_schema, filling_instructions, recommended_edges, surface_code, interior_code, preview_mock, agent_hint, version, updated_at)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16::jsonb,$17::jsonb,$18::jsonb,$19,$20::jsonb,$21,$22,$23::jsonb,$24,$25,NOW())
     ON CONFLICT (id) DO UPDATE SET
       name = EXCLUDED.name,
       description = EXCLUDED.description,
       icon = EXCLUDED.icon,
       accent = EXCLUDED.accent,
       view_primitive = EXCLUDED.view_primitive,
       data_primitive = EXCLUDED.data_primitive,
       data_model_kind = EXCLUDED.data_model_kind,
       connector_type = EXCLUDED.connector_type,
       allowed_scopes = EXCLUDED.allowed_scopes,
       allowed_children = EXCLUDED.allowed_children,
       cardinality = EXCLUDED.cardinality,
       default_title = EXCLUDED.default_title,
       default_subtitle = EXCLUDED.default_subtitle,
       default_size = EXCLUDED.default_size,
       config_schema = EXCLUDED.config_schema,
       data_schema = EXCLUDED.data_schema,
       filling_instructions = EXCLUDED.filling_instructions,
       recommended_edges = EXCLUDED.recommended_edges,
       surface_code = EXCLUDED.surface_code,
       interior_code = EXCLUDED.interior_code,
       preview_mock = EXCLUDED.preview_mock,
       agent_hint = EXCLUDED.agent_hint,
       version = EXCLUDED.version,
       updated_at = NOW()
     RETURNING *`,
    [
      id,
      input.name.trim(),
      (input.description || "").trim(),
      isBuiltin,
      input.icon || existing?.icon || "sparkles",
      input.accent || existing?.accent || "blue",
      viewPrimitive,
      dataPrimitive,
      dataModelKind,
      connectorType || null,
      input.allowedScopes?.length ? input.allowedScopes : existing?.allowedScopes || ["root"],
      input.allowedChildren ?? existing?.allowedChildren ?? [],
      input.cardinality || existing?.cardinality || "multi",
      (input.defaultTitle || input.name).trim(),
      input.defaultSubtitle?.trim() || existing?.defaultSubtitle || null,
      JSON.stringify(input.defaultSize || existing?.defaultSize || { w: 304, h: 248 }),
      JSON.stringify(input.configSchema ?? existing?.configSchema ?? []),
      JSON.stringify(input.dataSchema ?? existing?.dataSchema ?? { recordKind: "card", fields: [] }),
      input.fillingInstructions ?? existing?.fillingInstructions ?? "",
      JSON.stringify(input.recommendedEdges ?? existing?.recommendedEdges ?? []),
      input.surfaceCode !== undefined ? input.surfaceCode : existing?.surfaceCode || null,
      input.interiorCode !== undefined ? input.interiorCode : existing?.interiorCode || null,
      JSON.stringify(input.previewMock ?? existing?.previewMock ?? {}),
      input.agentHint ?? existing?.agentHint ?? null,
      nextVersion,
    ]
  );

  return mapRow(res.rows[0]);
}

export async function deleteCustomBlueprint(id: string): Promise<boolean> {
  const clean = normalizeBlueprintId(id);
  if (isBuiltinBlueprintId(clean)) return false;
  const res = await dbQuery(
    "DELETE FROM component_blueprints WHERE id = $1 AND is_builtin = FALSE",
    [clean]
  );
  return (res.rowCount || 0) > 0;
}
