import { dbQuery } from "../db/pool.js";
import type { ConnectorCatalogItem } from "../types.js";

export const SEED_CONNECTORS: Omit<ConnectorCatalogItem, "updatedAt">[] = [
  {
    id: "bitbucket",
    category: "code",
    name: "Bitbucket 代码仓库",
    tagline: "支持 Bitbucket Cloud 与自建 Server/DC，实时同步分支、PR 与提交",
    description:
      "直连 Bitbucket REST API，自动解析开放 Pull Requests、活跃分支与最近提交，并基于 T-xxx 编号关联悬浮任务卡，回流代码交付进度。",
    status: "active",
    icon: "git-branch",
    accent: "cyan",
    configSchema: [
      { key: "provider", label: "部署模式", placeholder: "cloud 或 server（默认 cloud）" },
      { key: "baseUrl", label: "服务地址", placeholder: "https://api.bitbucket.org/2.0 或 https://bitbucket.company.com" },
      { key: "projectKey", label: "Workspace / Project Key", placeholder: "例如 TEAM 或 ORDER", required: true },
      { key: "repoSlug", label: "仓库名称（Repo Slug）", placeholder: "例如 spark-order-hub", required: true },
      { key: "defaultBranch", label: "主干分支", placeholder: "main" },
      { key: "token", label: "访问令牌（可选）", placeholder: "App Password 或 Personal Access Token" },
    ],
    outputSchema: {
      "repo.fullName": "string — 仓库完整路径",
      "pullRequests[]": "{ id, title, state, author, sourceBranch, targetBranch, linkedTaskIds[] }",
      "branches[]": "{ name, latestCommit, updatedAt }",
      "commits[]": "{ hash, message, author, date, linkedTaskIds[] }",
      "summary": "{ openPrCount, branchCount, syncedAt }",
    },
    defaultConfig: { provider: "cloud", defaultBranch: "main" },
    samplePayload: {
      connected: true,
      mode: "live_mock",
      repo: { fullName: "spark-team/order-hub", defaultBranch: "main" },
      pullRequests: [
        {
          id: "PR-148",
          title: "feat(payment): HMAC-SHA256 验签与 5 分钟防重放窗口 [T-002]",
          state: "OPEN",
          author: "Levy",
          sourceBranch: "feat/T-002-hmac-verify",
          targetBranch: "main",
          linkedTaskIds: ["T-002"],
        },
        {
          id: "PR-151",
          title: "feat(orders): 有界状态机与幂等取消接口 [T-004]",
          state: "OPEN",
          author: "Anner",
          sourceBranch: "feat/T-004-order-fsm",
          targetBranch: "main",
          linkedTaskIds: ["T-004"],
        },
      ],
      branches: [
        { name: "main", latestCommit: "9c4f21a" },
        { name: "feat/T-002-hmac-verify", latestCommit: "7b12e84" },
        { name: "feat/T-003-order-drawer", latestCommit: "5d90a11" },
      ],
      commits: [
        { hash: "7b12e84", message: "test(payment): 覆盖超时 6 分钟与篡改签名用例 T-002", author: "Levy", linkedTaskIds: ["T-002"] },
        { hash: "5d90a11", message: "ui(orders): 订单侧滑时间轴抽屉初版 T-003", author: "林溪", linkedTaskIds: ["T-003"] },
      ],
    },
  },
  {
    id: "webhook",
    category: "ops",
    name: "HTTP / Webhook 探针",
    tagline: "对接任意内部 API、CI/CD 状态或环境健康端点",
    description: "通过标准 HTTP GET/POST 定时或按需拉取任意 JSON 端点，用于接通灰度环境水位、发版流水线、监控大盘与内部审批接口。",
    status: "active",
    icon: "webhook",
    accent: "emerald",
    configSchema: [
      { key: "endpointUrl", label: "HTTP 接口地址", placeholder: "https://ci.company.com/api/status", required: true },
      { key: "authHeader", label: "Authorization 头（可选）", placeholder: "Bearer xxx" },
    ],
    outputSchema: {
      connected: "boolean — 探针连通状态",
      statusCode: "number — HTTP 状态码",
      latencyMs: "number — 接口响应耗时",
      payload: "object — 返回的 JSON 载荷",
    },
    defaultConfig: {},
    samplePayload: {
      connected: true,
      statusCode: 200,
      latencyMs: 42,
      payload: { env: "staging-cn-east", release: "v2.4.0-rc3", health: "healthy", errorRate: "0.02%" },
    },
  },
  {
    id: "github",
    category: "code",
    name: "GitHub 仓库与 Actions",
    tagline: "同步 Pull Requests、CI Workflow 与 Release Tag",
    description: "对接 GitHub REST/GraphQL API，拉取开放 PR、Code Review 审批状态与 GitHub Actions 构建结论。",
    status: "planned",
    icon: "git-pull-request",
    accent: "slate",
    configSchema: [
      { key: "owner", label: "Organization / Owner", placeholder: "acme-org", required: true },
      { key: "repo", label: "Repository", placeholder: "core-service", required: true },
      { key: "token", label: "Personal Access Token", placeholder: "ghp_***" },
    ],
    outputSchema: {
      "pullRequests[]": "{ number, title, reviewDecision, checksStatus, author }",
      "workflows[]": "{ name, status, conclusion, commitSha }",
    },
    defaultConfig: {},
    samplePayload: {
      repo: "acme-org/core-service",
      pullRequests: [{ number: 412, title: "refactor: split payment ledger", reviewDecision: "APPROVED", checksStatus: "SUCCESS" }],
      workflows: [{ name: "CI / Test & Build", status: "completed", conclusion: "success" }],
    },
  },
  {
    id: "gitlab",
    category: "code",
    name: "GitLab 代码与流水线",
    tagline: "同步 Merge Requests 与 GitLab CI Pipeline",
    description: "适合私有化 GitLab 团队，实时同步 MR 合并状态与多阶段流水线结果。",
    status: "planned",
    icon: "git-merge",
    accent: "amber",
    configSchema: [
      { key: "baseUrl", label: "GitLab 地址", placeholder: "https://gitlab.company.com", required: true },
      { key: "projectId", label: "Project ID / Path", placeholder: "group/project", required: true },
    ],
    outputSchema: {
      "mergeRequests[]": "{ iid, title, state, pipelineStatus, author }",
      "pipelines[]": "{ id, ref, status, durationSec }",
    },
    defaultConfig: {},
    samplePayload: {
      mergeRequests: [{ iid: 89, title: "feat: order cancel idempotency", state: "opened", pipelineStatus: "passed" }],
    },
  },
  {
    id: "feishu_project",
    category: "project",
    name: "飞书项目（Meego）",
    tagline: "双向同步需求单、缺陷流转与迭代排期",
    description: "拉取飞书项目工作项、当前节点责任人与阻塞状态，映射为 Moot 全局流图或悬浮任务源。",
    status: "planned",
    icon: "clipboard-list",
    accent: "blue",
    configSchema: [
      { key: "projectKey", label: "空间 Key", placeholder: "spark_order", required: true },
      { key: "viewId", label: "视图 ID（可选）", placeholder: "view_sprint_12" },
    ],
    outputSchema: {
      "workItems[]": "{ id, title, workItemType, currentNode, owner, priority }",
    },
    defaultConfig: {},
    samplePayload: {
      workItems: [
        { id: "REQ-902", title: "多渠道订单支付幂等改造", workItemType: "需求", currentNode: "开发中", owner: "Anner", priority: "P0" },
        { id: "BUG-314", title: "超时取消偶发重复库存回补", workItemType: "缺陷", currentNode: "待修复", owner: "Levy", priority: "P1" },
      ],
    },
  },
  {
    id: "jira",
    category: "project",
    name: "Jira 敏捷单据",
    tagline: "按 JQL 拉取 Epic、Story 与线上缺陷状态",
    description: "通过 JQL 过滤同步研发单据状态，打通产研排期与本地代码边界防冲突。",
    status: "planned",
    icon: "list-checks",
    accent: "blue",
    configSchema: [
      { key: "baseUrl", label: "Jira 实例地址", placeholder: "https://jira.company.com", required: true },
      { key: "jql", label: "同步 JQL", placeholder: "project = SPARK AND sprint in openSprints()" },
    ],
    outputSchema: {
      "issues[]": "{ key, summary, status, assignee, priority }",
    },
    defaultConfig: {},
    samplePayload: {
      issues: [{ key: "SPK-104", summary: "Order state machine guard", status: "In Progress", assignee: "Anner", priority: "High" }],
    },
  },
  {
    id: "feishu_doc",
    category: "docs",
    name: "飞书云文档 / 知识库",
    tagline: "直接同步在线 PRD、评审纪要与图文资源",
    description: "按文档 Token 或 Wiki 节点拉取最新 Markdown 与配图，自动分层切片写入 PostgreSQL 文档引擎。",
    status: "planned",
    icon: "file-text",
    accent: "violet",
    configSchema: [
      { key: "docToken", label: "文档或 Wiki Token", placeholder: "doxcnXXXXXXXX", required: true },
    ],
    outputSchema: {
      title: "string — 文档标题",
      sectionsCount: "number — 自动切分章节数",
      updatedAt: "string — 文档最后更新时间",
    },
    defaultConfig: {},
    samplePayload: {
      title: "星火订单与履约系统 PRD v2.4",
      sectionsCount: 18,
      updatedAt: "2026-12-15T10:30:00Z",
    },
  },
  {
    id: "figma",
    category: "docs",
    name: "Figma 设计稿画板",
    tagline: "同步核心交互页面缩略图、标注变更与设计评审状态",
    description: "关联 Figma 文件与 Frame 节点，把最新设计稿版本与前端任务卡联动展示。",
    status: "planned",
    icon: "palette",
    accent: "rose",
    configSchema: [
      { key: "fileKey", label: "Figma File Key", placeholder: "aBcDeFgHiJkLmN", required: true },
    ],
    outputSchema: {
      "frames[]": "{ id, name, lastModified, thumbnailUrl, commentCount }",
    },
    defaultConfig: {},
    samplePayload: {
      frames: [
        { id: "12:401", name: "履约主看板 · 桌面端", lastModified: "2 小时前", commentCount: 2 },
        { id: "12:518", name: "订单时间轴侧滑抽屉", lastModified: "35 分钟前", commentCount: 0 },
      ],
    },
  },
  {
    id: "k8s_sentry",
    category: "ops",
    name: "Kubernetes / Sentry 观测",
    tagline: "实时汇聚 Pod 健康度、发布灰度水位与线上异常率",
    description: "将生产与预发环境的发布版本、错误率与关键告警引入上线门禁与运维态势空间。",
    status: "planned",
    icon: "activity",
    accent: "rose",
    configSchema: [
      { key: "cluster", label: "集群 / Namespace", placeholder: "prod-cn-east / spark-order", required: true },
      { key: "sentryProject", label: "Sentry 项目名（可选）", placeholder: "spark-order-api" },
    ],
    outputSchema: {
      "deployments[]": "{ name, imageTag, readyReplicas, desiredReplicas, status }",
      "errorRate5m": "number — 5 分钟接口错误率",
    },
    defaultConfig: {},
    samplePayload: {
      deployments: [
        { name: "order-api", imageTag: "v2.4.0-rc3", readyReplicas: 4, desiredReplicas: 4, status: "Healthy" },
        { name: "fulfillment-worker", imageTag: "v2.4.0-rc3", readyReplicas: 2, desiredReplicas: 2, status: "Healthy" },
      ],
      errorRate5m: 0.01,
    },
  },
];

function mapRow(row: any): ConnectorCatalogItem {
  return {
    id: row.id,
    category: row.category,
    name: row.name,
    tagline: row.tagline || "",
    description: row.description || "",
    status: row.status === "active" ? "active" : "planned",
    icon: row.icon || "plug",
    accent: row.accent || "cyan",
    configSchema: Array.isArray(row.config_schema) ? row.config_schema : [],
    outputSchema: row.output_schema && typeof row.output_schema === "object" ? row.output_schema : {},
    defaultConfig: row.default_config && typeof row.default_config === "object" ? row.default_config : {},
    samplePayload: row.sample_payload && typeof row.sample_payload === "object" ? row.sample_payload : {},
    updatedAt: row.updated_at ? new Date(row.updated_at).toISOString() : new Date().toISOString(),
  };
}

export async function ensureConnectorsSeed(): Promise<void> {
  for (const c of SEED_CONNECTORS) {
    await dbQuery(
      `INSERT INTO connectors
        (id, category, name, tagline, description, status, icon, accent, config_schema, output_schema, default_config, sample_payload)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9::jsonb,$10::jsonb,$11::jsonb,$12::jsonb)
       ON CONFLICT (id) DO NOTHING`,
      [
        c.id,
        c.category,
        c.name,
        c.tagline,
        c.description,
        c.status,
        c.icon,
        c.accent,
        JSON.stringify(c.configSchema),
        JSON.stringify(c.outputSchema),
        JSON.stringify(c.defaultConfig),
        JSON.stringify(c.samplePayload),
      ]
    );
  }
}

export async function listConnectors(): Promise<ConnectorCatalogItem[]> {
  const res = await dbQuery(
    `SELECT * FROM connectors ORDER BY CASE WHEN status = 'active' THEN 0 ELSE 1 END, category, id`
  );
  return res.rows.map(mapRow);
}

export async function getConnectorById(id: string): Promise<ConnectorCatalogItem | null> {
  const clean = id.trim().toLowerCase().replace(/^connector:/, "").replace(/-/g, "_");
  const res = await dbQuery("SELECT * FROM connectors WHERE id = $1", [clean]);
  return res.rows[0] ? mapRow(res.rows[0]) : null;
}

export async function upsertConnectorItem(
  input: Partial<ConnectorCatalogItem> & { id: string }
): Promise<ConnectorCatalogItem> {
  const id = input.id.trim().toLowerCase().replace(/^connector:/, "").replace(/[^a-z0-9_]+/g, "_");
  const existing = await getConnectorById(id);
  const merged = {
    id,
    category: input.category || existing?.category || "ops",
    name: input.name?.trim() || existing?.name || id,
    tagline: input.tagline?.trim() ?? existing?.tagline ?? "",
    description: input.description?.trim() ?? existing?.description ?? "",
    status: input.status || existing?.status || "planned",
    icon: input.icon || existing?.icon || "plug",
    accent: input.accent || existing?.accent || "cyan",
    configSchema: input.configSchema ?? existing?.configSchema ?? [],
    outputSchema: input.outputSchema ?? existing?.outputSchema ?? {},
    defaultConfig: input.defaultConfig ?? existing?.defaultConfig ?? {},
    samplePayload: input.samplePayload ?? existing?.samplePayload ?? {},
  };

  const res = await dbQuery(
    `INSERT INTO connectors
      (id, category, name, tagline, description, status, icon, accent, config_schema, output_schema, default_config, sample_payload, updated_at)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9::jsonb,$10::jsonb,$11::jsonb,$12::jsonb,NOW())
     ON CONFLICT (id) DO UPDATE SET
       category = EXCLUDED.category,
       name = EXCLUDED.name,
       tagline = EXCLUDED.tagline,
       description = EXCLUDED.description,
       status = EXCLUDED.status,
       icon = EXCLUDED.icon,
       accent = EXCLUDED.accent,
       config_schema = EXCLUDED.config_schema,
       output_schema = EXCLUDED.output_schema,
       default_config = EXCLUDED.default_config,
       sample_payload = EXCLUDED.sample_payload,
       updated_at = NOW()
     RETURNING *`,
    [
      merged.id,
      merged.category,
      merged.name,
      merged.tagline,
      merged.description,
      merged.status,
      merged.icon,
      merged.accent,
      JSON.stringify(merged.configSchema),
      JSON.stringify(merged.outputSchema),
      JSON.stringify(merged.defaultConfig),
      JSON.stringify(merged.samplePayload),
    ]
  );
  return mapRow(res.rows[0]);
}
