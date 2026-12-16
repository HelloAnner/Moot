# 02 · 受控空间组件引擎与数据填充契约规范

> [!WARNING]
> **状态：Phase 2 远期通用底座设计（Phase 1 期间冻结参考）**
> 本文档定义「通用自由组件蓝图引擎（`surface_code` / `interior_code` 沙箱生成、通用 `data_schema` 契约与全局配置台双态实景预览）」。
> 当前 **Phase 1 垂直场景主线**已收刀聚焦单一产研协同场景的固定核心节点与确定性交互，详见 [00-vertical-scenario-roadmap.md](../00-vertical-scenario-roadmap.md)。仓库内已有的沙箱引擎与蓝图表作为 Phase 2 资产保留但**暂停新增开发**，待垂直场景做到每天可用并满足回归门槛后，再按 [99-future-general-platform/README.md](./README.md) 演进为「厚领域能力包 × 薄生成式空间视图」。

> 本文档定义「美学护栏 + Moot 最高自由度生成空间 UI」的运行沙箱、双态预览协议，以及蓝图级 `data_schema` 字段填充契约。

---

## 1. 组件蓝图 = 外貌（双态受控代码）+ 数据契约（存储与填数规范）

在「全局配置模式 → 组件蓝图管理」中，Moot 装配师创建的每一个组件蓝图都完整定义两大部分：

### 1.1 外貌部分（最高自由度受控 JSX）

- **`surface_code`（画布悬浮态代码）**：该组件悬浮在全局数据流画布上时的真实节点形态。
- **`interior_code`（双击进入态代码）**：用户双击进入该组件内部后的完整空间页面。
- **函数签名约定**：
  - Moot 输出一段纯 React JSX 表达式或名为 `Component` / `default` 的函数组件，接收标准 Props：
    ```ts
    interface SpatialRuntimeProps {
      node: { id: string; title: string; subtitle?: string; accent?: string; config?: Record<string, any> };
      blueprint: ComponentBlueprint;
      records: NodeRecord[];           // 来自 PostgreSQL node_records 的真实结构化数据
      document?: DocumentSummary;      // 文档类组件的轻量元信息与目录
      connector?: Record<string, any>; // 来自 PostgreSQL connector_snapshots 的外部同步数据
      childrenNodes?: SpatialFlowNode[];
      stats: { total: number; byStatus: Record<string, number>; byGroup: Record<string, number> };
      mode: "surface" | "interior";
      isPreview?: boolean;             // 全局配置台实景预览标记
      onEnter?: () => void;            // 画布态双击/点击进入内部空间
      onSelectRecord?: (record: NodeRecord) => void;
      onSyncConnector?: () => void;
    }
    ```

### 1.2 美学护栏（SwanUI 套件 + 安全沙箱）

1. **沙箱注入范围（Allowlist）**：
   - `React`（含 `useState`, `useMemo`, `useEffect`）
   - `Icons`（精选 Lucide 线性图标集合，无外部网络请求）
   - `SwanUI`（*Swan Song* 轻盈基座组件：`Card` / `Sheet` / `Badge` / `StatusDot` / `Metric` / `ProgressBar` / `ProgressRing` / `SectionHeader` / `Pill` / `Tag` / `Divider` / `Empty`）
   - 完整 Tailwind CSS 工具类与项目内 CSS 变量（支持自定义 SVG 图表、环形图、进度光带、时间轴、网格矩阵、悬浮卡片等任意创意排版）。
2. **安全静态拦截**：
   - 编译前静态扫描并拒绝 `window`、`document`、`globalThis`、`fetch`、`XMLHttpRequest`、`WebSocket`、`localStorage`、`eval`、`Function(`、`import(` 等危险标识符。
3. **编译缓存与自动降级**：
   - 前端用 `sucrase` 将 JSX 毫秒级转译为可执行函数，按 `${blueprint.id}@${blueprint.version}:${mode}` 缓存。
   - 外层由 `<SpatialErrorBoundary>` 包裹：若生成代码语法或运行时异常，自动降级为内置优雅结构化渲染器，确保永不白屏。

---

## 2. 数据契约（`data_schema` + `filling_instructions`）

为了让**项目统筹者模式**下的 Moot 在调用工具时**准确知道该填哪些字段、什么类型、什么枚举值**，蓝图必须在装配期把数据契约定义清楚：

```json
{
  "dataModelKind": "collection",
  "dataSchema": {
    "recordKind": "card",
    "groupLabel": "检查阶段",
    "allowedGroups": ["发版前检查", "灰度观测", "回滚预案"],
    "allowedStatuses": ["pending", "passed", "blocked"],
    "fields": [
      {
        "key": "severity",
        "label": "风险级别",
        "type": "enum",
        "enumValues": ["P0", "P1", "P2"],
        "required": true,
        "description": "该检查项未通过时对上线的阻断级别",
        "example": "P0"
      },
      {
        "key": "verificationCmd",
        "label": "验证命令或链接",
        "type": "string",
        "required": false,
        "description": "研发自检命令或监控面板链接",
        "example": "npm run migrate:dry-run"
      }
    ]
  },
  "fillingInstructions": "从 PRD 验收章节、架构风险点与高优先级任务中抽取上线前必须核验的条目；每条必须标注 severity(P0/P1/P2)、清晰负责人与可执行检查动作，按发版前检查/灰度观测/回滚预案分组写入。"
}
```

- **写前契约校验**：当统筹者 Moot 调用 `upsert_node_record` / `batch_upsert_node_records` 时，服务端读取目标节点蓝图的 `data_schema`，校验分组、状态及 `required: true` 的 `payload` 字段，并把缺失/非法字段以清晰结构返回给 Moot 自动补齐，确保入库数据与组件期望 100% 契合。

---

## 3. 全局配置台双态实景预览协议

- 每个蓝图（含内置标准蓝图与自定义蓝图）都维护一份逼真的 `preview_mock`（含 `records` / `connector` / `document` / `stats`）。
- 全局配置台中央舞台取消所有抽象说明书卡片，直接以 **`画布悬浮态` ↔ `双击进入态`** 双态切换渲染真实组件效果：
  - 内置蓝图复用对应精雕旗舰组件（注入 `preview_mock`）；
  - 自定义蓝图直接运行 `SandboxedSpatialRenderer`（注入 `surface_code`/`interior_code` + `preview_mock`）。
- 底部对话重塑时，SSE 推送分阶段动画状态：`designing_schema` → `crafting_ui` → `seeding_preview` → `materialized`，流光环绕中央实景舞台，完成后实景当场无刷新变形。
