import type {
  AtomicPrimitiveSpec,
  DataPrimitiveId,
  TaskMemo,
  ViewPrimitiveId,
} from "../types.js";
import { syncBitbucketConnector } from "../connectors/bitbucket.js";

/**
 * Creator-Crafted Atomic Primitives Catalog.
 * Moot autonomously picks from these exact primitives when assembling Molecule Blueprints.
 */
export const VIEW_PRIMITIVES: AtomicPrimitiveSpec[] = [
  {
    id: "spatial-graph",
    category: "view",
    name: "无限流动拓扑空间",
    tagline: "节点 + 流动光粒管线",
    description: "无限点阵空间内自由排布悬浮节点，以带动态光粒的贝塞尔曲线描绘上下游数据流与依赖关系。",
    accent: "emerald",
    bestFor: ["架构拓扑", "微服务调用链", "数据流编排", "阶段流水线"],
  },
  {
    id: "floating-cluster",
    category: "view",
    name: "无限悬浮卡片空间",
    tagline: "无框卡片聚落 + 依赖线",
    description: "摒弃传统灰框看板列，以轻盈悬浮卡片按状态/维度自然聚落，适合承载多条可下钻条目与检查项。",
    accent: "violet",
    bestFor: ["任务空间", "上线门禁检查室", "缺陷池", "架构决策库 ADR", "评审队列"],
  },
  {
    id: "gallery-doc",
    category: "view",
    name: "画廊级无框长文空间",
    tagline: "纯净长文 + 极细浮目录",
    description: "《天鹅挽歌》式无重边框悬浮纸面，配合右侧留白极细目录与大图灯箱，适合超长图文沉淀。",
    accent: "blue",
    bestFor: ["PRD 文档", "技术方案 RFC", "运维手册", "故障复盘报告", "压测报告"],
  },
  {
    id: "focus-card",
    category: "view",
    name: "中心聚焦详述空间",
    tagline: "单卡详述 + 上下游关联",
    description: "单实体居中舒展为悬浮详述卡，展示结构化字段、正文与边界，左右两侧悬浮关联卡支持接力深入。",
    accent: "rose",
    bestFor: ["单张任务详述", "单条上线检查项", "单条 ADR 决策", "单个告警/缺陷详述"],
  },
  {
    id: "stream-split",
    category: "view",
    name: "双栏时序流空间",
    tagline: "通知/事件流 + 侧边契约",
    description: "左右双轻盈悬浮面，左侧承载时间序事件或协调记录，右侧呈现固定约束、规则或契约摘要。",
    accent: "amber",
    bestFor: ["协作信箱", "发布变更流", "告警时间线", "团队同步周报"],
  },
  {
    id: "connector-hub",
    category: "view",
    name: "外部连接器空间",
    tagline: "外部状态同步 + 任务联动",
    description: "顶部呈现外部服务连接态与一键同步，下方以结构化卡片流实时展示仓库/CI/工单并联动 T-xxx 任务。",
    accent: "cyan",
    bestFor: ["Bitbucket 仓库", "CI/CD 流水线", "环境健康探针", "外部工单同步"],
  },
];

export const DATA_PRIMITIVES: AtomicPrimitiveSpec[] = [
  {
    id: "storage:markdown",
    category: "data",
    name: "本地长文存储",
    tagline: "doc.md + 图文资源",
    description: "以纯 Markdown 文件落盘，适合长文方案、规范、复盘或报告。",
    accent: "blue",
    bestFor: ["gallery-doc", "focus-card"],
  },
  {
    id: "storage:collection",
    category: "data",
    name: "悬浮卡片集合存储",
    tagline: "items.json 结构化卡片",
    description: "存储多条带状态、负责人、自定义属性、正文与依赖关系的悬浮卡片，每条支持双击进入聚焦空间。",
    accent: "violet",
    bestFor: ["floating-cluster", "focus-card"],
  },
  {
    id: "storage:graph",
    category: "data",
    name: "子图拓扑存储",
    tagline: "graph.json 节点与连线",
    description: "存储自定义内部节点坐标与流动连线关系。",
    accent: "emerald",
    bestFor: ["spatial-graph"],
  },
  {
    id: "storage:stream",
    category: "data",
    name: "时序流存储",
    tagline: "stream.json 事件流",
    description: "存储按时间倒序排列的事件条目及配套侧栏规则文档。",
    accent: "amber",
    bestFor: ["stream-split"],
  },
  {
    id: "connector:bitbucket",
    category: "data",
    name: "Bitbucket 原子连接器",
    tagline: "Cloud & Server/DC API",
    description: "真实对接 Bitbucket API，实时拉取开放 PR、活跃分支与提交记录并自动关联 T-xxx 任务卡。",
    accent: "cyan",
    bestFor: ["connector-hub"],
    configSchema: [
      { key: "repoUrl", label: "仓库完整地址或简写", placeholder: "完整 URL、SSH Clone 地址或 PROJECT/repo" },
      { key: "baseUrl", label: "服务地址（可选）", placeholder: "留空读服务端 BITBUCKET_BASE_URL 或默认 Cloud" },
      { key: "projectKey", label: "Workspace / Project Key", placeholder: "例如 TEAM 或 ~username", required: true },
      { key: "repoSlug", label: "仓库 Slug", placeholder: "例如 spark-order-hub", required: true },
      { key: "defaultBranch", label: "默认主分支", placeholder: "main" },
      { key: "token", label: "个人 Access Token（可选）", placeholder: "留空则使用服务端环境变量" },
      { key: "tokenEnv", label: "凭证环境变量名", placeholder: "BITBUCKET_TOKEN" },
      { key: "username", label: "用户名（Basic Auth 可选）", placeholder: "仅 Basic Auth 时填写" },
      { key: "password", label: "密码 / App Password（可选）", placeholder: "仅 Basic Auth 时填写" },
      { key: "provider", label: "模式（可选）", placeholder: "server 或 cloud（自动识别）" },
      { key: "repoKind", label: "仓库类型（自动识别）", placeholder: "project / user / cloud" },
    ],
  },
  {
    id: "connector:webhook",
    category: "data",
    name: "通用 HTTP / 探针连接器",
    tagline: "外部接口状态探测",
    description: "定时或手动探测外部 CI、监控或内部平台 HTTP 状态接口并回传结构化结果。",
    accent: "slate",
    bestFor: ["connector-hub"],
    configSchema: [
      { key: "endpoint", label: "探测地址 URL", placeholder: "https://ci.corp.com/api/health", required: true },
      { key: "provider", label: "外部系统名称", placeholder: "Jenkins / K8s / Sentry" },
    ],
  },
];

export const ALL_ATOMIC_PRIMITIVES: AtomicPrimitiveSpec[] = [
  ...VIEW_PRIMITIVES,
  ...DATA_PRIMITIVES,
];

const VIEW_SET = new Set<string>(VIEW_PRIMITIVES.map((p) => p.id));
const DATA_SET = new Set<string>(DATA_PRIMITIVES.map((p) => p.id));

export function isValidViewPrimitive(id: string): id is ViewPrimitiveId {
  return VIEW_SET.has(id);
}

export function isValidDataPrimitive(id: string): id is DataPrimitiveId {
  return DATA_SET.has(id);
}

export function getDataPrimitiveSpec(id: string): AtomicPrimitiveSpec | null {
  return DATA_PRIMITIVES.find((p) => p.id === id) || null;
}

export async function runDataPrimitiveSync(
  dataPrimitive: DataPrimitiveId,
  config: Record<string, any> = {},
  options?: { tasks?: TaskMemo[] }
): Promise<Record<string, any> | null> {
  if (dataPrimitive === "connector:bitbucket") {
    return (await syncBitbucketConnector(config, { tasks: options?.tasks })) as unknown as Record<string, any>;
  }
  if (dataPrimitive === "connector:webhook") {
    const endpoint = String(config.endpoint || "").trim();
    const now = new Date().toISOString();
    if (!endpoint) {
      return {
        status: "awaiting_config",
        syncedAt: now,
        provider: config.provider || "HTTP 探针",
        message: "尚未配置外部探测 URL，可由 Moot 或手动补充。",
      };
    }
    try {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 8000);
      try {
        const res = await fetch(endpoint, { signal: controller.signal });
        return {
          status: res.ok ? "connected" : "error",
          httpStatus: res.status,
          syncedAt: now,
          provider: config.provider || "HTTP 探针",
          message: res.ok ? `探测正常 (HTTP ${res.status})` : `返回状态 HTTP ${res.status}`,
        };
      } finally {
        clearTimeout(timer);
      }
    } catch (err: any) {
      return {
        status: "error",
        syncedAt: now,
        provider: config.provider || "HTTP 探针",
        message: `探测失败：${err?.message || String(err)}`,
      };
    }
  }
  return null;
}
