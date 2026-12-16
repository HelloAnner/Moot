import { ensureDatabaseSchema } from "../db/migrate.js";
import { ensureBuiltinBlueprintsSeed } from "./blueprint-store.js";
import { ensureConnectorsSeed } from "./connector-catalog-store.js";
import { ensureVisualSpaceSeed } from "./visual-space-store.js";
import {
  appendMailboxLetter,
  autoLayoutProjectCanvas,
  buildDefaultTopology,
  createProjectFolder,
  deleteDagNodeAndSubtree,
  deleteEdgesTouchingNode,
  getProjectIdBySlug,
  listProjects,
  readArchitecture,
  readTopology,
  upsertDagEdge,
  upsertDagNode,
  writeArchitecture,
  writeContracts,
  writePrd,
  writeTaskMemo,
} from "./project-store.js";
import { loadUsers, syncAllProjectMembersToUsers } from "./user-store.js";
import { findOverlappingNodePairs, getCanonicalL0NodeSize } from "../layout/spatial-layout.js";
import { dbQuery, getPool } from "../db/pool.js";

/**
 * Non-destructive Swan Song reconciliation for existing demo project `spark-order-hub`:
 * 1. Evicts legacy Phase-2 `release_gate` nodes from L0 (preserving the frozen blueprint definition).
 * 2. Relocates domain-specific document nodes off L0 into their matching L2 architecture domain subcanvas.
 * 3. Ensures the 5 core L0 nodes (4 aligned spine cards + 1 centered mailbox island) & canonical edges exist.
 * 4. Runs deterministic spatial auto-layout so L0 is strictly aligned and zero-overlap.
 */
async function reconcileDemoPanoramicCanvas(slug: string): Promise<void> {
  const [topo, arch] = await Promise.all([readTopology(slug), readArchitecture(slug)]);
  const defaults = buildDefaultTopology();
  const byId = new Map(topo.nodes.map((n) => [n.id, n]));
  const domainById = new Map(arch.domains.map((d) => [d.id, d]));

  const legacyReleaseGates = topo.nodes.filter(
    (n) => n.type === "release_gate" || n.id === "node-release_gate"
  );
  const misplacedDomainDocs = topo.nodes.filter((n) => {
    if (n.type !== "document") return false;
    const cat = String(n.config?.docCategory || "");
    if (cat === "prd") return false;
    const domId = typeof n.config?.domainId === "string" ? n.config.domainId.trim() : "";
    return Boolean(domId && domainById.has(domId));
  });

  const missingCore = defaults.nodes.filter((d) => !byId.has(d.id));
  const coreMisaligned = defaults.nodes.some((core) => {
    const existing = byId.get(core.id);
    if (!existing) return true;
    const expectedDim = getCanonicalL0NodeSize(core.type);
    return (
      existing.size?.w !== expectedDim.w ||
      existing.size?.h !== expectedDim.h ||
      Math.abs(existing.position.x - core.position.x) > 2 ||
      Math.abs(existing.position.y - core.position.y) > 2
    );
  });
  const overlaps = findOverlappingNodePairs(
    topo.nodes.map((n) => ({
      id: n.id,
      x: n.position.x,
      y: n.position.y,
      w: n.size?.w || 264,
      h: n.size?.h || 176,
    })),
    16
  );

  if (
    legacyReleaseGates.length === 0 &&
    misplacedDomainDocs.length === 0 &&
    missingCore.length === 0 &&
    !coreMisaligned &&
    overlaps.length === 0
  ) {
    return;
  }

  // 1. Remove legacy `release_gate` nodes from L0 (blueprint remains preserved for Phase 2)
  for (const legacy of legacyReleaseGates) {
    await deleteDagNodeAndSubtree(slug, legacy.id);
    byId.delete(legacy.id);
  }

  // 2. Relocate domain-specific docs cleanly into their L2 domain subcanvas
  const relocatedDomains = new Set<string>();
  for (const doc of misplacedDomainDocs) {
    const domId = String(doc.config?.domainId || "").trim();
    const dom = domainById.get(domId);
    if (!dom) continue;
    await deleteEdgesTouchingNode(slug, doc.id, null);
    await upsertDagNode(slug, {
      ...doc,
      parentNodeId: dom.id,
      size: getCanonicalL0NodeSize("document"),
    });
    const firstComp = dom.components?.[dom.components.length - 1] || dom.components?.[0];
    if (firstComp) {
      await upsertDagEdge(slug, {
        id: `subedge-${doc.id}-${firstComp.id}`,
        parentNodeId: dom.id,
        from: doc.id,
        to: firstComp.id,
        label: "设计方案输入",
        kind: "flow",
        color: "#3f76ff",
      });
    }
    byId.delete(doc.id);
    relocatedDomains.add(dom.id);
  }

  // 3. Upsert/normalize the 5 core L0 nodes (preserve connector config, normalize verbose legacy titles/sizes)
  const LEGACY_VERBOSE_TITLES = new Set([
    "PRD 需求源",
    "PRD 需求文档",
    "系统领域架构",
    "系统架构设计",
    "任务看板 · 成员在手任务",
    "任务与人员分工",
    "代码仓库 · 交付物落地",
    "Bitbucket 交付",
    "Bitbucket 代码仓库",
  ]);
  for (const core of defaults.nodes) {
    const existing = byId.get(core.id);
    if (!existing) {
      await upsertDagNode(slug, core);
      byId.set(core.id, core);
    } else {
      const normalizedTitle = LEGACY_VERBOSE_TITLES.has(existing.title)
        ? core.title
        : existing.title;
      const updated = {
        ...existing,
        title: normalizedTitle,
        subtitle: core.subtitle,
        position: core.position,
        size: core.size,
      };
      await upsertDagNode(slug, updated);
      byId.set(core.id, updated);
    }
  }

  // 4. Deduplicate & normalize core L0 edges cleanly
  const refreshed = await readTopology(slug);
  const canonicalPairMap = new Map(defaults.edges.map((e) => [`${e.from}->${e.to}`, e]));
  const seenPairs = new Set<string>();
  const duplicateEdgeIds: string[] = [];
  for (const e of refreshed.edges) {
    const key = `${e.from}->${e.to}`;
    const canonical = canonicalPairMap.get(key);
    if (seenPairs.has(key)) {
      duplicateEdgeIds.push(e.id);
      continue;
    }
    seenPairs.add(key);
    if (canonical) {
      if (e.id !== canonical.id) duplicateEdgeIds.push(e.id);
      await upsertDagEdge(slug, canonical);
    }
  }
  if (duplicateEdgeIds.length > 0) {
    const projectId = await getProjectIdBySlug(slug);
    if (projectId) {
      await dbQuery("DELETE FROM canvas_edges WHERE project_id = $1 AND id = ANY($2::text[])", [
        projectId,
        duplicateEdgeIds,
      ]);
    }
  }
  for (const edge of defaults.edges) {
    if (byId.has(edge.from) && byId.has(edge.to) && !seenPairs.has(`${edge.from}->${edge.to}`)) {
      await upsertDagEdge(slug, edge);
    }
  }

  // 5. Run deterministic spatial layout on L0 and any affected L2 domains
  await autoLayoutProjectCanvas(slug, { parentNodeId: null, force: true });
  for (const domId of relocatedDomains) {
    await autoLayoutProjectCanvas(slug, { parentNodeId: domId, force: true });
  }
}

export async function ensureDemoSeed(): Promise<void> {
  // Serialize multi-process bootstrap across concurrent server startups / test workers
  const lockClient = await getPool().connect();
  try {
    await lockClient.query("SELECT pg_advisory_lock(hashtext('moot:bootstrap-seed'))");
    await ensureDemoSeedLocked();
  } finally {
    await lockClient.query("SELECT pg_advisory_unlock(hashtext('moot:bootstrap-seed'))").catch(() => {});
    lockClient.release();
  }
}

async function ensureDemoSeedLocked(): Promise<void> {
  await ensureDatabaseSchema();
  await Promise.all([
    ensureVisualSpaceSeed(),
    ensureConnectorsSeed(),
    ensureBuiltinBlueprintsSeed(),
    loadUsers(),
  ]);
  const projects = await listProjects();
  if (projects.length > 0) {
    if (projects.some((p) => p.slug === "spark-order-hub")) {
      await reconcileDemoPanoramicCanvas("spark-order-hub").catch((err) => {
        console.warn("[seed] reconcileDemoPanoramicCanvas skipped:", err?.message || err);
      });
    }
    await syncAllProjectMembersToUsers().catch((err) => {
      console.warn("[seed] syncAllProjectMembersToUsers skipped:", err?.message || err);
    });
    return;
  }

  const slug = "spark-order-hub";
  await createProjectFolder({
    slug,
    name: "星火订单与履约系统",
    tagline: "3 人产研小队 2 周并行落地高可靠订单状态机、支付回调与履约看板",
    techStack: ["TypeScript", "Next.js", "Node.js", "PostgreSQL"],
    repoHint: "github.com/spark-team/order-hub (monorepo: apps/web + services/api)",
    members: [
      { id: "u-anner", name: "Anner", role: "架构与核心域", specialty: "状态机/架构契约", avatarColor: "#C46A4A" },
      { id: "u-levy", name: "Levy", role: "支付与集成后端", specialty: "支付网关/回调幂等", avatarColor: "#4D7B62" },
      { id: "u-linxi", name: "林溪", role: "前端与交互", specialty: "履约台 UI/实时流", avatarColor: "#B8823A" },
    ],
    createdBy: "Anner",
    architectureNotes:
      "采用模块化单体（Modular Monolith），按订单状态域、支付网关域、履约通知域与前端工作台域四块清晰隔离；域间通过显式 DTO 契约和领域事件通信，禁止跨域直接写表。",
  });

  await writePrd(
    slug,
    `# 星火订单与履约系统 · 产品需求文档（PRD）

> 本文档由外部产研导入，由 **Moot** 负责解析锚点、映射领域架构并拆解无冲突子任务。

## 1. 背景与核心目标 {#sec-overview}

解决当前多渠道订单状态分散、支付重复回调导致重复发货、运营无法实时看到履约卡点的问题。首期目标在 2 周内由 3 名研发本地并行完成从下单、支付验签、状态流转到运营履约台的可上线版本。

- **吞吐基线**：峰值 300 笔/分钟，支付回调 100% 幂等；
- **非目标**：首期不做多币种清分与供应商自动采购。

## 2. 订单生命周期与状态机 {#sec-order-flow}

订单严格遵循单向有界状态机：\`created → paid → fulfilling → completed\`；任意未发货状态均可幂等流转至 \`cancelled\`。

- 重复收到同一笔支付平台的成功通知时，必须返回 200 且不重复创建履约单；
- 取消订单时必须记录 \`cancel_reason\`，并异步触发库存回补与用户通知。

## 3. 支付回调与安全验签 {#sec-payment-webhook}

接入统一支付回调入口 \`POST /api/payments/webhook\`：

- 强校验 \`X-Signature\` HMAC-SHA256 与 \`X-Timestamp\`（允许 5 分钟漂移窗口，防重放）；
- 验签失败返回 401 并落安全审计日志；验签通过后以 \`payment_tx_id\` 去重，再调用订单状态域完成支付确认。

## 4. 履约追踪与异步通知 {#sec-fulfillment-notify}

订单进入 \`paid\` 后自动派生履约工单，仓库拣货/发货节点变更时向运营台推送实时状态流，并支持异常滞留（超过 2 小时未拣货）自动告警。

## 5. 运营履约工作台前端 {#sec-workbench-ui}

为运营与客服提供直观的订单履约视图：

- 顶部按状态筛选、支持订单号快速检索；
- 点开订单侧滑抽屉展示状态流转时间轴、支付流水号与取消原因；
- 收到后端 SSE 变更时局部平滑刷新，无需手动 F5。
`
  );

  await writeArchitecture(slug, {
    version: 1,
    updated_at: new Date().toISOString(),
    summary:
      "四域模块化单体架构：前端履约台消费订单与实时流 API；支付网关域专注验签与幂等去重；订单状态域独享状态机与主表写权；履约通知域订阅领域事件异步推进。",
    domains: [
      {
        id: "domain-workbench",
        name: "履约前端工作台域",
        layer: "experience",
        color_token: "amber",
        owner: "林溪",
        responsibility: "订单列表、状态时间轴抽屉、SSE 实时刷新与取消原因展示",
        code_roots: ["apps/web/src/features/orders/"],
        prd_refs: ["sec-workbench-ui"],
        position: { x: 40, y: 150 },
        components: [
          {
            id: "comp-order-board",
            name: "订单履约主视图",
            kind: "ui",
            responsibility: "状态筛选、订单号检索与多状态徽章列表",
            code_paths: ["apps/web/src/features/orders/OrderBoard.tsx"],
            supporting_task_ids: ["T-003"],
            position: { x: 60, y: 90 },
          },
          {
            id: "comp-order-drawer",
            name: "订单时间轴抽屉",
            kind: "ui",
            responsibility: "展示状态跃迁记录、支付流水号与取消原因",
            code_paths: ["apps/web/src/features/orders/OrderDrawer.tsx"],
            supporting_task_ids: ["T-003"],
            position: { x: 410, y: 90 },
          },
          {
            id: "comp-order-sse",
            name: "SSE 实时状态订阅器",
            kind: "service",
            responsibility: "监听后端推送并局部刷新列表与抽屉，零闪烁",
            code_paths: ["apps/web/src/features/orders/useOrderStream.ts"],
            supporting_task_ids: ["T-007"],
            position: { x: 235, y: 310 },
          },
        ],
        internal_edges: [
          { id: "ie-wb-1", from: "comp-order-board", to: "comp-order-drawer", kind: "shared", label: "选中订单展开详情" },
          { id: "ie-wb-2", from: "comp-order-sse", to: "comp-order-board", kind: "event", label: "增量状态补丁" },
          { id: "ie-wb-3", from: "comp-order-sse", to: "comp-order-drawer", kind: "event", label: "实时追加时间轴" },
        ],
      },
      {
        id: "domain-order",
        name: "订单状态核心域",
        layer: "domain",
        color_token: "sage",
        owner: "Anner",
        responsibility: "订单聚合根、有界状态机流转、取消幂等校验与事件发布",
        code_roots: ["services/api/src/domains/orders/"],
        prd_refs: ["sec-order-flow", "sec-overview"],
        position: { x: 460, y: 40 },
        components: [
          {
            id: "comp-order-contract",
            name: "OrderDTO & 表结构",
            kind: "contract",
            responsibility: "统一 OrderStatus 枚举、DTO 契约与订单主表 Schema",
            code_paths: ["packages/contracts/src/order.ts", "services/api/src/db/orders.schema.ts"],
            supporting_task_ids: ["T-001"],
            position: { x: 60, y: 90 },
          },
          {
            id: "comp-order-fsm",
            name: "有界状态机引擎",
            kind: "service",
            responsibility: "强约束 created→paid→fulfilling→completed 与幂等取消跃迁",
            code_paths: ["services/api/src/domains/orders/state-machine.ts"],
            supporting_task_ids: ["T-004"],
            position: { x: 420, y: 90 },
          },
          {
            id: "comp-order-service",
            name: "订单应用服务与事件总线",
            kind: "worker",
            responsibility: "暴露 markPaid / cancelOrder 并发布 OrderPaid / OrderCancelled",
            code_paths: ["services/api/src/domains/orders/service.ts"],
            supporting_task_ids: ["T-004", "T-006"],
            position: { x: 780, y: 90 },
          },
        ],
        internal_edges: [
          { id: "ie-ord-1", from: "comp-order-contract", to: "comp-order-fsm", kind: "shared", label: "状态枚举约束" },
          { id: "ie-ord-2", from: "comp-order-fsm", to: "comp-order-service", kind: "api", label: "校验跃迁后落库发事件" },
        ],
      },
      {
        id: "domain-payment",
        name: "支付回调与验签域",
        layer: "orchestration",
        color_token: "terracotta",
        owner: "Levy",
        responsibility: "Webhook HMAC 验签、时间窗防重放、交易流水幂等表",
        code_roots: ["services/api/src/domains/payments/"],
        prd_refs: ["sec-payment-webhook"],
        position: { x: 460, y: 310 },
        components: [
          {
            id: "comp-pay-sig",
            name: "HMAC 签名与防重放网关",
            kind: "gateway",
            responsibility: "校验 X-Signature 与 ±300s X-Timestamp，拦截伪造请求",
            code_paths: ["services/api/src/domains/payments/signature.ts"],
            supporting_task_ids: ["T-002"],
            position: { x: 60, y: 110 },
          },
          {
            id: "comp-pay-dedup",
            name: "回调幂等分发器",
            kind: "service",
            responsibility: "按 payment_tx_id 去重并可靠调用 orderService.markPaid",
            code_paths: ["services/api/src/domains/payments/webhook.ts"],
            supporting_task_ids: ["T-002", "T-006"],
            position: { x: 440, y: 110 },
          },
        ],
        internal_edges: [
          { id: "ie-pay-1", from: "comp-pay-sig", to: "comp-pay-dedup", kind: "api", label: "验签通过的回调载荷" },
        ],
      },
      {
        id: "domain-fulfillment",
        name: "履约派单与通知域",
        layer: "foundation",
        color_token: "slate",
        owner: "Levy",
        responsibility: "监听 OrderPaid 事件创建履约单、超时滞留巡检与 SSE 推送",
        code_roots: ["services/api/src/domains/fulfillment/"],
        prd_refs: ["sec-fulfillment-notify"],
        position: { x: 880, y: 175 },
        components: [
          {
            id: "comp-fulfill-worker",
            name: "履约派生 Worker",
            kind: "worker",
            responsibility: "幂等消费 OrderPaid 创建仓库履约单，巡检 2h 滞留告警",
            code_paths: ["services/api/src/domains/fulfillment/worker.ts"],
            supporting_task_ids: ["T-005"],
            position: { x: 80, y: 110 },
          },
          {
            id: "comp-fulfill-stream",
            name: "实时状态推送通道",
            kind: "queue",
            responsibility: "将拣货/发货/滞留变更通过 SSE 推至前端工作台",
            code_paths: ["apps/web/src/features/orders/useOrderStream.ts"],
            supporting_task_ids: ["T-005", "T-007"],
            position: { x: 450, y: 110 },
          },
        ],
        internal_edges: [
          { id: "ie-ful-1", from: "comp-fulfill-worker", to: "comp-fulfill-stream", kind: "event", label: "履约状态变更事件" },
        ],
      },
    ],
    edges: [
      {
        id: "edge-ui-order",
        from: "domain-workbench",
        to: "domain-order",
        kind: "api",
        label: "查询订单与发起取消",
        contract_ref: "contract-order-api",
      },
      {
        id: "edge-pay-order",
        from: "domain-payment",
        to: "domain-order",
        kind: "api",
        label: "验签通过 → 确认支付",
        contract_ref: "contract-payment-callback",
      },
      {
        id: "edge-order-fulfill",
        from: "domain-order",
        to: "domain-fulfillment",
        kind: "event",
        label: "OrderPaid / OrderCancelled",
        contract_ref: "contract-domain-events",
      },
      {
        id: "edge-fulfill-ui",
        from: "domain-fulfillment",
        to: "domain-workbench",
        kind: "event",
        label: "SSE 履约状态实时推送",
        contract_ref: "contract-order-api",
      },
    ],
  });

  await writeContracts(
    slug,
    `# 星火订单与履约系统 · 共享接口与数据契约

> 由 Moot 统一维护。任何跨模块字段变动请先告知 Moot，Moot 会同步更新本文档并通知受影响的队友。

## 1. 订单状态枚举与查询契约 {#contract-order-api}

\`\`\`ts
export type OrderStatus = "created" | "paid" | "fulfilling" | "completed" | "cancelled";

export interface OrderDTO {
  id: string;
  orderNo: string;
  status: OrderStatus;
  amountCents: number;
  paymentTxId?: string;
  cancelReason?: string;
  updatedAt: string;
}
\`\`\`

- \`GET /api/orders?status=&q=\` → \`{ items: OrderDTO[], nextCursor?: string }\`
- \`POST /api/orders/:id/cancel\` → Body: \`{ reason: string }\` → 返回更新后 \`OrderDTO\`

## 2. 支付回调内部契约 {#contract-payment-callback}

- 外部入口：\`POST /api/payments/webhook\`
- 必带请求头：\`X-Signature\` (HMAC-SHA256 hex)、\`X-Timestamp\` (Unix 秒，±300s)
- 支付域验签并去重后调用：\`orderService.markPaid({ orderId, paymentTxId, paidAt })\`（必须幂等）

## 3. 领域事件契约 {#contract-domain-events}

\`\`\`ts
export interface OrderPaidEvent {
  type: "OrderPaid";
  orderId: string;
  paymentTxId: string;
  occurredAt: string;
}

export interface OrderCancelledEvent {
  type: "OrderCancelled";
  orderId: string;
  cancelReason: string;
  occurredAt: string;
}
\`\`\`
`
  );

  const now = new Date().toISOString();
  const seedTasks = [
    {
      id: "T-001",
      handwritten_summary: "敲定共享类型与订单基础表结构",
      assignee: "Anner",
      status: "done" as const,
      domain_id: "domain-order",
      wave: 1,
      prd_refs: ["sec-overview", "sec-order-flow"],
      depends_on: [],
      blocks: ["T-002", "T-003", "T-004"],
      owned_paths: ["packages/contracts/src/order.ts", "services/api/src/db/orders.schema.ts"],
      shared_touchpoints: [],
      out_of_scope: ["apps/web/**", "services/api/src/domains/payments/**"],
      contract_refs: ["contract-order-api", "contract-domain-events"],
      body: `## 1. 任务目标\n落地全系统共享的 \`OrderDTO\`、\`OrderStatus\` 枚举及基础订单表结构，为 Wave 2 三线并行提供稳定地基。\n\n## 2. 验收标准\n- [x] 类型包通过 \`tsc --noEmit\`\n- [x] 数据库迁移脚本在本地空库一次跑通`,
    },
    {
      id: "T-002",
      handwritten_summary: "实现支付回调 HMAC 验签与防重放",
      assignee: "Levy",
      status: "in_progress" as const,
      domain_id: "domain-payment",
      wave: 2,
      prd_refs: ["sec-payment-webhook"],
      depends_on: ["T-001"],
      blocks: ["T-006"],
      owned_paths: ["services/api/src/domains/payments/webhook.ts", "services/api/src/domains/payments/signature.ts"],
      shared_touchpoints: ["services/api/src/routes/index.ts"],
      out_of_scope: ["services/api/src/domains/orders/**", "apps/web/**"],
      contract_refs: ["contract-payment-callback"],
      body: `## 1. 任务目标\n实现 \`POST /api/payments/webhook\` 的 HMAC-SHA256 签名校验、±300s 时间窗防重放与 \`payment_tx_id\` 幂等拦截。\n\n## 2. 边界说明\n只负责验签与流水去重，通过后调用 \`orderService.markPaid\` 接口，不得直接操作订单表。\n\n## 3. 验收标准\n- [ ] 篡改签名、超时 6 分钟、重复 txId 三类单测全绿\n- [ ] 验签失败记录脱敏审计日志并返回 401`,
    },
    {
      id: "T-003",
      handwritten_summary: "搭建订单履约列表与时间轴抽屉",
      assignee: "林溪",
      status: "in_progress" as const,
      domain_id: "domain-workbench",
      wave: 2,
      prd_refs: ["sec-workbench-ui"],
      depends_on: ["T-001"],
      blocks: ["T-007"],
      owned_paths: ["apps/web/src/features/orders/OrderBoard.tsx", "apps/web/src/features/orders/OrderDrawer.tsx"],
      shared_touchpoints: ["packages/contracts/src/order.ts"],
      out_of_scope: ["services/api/**"],
      contract_refs: ["contract-order-api"],
      body: `## 1. 任务目标\n基于 \`OrderDTO\` 契约实现运营履约台主列表、状态筛选及订单详情侧滑抽屉，先使用契约 Mock 数据并行联调。\n\n## 2. 验收标准\n- [ ] 展示订单状态流转时间轴、支付单号与 \`cancelReason\`\n- [ ] 组件单测覆盖 5 种订单状态渲染`,
    },
    {
      id: "T-004",
      handwritten_summary: "实现订单有界状态机与幂等取消",
      assignee: "Anner",
      status: "ready" as const,
      domain_id: "domain-order",
      wave: 2,
      prd_refs: ["sec-order-flow"],
      depends_on: ["T-001"],
      blocks: ["T-005", "T-006"],
      owned_paths: ["services/api/src/domains/orders/state-machine.ts", "services/api/src/domains/orders/service.ts"],
      shared_touchpoints: ["services/api/src/routes/index.ts"],
      out_of_scope: ["services/api/src/domains/payments/**", "apps/web/**"],
      contract_refs: ["contract-order-api", "contract-payment-callback", "contract-domain-events"],
      body: `## 1. 任务目标\n实现 \`created → paid → fulfilling → completed\` 及幂等 \`cancelled\` 状态跃迁，暴露 \`markPaid\` 与 \`cancelOrder\`，并发布 \`OrderPaid\` / \`OrderCancelled\` 事件。\n\n## 2. 验收标准\n- [ ] 覆盖所有合法与非法跃迁单元测试\n- [ ] 重复调用 \`markPaid\` 保持幂等且不重复派发事件`,
    },
    {
      id: "T-005",
      handwritten_summary: "监听支付成功自动派生履约工单",
      assignee: "Levy",
      status: "backlog" as const,
      domain_id: "domain-fulfillment",
      wave: 2,
      prd_refs: ["sec-fulfillment-notify"],
      depends_on: ["T-004"],
      blocks: ["T-007"],
      owned_paths: ["services/api/src/domains/fulfillment/worker.ts"],
      shared_touchpoints: [],
      out_of_scope: ["services/api/src/domains/orders/**", "apps/web/**"],
      contract_refs: ["contract-domain-events"],
      body: `## 1. 任务目标\n订阅 \`OrderPaid\` 事件生成仓库履约单，并对超过 2 小时未拣货的工单触发滞留告警。\n\n## 2. 验收标准\n- [ ] 收到重复 \`OrderPaid\` 事件时仅生成一条履约单`,
    },
    {
      id: "T-006",
      handwritten_summary: "打通支付回调到订单状态端到端联调",
      assignee: "Anner",
      status: "review_or_blocked" as const,
      domain_id: "domain-payment",
      wave: 3,
      prd_refs: ["sec-payment-webhook", "sec-order-flow"],
      depends_on: ["T-002", "T-004"],
      blocks: ["T-007"],
      owned_paths: ["services/api/tests/e2e/payment-to-order.test.ts"],
      shared_touchpoints: ["services/api/src/routes/index.ts"],
      out_of_scope: ["apps/web/**"],
      contract_refs: ["contract-payment-callback"],
      body: `## 1. 任务目标\n串联支付回调验签与订单状态机，验证真实签名请求落库并派发 \`OrderPaid\` 事件的完整闭环。\n\n## 2. 当前阻塞原因\n等待 \`#T-002\` 与 \`#T-004\` 完成合并后解锁执行。`,
    },
    {
      id: "T-007",
      handwritten_summary: "接入履约 SSE 实时状态流并验收上线",
      assignee: "林溪",
      status: "backlog" as const,
      domain_id: "domain-workbench",
      wave: 3,
      prd_refs: ["sec-workbench-ui", "sec-fulfillment-notify"],
      depends_on: ["T-003", "T-005", "T-006"],
      blocks: [],
      owned_paths: ["apps/web/src/features/orders/useOrderStream.ts"],
      shared_touchpoints: [],
      out_of_scope: ["services/api/src/domains/payments/**"],
      contract_refs: ["contract-order-api"],
      body: `## 1. 任务目标\n前端履约工作台接入后端 SSE 状态流，实现无刷新状态更新与最终上线验收。`,
    },
  ];

  for (const t of seedTasks) {
    await writeTaskMemo(slug, {
      ...t,
      fileName: `${t.id}.md`,
      updated_at: now,
    });
  }

  await appendMailboxLetter(slug, {
    recipient: "Anner",
    kind: "task_ready",
    title: "#T-004 已就绪，可下载纸条直接开工",
    summary: "前置 #T-001 共享类型与订单表已完成，你的核心状态机任务已解锁。",
    body: "Hi Anner～\n\n`#T-001` 已经稳稳落盘了！你名下的 **`#T-004 实现订单有界状态机与幂等取消`** 前置依赖已经全部满足。\n\n- 可以直接在任务白板点开 `#T-004` 下载自包含任务 `.md` 文件交给本地工具开工；\n- 提醒一下：Levy 正在进行的 `#T-002` 也可能会碰 `services/api/src/routes/index.ts`，挂载路由时记得跟我说一声，我来帮你们错开哦。",
    relatedTaskIds: ["T-004", "T-002"],
    relatedDomainIds: ["domain-order"],
  });

  await appendMailboxLetter(slug, {
    recipient: "Anner",
    kind: "scope_conflict",
    title: "热点文件提醒：routes/index.ts 被 #T-002 与 #T-004 共同引用",
    summary: "建议两位在各自域内导出子 Router，最后统一追加一行注册，避免合并冲突。",
    body: "检测到共享热点文件重叠：`services/api/src/routes/index.ts`。\n\n- **#T-002（Levy · 进行中）**：将注册 `/api/payments/webhook`\n- **#T-004（Anner · 可认领）**：将注册 `/api/orders/*`\n\n**Moot 协调建议**：各自只在 `domains/<domain>/routes.ts` 内写路由，不在 `routes/index.ts` 里做顺手重构，合并时仅追加单行 import。",
    relatedTaskIds: ["T-002", "T-004"],
    relatedDomainIds: ["domain-order", "domain-payment"],
  });

  await appendMailboxLetter(slug, {
    recipient: "林溪",
    kind: "contract_or_prd_delta",
    title: "共享契约已定稿：OrderDTO 已包含 cancelReason 字段",
    summary: "可以放心基于 contract-order-api 并行开发前端抽屉，无需等后端接口落库。",
    body: "Hi 林溪～\n\n`#T-001` 已经把 `OrderDTO` 定稿写入共享契约板：\n\n- **ADDED**: `cancelReason?: string` 字段已就位\n- **ADDED**: `GET /api/orders?status=&q=` 分页游标结构已确认\n\n你的 `#T-003` 可以完全不阻塞，直接按契约 Mock 数据先把列表与侧滑时间轴做漂亮！",
    relatedTaskIds: ["T-003", "T-001"],
    relatedDomainIds: ["domain-workbench"],
  });

  await appendMailboxLetter(slug, {
    recipient: "broadcast",
    kind: "system_welcome",
    title: "欢迎来到星火订单与履约系统 · Moot 已完成全局拆解",
    summary: "已基于外部 PRD 与模块化单体架构生成 4 个领域、3 份契约与 7 张任务纸条。",
    body: "大家好，我是 **Moot** ✦\n\n我已经研读完外部 PRD 和大家的架构约定，把整套系统整理成 4 个清晰的业务领域与 7 张带边界的任务纸条贴上白板了。\n\n- 需要修改 PRD、调整架构图、新增纸条或汇报进度，随时点右下角找我就行；\n- 拿纸条开工前记得点开下载 `.md` 文件，里面已经写好了边界、契约和队友正在改的路径。",
    relatedTaskIds: [],
    relatedDomainIds: ["domain-workbench", "domain-order", "domain-payment", "domain-fulfillment"],
  });

  await syncAllProjectMembersToUsers().catch(() => {});
}
