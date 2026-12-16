# 00 · Phase 1 垂直场景主线蓝图（可视化画布 × 产研协同日用闭环）

> **当前阶段策略**：坚持「**数据保存到数据库，系统代码仅仅是架子**」的底层分离原则不变，收刀聚焦单一垂直场景（**AI 原生产研协同**）：数据底座依然独立严谨沉淀在 PostgreSQL（及 Blob 卷），Phase 1 先把这一个产研垂直场景的可视化画布“架子”（每个核心组件、拓扑位置、进入态与确定性交互）打磨到完美、做到**每天都能稳定使用**；所有「通用平台 / 任意组件自由生成 / 全行业元引擎」能力已归档至最底层冻结区 [99-future-general-platform/README.md](./99-future-general-platform/README.md)，待这个架子经真实日用验证扎实后，Phase 2 再把架子本身进一步泛化为通用平台底座。

---

## 1. 不可动摇的产品底线与架构不变原则

Moot 当前与未来任何迭代都必须守住以下三条核心底线与一条阶段硬约束：

1. **必须保留可视化空间画布表达（核心形态）**
   - 延续 *Swan Song* 克制悬浮美学：微点阵亮白画布、无重力多层弥散阴影卡片、贝塞尔光路与动态数据流粒子、后台演进流光环。
   - **进入即见系统全景，双击推近组件内部空间**：由 `useStageViewport` 默认锁定最佳居中构图；Mac 触控板捏合缩放与拖拽严格限定在中央组件画布层，顶部导航胶囊与底部 `SpatialMootDock` 严格 1:1 固定不缩放不位移；同步浏览器 History API，原生支持鼠标侧键、触控板双指左右滑与左上角 `← / →` 往返。
2. **坚决不做传统管理系统（交互红线）**
   - 拒绝左侧菜单树、顶部多条件筛选条、多 Tab 灰框表单后台、刚性看板泳道，以及遮挡画面的侧边 AI 聊天抽屉与对话气泡。
   - 人类与 AI 的指令入口统一收敛为底部正中常驻极简输入框（`SpatialMootDock`）：自动绑定当前所在画布/选中节点的 `focusContext`，支持拖入 600MB+ 大文件与 `.zip` 图文压缩包，发出即清空、不展示对话泡泡，由目标组件亮起流光环在后台非阻塞并发演进。
3. **「数据保存到数据库，系统代码仅仅是架子」底层分离不变（架构底线）**
   - 所有业务数据、超长文档切片、领域架构、任务边界、信箱通知、连接器快照、背景任务态与执行上下文始终独立严谨地沉淀在 PostgreSQL 17（及 `/data/moot/data/blobs` 对象卷）中（详见 [01-database-schema.md](./01-database-schema.md)）；系统代码本身只作为承载可视化画布、空间排布与确定性交互的“架子”，严禁退回把数据或隐性状态硬编码写死在前端/业务代码里的传统系统。
   - **Phase 1 收刀的本质不是放弃数据与架子的分离**：独立严谨的数据库底座保持不变，我们只是早期先不追求“让用户随意生成任意架子”，而是先把**单一产研垂直场景的这副架子**（固定 4+1 个组件、画布位置、双击进入态与确定性交互）打磨到完美、做到每天可用；等这副架子在真实日常使用中被验证扎实后，Phase 2 再把架子本身泛化为通用平台底座。
4. **Phase 1 硬约束：把单一垂直场景做到「每天都能用」**
   - 在 AI 原生产研协同真正成为团队每日开工、查契约、避冲突、跟进 PR 的主力工作台之前，**停止扩展元平台与自由组件生成能力**；全部研发投入集中在固定 4+1 个产研核心节点的确定性交互、数据可靠性与日常顺滑度上。

---

## 2. Phase 1 产研协同垂直场景：固定画布拓扑与节点契约

Phase 1 根画布（L0，`SpatialRootCanvas`）不再鼓励运行时凭空生成未知类型的自由分子组件，而是围绕 `buildDefaultTopology()` 与 `BUILTIN_BLUEPRINTS` 固化 **4 个核心内置单例节点 + 1 个可选代码交付节点（Bitbucket）**，以及 3 层确定性空间下钻路径（`L0 根画布 → L1 功能空间 → L2 深度焦点空间`）。

### 2.1 L0 根画布固定拓扑与数据流向

```text
                       ┌──────────────────────┐  领域边界派单 (flow)   ┌──────────────────────┐
  需求拆解与建模 (flow) │  node-architecture   │ ────────────────────▶ │      node-tasks      │
 ┌────────────────────▶│   系统领域架构        │                       │    悬浮任务空间       │
 │                     │  (388, 20) 340×256   │ ◀ ─ ─ ─ ─ ─ ─ ─ ─ ─ ─ │  (832, 82) 312×388   │
┌┴────────────────────┐│                      │  交付进度实时回流      └──────────┬───────────┘
│      node-prd       │└──────────┬───────────┘  (feedback, 顶部弧线)             │
│     PRD 需求源       │           │ 契约同步 (sync)                               │ 分支与 PR 交付 (flow)
│  (0, 146) 284×248   │           ▼                                               ▼ (可选挂载)
└┬────────────────────┘┌──────────────────────┐                        ┌──────────────────────┐
 │  接口约束提取        │     node-mailbox     │  防冲突协同通知        │   node-bitbucket-*   │
 └ ─ ─ ─ ─ ─ ─ ─ ─ ─ ─▶│    契约与协作信箱     │ ─ ─ ─ ─ ─ ─ ─ ─ ─ ─ ▶ │  Bitbucket 代码仓库  │
     (event, 虚线)      │ (388, 318) 340×214   │  (event, 虚线)         │ (右列顺排) 300×248    │
                       └──────────────────────┘                        └──────────────────────┘
                                                                          ▲ 代码合并回流 (feedback)
                                                                          └─ ─ 回连 node-architecture
```

| 节点 ID / 蓝图类型 | 默认坐标 `(x, y)` 与尺寸 | 单例/多例 | 底层 PostgreSQL 表 | 一句话业务职责 |
| :--- | :--- | :--- | :--- | :--- |
| `node-prd` (`prd`) | `(0, 146)` · `284×248` | `singleton` | `documents`、`document_sections`、`document_assets`、`project_uploads` | 承载外部导入的超长 Markdown 与图文 `.zip` 需求真值，分层切片与全文检索 |
| `node-architecture` (`architecture`) | `(388, 20)` · `340×256` | `singleton` | `project_architecture` | 维护系统顶层业务领域（`domains`）、内部子模块（`components`）与跨领域契约连线（`edges`） |
| `node-mailbox` (`mailbox`) | `(388, 318)` · `340×214` | `singleton` | `mailbox_messages`、`project_architecture.contracts_md`、`moot_audit_logs` | 聚合跨领域共享接口契约、代码路径冲突雷达、定向协同信件与一键撤销上次修改 |
| `node-tasks` (`tasks`) | `(832, 82)` · `312×388` | `singleton` | `tasks`（含 `GIN(owned_paths)` 与 `GIN(shared_touchpoints)`） | 维护按波次与代码边界隔离的并行悬浮任务卡，支持自包含 `.md` 开工包导出 |
| `node-bitbucket-*` (`bitbucket`) | 任务节点右侧自动防重叠排布 · `300×248` | `multi`（可选挂载） | `canvas_nodes`、`connector_snapshots` | 直连 Bitbucket Cloud / Server 真仓，同步分支、开放 PR、最近提交并按 `T-xxx` 关联任务卡 |

---

### 2.2 每个组件的双态交互与确定性读写清单

下表严格对齐现有前端空间组件（`workspace/frontend/components/spatial/`）与后端接口/工具，区分**画布悬浮态（Surface）**、**双击进入态（Interior）**以及 **Phase 1 需持续打磨的确定性交互**：

#### ① PRD 需求源（`node-prd` → `SpatialPrdSpace`）

- **画布悬浮态（L0）**：展示主文档标题、前 3 个一级/二级章节预览、章节数/总字数/配图数统计，以及「进入」按钮；支持全画布直接拖入 `.md` / 图片 / 600MB+ `.zip` 压缩包触发摄入。
- **双击进入态（L1 · 画廊级无框阅读空间）**：
  - 居中柔白悬浮阅读纸面 + 右侧极细目录导航（点击定位锚点 `#prd-<anchor>`，展示每章反向关联的领域芯片与任务卡芯片并可直接跳转）。
  - 确定性能力：右上角直接导入 `.zip`/`.md`/图片（`POST /v1/projects/:slug/upload` 流式解压、自动重写图片为 `/v1/projects/:slug/blobs/...` 或 `/prd/assets/...` 并按标题树切片落库）、PostgreSQL `GIN(tsv)` 防抖全文搜索（`GET /v1/projects/:slug/documents/node-prd/search`）、章节分页懒加载（`GET .../sections?offset=&limit=`）、配图点击放大灯箱。
  - Moot 协同动作：底部输入框自动聚焦 `node-prd`，调用 `get_document_outline` / `read_document_section` / `upsert_document_section` 局部修订章节并联动刷新下游架构与任务。
- **Phase 1 日用打磨重点**：
  - 稳定大文档分页滚动衔接与章节锚点高亮，确保从任务卡 `prd_refs` 跳入时精准落到目标章节（即使目标章尚未预加载至当前分页）；
  - 导入新版 PRD 后提供清晰可见的章节变更差异提示，并将受影响的领域与任务自动推入协作信箱。

#### ② 系统领域架构（`node-architecture` → `SpatialArchitectureCanvas`）

- **画布悬浮态（L0）**：展示架构版本号 `vN`、领域数、子模块总数、跨领域契约流计数；内部列出前 4 个业务领域快捷芯片（含子模块数与任务数），**单击芯片可直接跳过 L1 直达该领域的 L2 内部空间**。
- **双击进入态（L1 全景领域拓扑 → L2 单个领域内部子模块拓扑）**：
  - **L1（`architecture` 视图）**：展示按 `experience` / `orchestration` / `domain` / `foundation` 分层的领域卡片（负责人、代码根目录 `code_roots`、关联任务数与冲突预警徽章）以及 `api` / `event` / `data` / `shared` 贝塞尔契约连线。空态提供一键触发 Moot 生成领域空间按钮。
  - **L2（双击任意领域进入 `domain` 视图）**：展示该领域内部的工程子模块（`ui` / `gateway` / `service` / `worker` / `queue` / `store` / `contract`）、源码文件 `code_paths`、内部连线 `internal_edges` 以及每个子模块绑定的支撑任务 `supporting_task_ids`（点击任务徽章直接跳入 L2 任务焦点卡）。
  - Moot 协同动作：选中任意领域或子模块后，底部输入框自动绑定该实体，调用 `save_architecture` / `upsert_domain` / `save_domain_detail` / `upsert_edge` / `remove_domain` 原子更新 `project_architecture`。
- **Phase 1 日用打磨重点**：
  - 支持直接拖拽微调领域与子模块位置并持久化坐标，减少纯靠对话调布局的来回成本；
  - 领域卡片直接展示本域任务完成度与活跃 PR 数，让架构图成为真正的实时进度透视镜而非静态图。

#### ③ 契约与协作信箱（`node-mailbox` → `SpatialMailboxSpace`）

- **画布悬浮态（L0）**：展示契约份数、信件总数、蓝色未读徽章；若 `detectScopeConflicts` 命中路径重叠，卡片内直接浮出红色预警条（`N 处代码路径重叠预警`）；下方预览前 2 份契约标题与最新一封通知。
- **双击进入态（L1 · 左右双悬浮面板）**：
  - **左面板（Moot 协作信箱）**：按收件人（成员名或 `broadcast`）展示 5 类定向通知（`task_ready` / `contract_or_prd_delta` / `scope_conflict` / `handoff_note` / `system_welcome`）；支持确定性点击**标记已读**（`POST /v1/projects/:slug/mailbox/:letterId/read`）、点击关联 `T-xxx` 芯片直达任务焦点、顶部一键**撤销上次 Moot 修改**（`POST /v1/projects/:slug/undo`）。
  - **右面板（共享接口与数据契约）**：渲染 `project_architecture.contracts_md`，沉淀跨领域 DTO、API 路由与领域事件契约。
  - Moot 协同动作：调用 `save_contracts` 更新契约正文，并在变更后自动调用 `send_mailbox_letter` 向受影响成员发出带 `ADDED / MODIFIED / REMOVED` 差异的定向通知。
- **Phase 1 日用打磨重点**：
  - 将冲突雷达明细（涉及哪两张任务卡、具体重叠文件路径、建议拆解方式）在信箱空间顶部做成独立可操作确认区；
  - 补齐未读筛选（全部 / 仅看未读 / 仅看与我相关）与契约锚点直达（从 `SpatialTaskFocus` 点击 `contract_refs` 精准滚动到对应契约章节）。

#### ④ 悬浮任务空间与单卡焦点（`node-tasks` → `SpatialTaskUniverse` → `SpatialTaskFocus`）

- **画布悬浮态（L0）**：展示 `done / total` 进度条、顶部高优先预览任务（单击直接跳入该任务的 `SpatialTaskFocus`），底部汇总进行中 / 可认领 / 阻塞计数。
- **双击进入态（L1 `tasks` 悬浮任务空间）**：
  - 无灰框泳道的开放空间簇排布，支持 4 种确定性视角即时切换：**按状态分布**（`ready` / `in_progress` / `review_or_blocked` / `backlog` / `done`）、**按架构域**、**按负责人**、**按依赖波次（Wave）**；右上角支持**「仅看我的」**聚光灯过滤（`spotlightMe`）。
  - 悬停或选中任意任务卡时，动态点亮其上下游 `depends_on` 贝塞尔依赖流向线与流动光点；重叠路径任务直接带红色「边界重叠」标记；卡片悬浮动作提供一键下载自包含 `.md` 开工包（`GET /v1/projects/:slug/tasks/:taskId/download`）。
- **再次双击进入态（L2 `task` 单任务焦点卡 `SpatialTaskFocus`）**：
  - 三栏悬浮构图：左侧为上游前置任务卡、正中为当前任务详述与代码边界、右侧为下游被解锁任务卡（单击任意上下游邻卡直接横移切换）。
  - 正中卡片清晰分区展示状态/编号/负责人/Wave、所属架构域与 `prd_refs` / `contract_refs` 跳转芯片、路径冲突警告、完整 Markdown 验收标准、以及**三段式代码边界表**（绿色 `owned_paths` 独占修改、琥珀色 `shared_touchpoints` 共享热点、红色 `out_of_scope` 禁止触碰），顶部主按钮一键导出 `.md` 开工包交给本机 Coding Agent 执行。
- **Phase 1 日用打磨重点**：
  - 在 `SpatialTaskFocus` 与 `SpatialTaskUniverse` 中补齐**确定性快捷状态流转与认领按钮**（直接变更 `backlog / ready / in_progress / review_or_blocked / done` 与改派负责人，触发下游解锁与冲突重算），日常改状态不再必须走 LLM 对话；
  - 支持任务验收清单（Checklist）直接勾选回写，以及完成后自动检查下游 `blocks` 任务并投递 `task_ready` 信件。

#### ⑤ Bitbucket 代码仓库（`node-bitbucket-*` → `SpatialBitbucketSpace`）

- **画布悬浮态（L0）**：展示仓库标识（`projectKey/repoSlug`）、绿/灰/红连通状态灯、前 2 条开放 PR 预览、总 PR 与分支计数。
- **双击进入态（L1 · 代码交付空间）**：
  - 顶部仓库悬浮纸面：展示 Cloud / Server 连接模式、主分支、最近同步时间；内置确定性表单可直接配置 `baseUrl` / `projectKey` / `repoSlug` / `defaultBranch` / `tokenEnv`（`PATCH /v1/projects/:slug/connectors/:nodeId/config`）并点击手动立即同步（`POST /v1/projects/:slug/connectors/:nodeId/sync`）。
  - 下方呈现开放 Pull Requests、活跃分支与最近提交列表，自动解析标题/分支/提交信息中的 `T-xxx` 编号并生成可点击的任务状态芯片，直连回 `SpatialTaskFocus`。
- **Phase 1 日用打磨重点**：
  - 确保私有化 Bitbucket Server/DC 与 Cloud 的真实凭证读取、错误提示清晰可排错；
  - 将 PR 状态（Open / Merged / Declined）与对应 `T-xxx` 任务卡双向展示，合并后在画布与信箱中清晰提示可推进下游任务。

---

## 3. Phase 1 必做 vs Phase 2 冻结边界

为防止精力发散到“什么都能配但没有一个场景每天好用”的陷阱，仓库内各模块在 Phase 1 期间按以下边界严格分流。**Phase 2 冻结项的现有表结构与代码予以保留作为架构资产，但不作为 Phase 1 默认交互路径，也不投入新开发。**

| 能力维度 | Phase 1 活跃主线（全力打磨到每天可用） | Phase 2 冻结区（保留资产，暂停投入） |
| :--- | :--- | :--- |
| **核心交互入口** | 项目空间 4+1 固定节点（`prd` / `architecture` / `mailbox` / `tasks` / `bitbucket`）+ 底部静默指令条 `SpatialMootDock` | 超级管理员「全局配置模式」（`GlobalConfigStudio`）三栏装配台（视觉空间 / 连接器目录 / 组件蓝图管理） |
| **组件渲染方式** | 内置精雕旗舰空间组件（`SpatialPrdSpace`、`SpatialArchitectureCanvas`、`SpatialMailboxSpace`、`SpatialTaskUniverse`、`SpatialTaskFocus`、`SpatialBitbucketSpace`） | 受控 JSX 动态编译与沙箱渲染引擎（`SandboxedSpatialRenderer`、`surface_code`、`interior_code`、`displayBlueprintId` 动态覆写内置节点外观） |
| **数据模型与表** | `users`、`sessions`、`projects`、`canvas_nodes`、`canvas_edges`、`documents`、`document_sections`、`document_assets`、`project_uploads`、`project_architecture`、`tasks`、`mailbox_messages`、`connector_snapshots`、`moot_jobs`、`moot_memory`、`moot_audit_logs`、`chat_turns`、`dag_snapshots`、`moot_conversation_traces` | `node_records`（通用分子业务记录表）、`component_blueprints` 的自定义蓝图自由增改、`visual_space_configs` 的运行时主题改写、`connectors` 中 `status='planned'` 的非核心生态占位 |
| **Moot 工具链** | 文档摄入与切片（`list_project_uploads`、`read_upload_file`、`get_document_outline`、`read_document_section`、`search_document_sections`、`upsert_document_section`）、架构与契约（`save_architecture`、`upsert_domain`、`save_domain_detail`、`upsert_edge`、`remove_domain`、`save_contracts`）、任务与冲突（`create_task_memo`、`update_task_memo`、`transition_task_status`、`delete_task_memo`、`detect_scope_conflicts`）、信箱与回滚（`send_mailbox_letter`、`undo_last_mutation`）、Bitbucket 同步（`sync_connector_node`） | 装配师工具（`update_visual_space_config`、`upsert_connector_config`、`upsert_component_blueprint`、`delete_component_blueprint`）、通用分子与自由子 DAG 编排工具（`upsert_node_record`、`batch_upsert_node_records`、`delete_node_record`、`mutate_molecule_node_data`、`apply_blueprint_to_current_canvas`、`upsert_dag_child_node`、`upsert_dag_child_edge`、`remove_dag_child_node`） |
| **视觉美学演进** | 锁定 `swan_song_default` 一套基准视觉令牌，深挖排版间距、动效节奏、大文档阅读体验与画布信息密度 | 运行时通过对话自由改写全站配色、微点阵密度与多套视觉主题母版 |
| **外部连接器** | 仅聚焦打透 **Bitbucket** 真仓同步（含自建 Server/DC 与 Cloud）；其他外部工具仅在真实日常刚需出现时按单点评估接入 | 批量建设 `github`、`gitlab`、`feishu_project`、`jira`、`feishu_doc`、`figma`、`k8s_sentry` 等通用连接器生态矩阵 |

---

## 4. Phase 1 → Phase 2 回归门槛（解冻条件）

只有当以下 **4 项可验证门槛全部达成**，团队才启动 Phase 2（解冻 [99-future-general-platform/README.md](./99-future-general-platform/README.md) 并将垂直场景沉淀为通用「领域能力包 + 薄生成式空间视图」底座）：

1. **真实项目连续日常使用验证**
   - 至少 1 个真实在研项目（非 `spark-order-hub` 演示种子）连续 **≥ 2 周** 把 Moot 作为每日产研协同主工作台，成员每天打开 Moot 查看任务、契约、冲突与 PR 进展，而非退回群聊传文档或传统表格看板。
2. **核心产研端到端链路无人工胶水**
   - 完整跑通至少 **1 个完整迭代周期**：导入真实 PRD / 图文 `.zip` 分层切片 → 沉淀领域架构与共享契约 → 拆解多波次任务并由路径冲突雷达拦截重叠 → 导出自包含 `.md` 开工包交给本机 Agent 并行实现 → 通过 Bitbucket 节点回流 PR/分支状态并经信箱完成跨人对齐，且 `moot_conversation_traces` 中高频核心写操作成功率稳定、误改可经 `undo_last_mutation` 干净撤回。
3. **高频日常操作具备确定性快路径**
   - 日常最高频的轻量操作（改任务状态/负责人、标信箱已读、单章检索定位、下载开工包、刷新 Bitbucket 同步、撤销上次修改）均可在 UI 上**亚百毫秒级确定性完成**，不依赖每次都等 LLM 走完整轮次；Moot 专注做大文件摄入、跨面板级联更新与架构/任务统筹。
4. **出现真实且重复的跨场景/新组件拉动需求**
   - 在日用过程中真实反复出现 **≥ 2 类**固定 4+1 节点无法自然承载的高频协作对象（例如上线门禁核验台、线上缺陷会诊台或客户交付台账），且能基于 Phase 1 踩出的真实业务规则清晰写出其 Schema、状态机与确定性 Action——此时再把 Phase 1 产研内核抽象为 Moot 第一个标杆**领域能力包**，重启 Phase 2 通用底座演进。

---

## 5. 关联文档导航

- 核心设计哲学与两阶段演进定位：[design/design.md](./design/design.md)
- Phase 1 活跃工程规格：
  - [01-database-schema.md](./01-database-schema.md) — PostgreSQL 17 表结构与分层存储规范（顶部含 Phase 1/2 表边界标注）
  - [03-moot-orchestrator-and-ingestion.md](./03-moot-orchestrator-and-ingestion.md) — 统筹者工具链与大文件/压缩包流式摄入规范（顶部含 Phase 1/2 工具边界标注）
- Phase 2 远期通用底座（当前冻结参考）：
  - [99-future-general-platform/README.md](./99-future-general-platform/README.md) — 终局立意：厚领域能力包生态 × 薄生成式空间视图
  - [99-future-general-platform/02-component-engine-and-contracts.md](./99-future-general-platform/02-component-engine-and-contracts.md) — 受控空间组件引擎与通用数据填充契约（冻结）
