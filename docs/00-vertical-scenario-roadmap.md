# 00 · Phase 1 垂直场景主线蓝图（静态精雕组件 × 动态多层级 DAG）

> **当前阶段策略**：坚持「**数据保存到数据库，系统代码仅仅是架子**」的底层分离原则不变，收刀聚焦单一垂直场景（**AI 原生产研协同**），并以「**静态精雕原始组件 × 动态多层级 DAG**」作为 Phase 1 核心架构准则：
> - **原始组件类型纯代码静态精雕**：文档节点、系统架构设计/领域节点、任务与人员分工节点、协作信箱与契约节点、Bitbucket 代码交付节点全部采用纯手写代码精雕细琢，彻底告别运行时自由生成简陋 JSX；
> - **画布与子空间 DAG 拓扑永远动态**：节点数量、空间坐标、父子层级与有向逻辑连线 100% 由 PostgreSQL 17 持久化并由 Moot 实时编排驱动——用户随时可向任意层级画布拖入未知数量的本地文档/设计稿，系统绝不写死节点数量。
> - **Phase 2 通用平台继续冻结**：所有「自由组件 JSX 沙箱生成 / 超级管理员三栏装配台 / 全行业通用元引擎」资产仍归档在 [99-future-general-platform/README.md](./99-future-general-platform/README.md)，待单一产研场景达成回归门槛后再解冻演进。

---

## 1. 四大不可动摇的产品底线与架构根基

Moot 当前与未来任何迭代都必须严格守住以下四条底线：

1. **可视化空间画布是不可退让的形态底线**
   - 延续 *Swan Song* 克制悬浮美学：亮白微点阵画布、哑光白纸与多层轻弥散阴影卡片、清晰贝塞尔光路与微光流动粒子、后台演进流光环。
   - **进入即见系统全景，双击平滑推近内部空间**：`useStageViewport` 默认锁定最佳居中构图；Mac 触控板捏合缩放与画布拖拽严格限定在中央组件舞台层，顶部导航胶囊与底部 `SpatialMootDock` 严格 1:1 固定不缩放不位移；同步浏览器 History API，原生支持鼠标侧键、触控板双指左右滑与左上角 `← / →` 往返。
   - **坚决不做传统管理系统**：拒绝左侧菜单树、多 Tab 灰框表单后台、刚性泳道与遮挡画布的侧边 AI 聊天抽屉和对话气泡。
2. **「数据保存到数据库，系统代码仅仅是架子」底层分离不变**
   - 所有文档切片、多层级 DAG 节点与连线、领域架构、任务边界、信箱通知、连接器快照、上传文件清单、背景任务态与执行 Trace 100% 持久化于 PostgreSQL 17（及 `/data/moot/data/blobs` 二进制对象卷，详见 [01-database-schema.md](./01-database-schema.md)）；系统代码只承载精雕组件渲染与确定性交互，严禁退回把数据或隐性状态硬编码写死在前端代码里的传统系统。
3. **「静态精雕原始组件 × 动态多层级 DAG」架构定型**
   - **组件形态静态化（纯代码精雕）**：Phase 1 产研核心原始组件类型（`prd`、`document`、`architecture`、`tasks`、`mailbox`、`bitbucket`）均由纯手写 React 组件精细打磨其画布悬浮态（Surface）与双击进入态（Interior），不再由运行时拼接低质感 JSX 覆写核心组件外观。
   - **空间拓扑动态化（数据与 Moot 驱动）**：无论 L0 根画布、L1 架构全景还是 L2 单领域子画布，其中的节点集合（`canvas_nodes`）与逻辑连线（`canvas_edges`）始终动态数据驱动，支持任意数量的动态文档节点自由生长、避让排布与智能连线。
4. **先做透单一产研垂直场景（每天都能用）**
   - 在 AI 原生产研协同真正成为团队每日开工、读文档、查架构、看分工、避冲突、跟 PR 的主力工作台之前，停止扩展 Phase 2 通用元平台；全部精力投入产研 5 步逐页精雕与核心拖入编排闭环。

---

## 2. L0 顶层产研全景默认脉络与动态生长机制

进入任意项目，L0 根画布（`SpatialRootCanvas`）不再只有单薄的 3~4 个空壳卡片，而是默认呈现完整、有秩序、有真实业务脉搏的**产研协作全流程全景 DAG**（5 个核心内置节点 + 8 条默认数据/契约/回流光路 + 任意数量动态拖入生长出来的文档节点）：

### 2.1 L0 默认全景拓扑与数据流向

```text
                                 ┌──────────────────────────┐                   ┌──────────────────────────┐
                                 │    node-architecture     │    领域分工派单    │        node-tasks        │
            需求拆解与建模 (flow)  │       系统架构设计        │ ─────────────────▶│      任务与人员分工        │
           ┌───────────────────▶ │   (392, 12)  344×268     │ ◀ ─ ─ ─ ─ ─ ─ ─ ─ │   (836, 68)  332×420     │
┌──────────┴─────────────┐       │ 领域/子模块芯片 · 直达 L2 │   进度回流 (弧线)   │ 按人分工透视 · 边界冲突提醒  │
│        node-prd        │       └────────────┬─────────────┘                   └────────────┬─────────────┘
│      PRD 需求文档       │                    │ 共享契约同步 (sync)                           │ 分支与 PR 交付 (flow)
│   (0, 128)  292×276    │                    ▼                                              ▼
└──────────┬─────────────┘       ┌──────────────────────────┐                   ┌──────────────────────────┐
           │ 约束与决策对齐 (虚线) │       node-mailbox       │  冲突拦截与通知    │      node-bitbucket      │
           └ ─ ─ ─ ─ ─ ─ ─ ─ ─ ▶ │      协作信箱与契约        │ ─ ─ ─ ─ ─ ─ ─ ─ ▶ │      Bitbucket 交付      │
                                 │  (392, 320)  344×232     │    (event, 虚线)   │  (1268, 136)  304×280    │
                                 └──────────────────────────┘                   └────────────┬─────────────┘
                                                                                             │ 代码合并回流 (顶部弧线)
                                                      ▲ ◀ ─ ─ ─ ─ ─ ─ ─ ─ ─ ─ ─ ─ ─ ─ ─ ─ ─ ─┘ (feedback 回连架构)
                                                      │
         ┌────────────────────────────────────────────┴────────────────────────────────────────────┐
         │  [动态生长] 任意位置拖入本地文件 (.md/.txt/.pdf/.zip/.json/.yaml...)                       │
         │  ──▶ 瞬间在落点生成精雕「文档节点 (type=document)」并亮起流光环                             │
         │  ──▶ Moot 立即理解内容、归属人与领域，自动更新摘要并建立与全局 DAG 的有向逻辑连线            │
         └─────────────────────────────────────────────────────────────────────────────────────────┘
```

| 节点 ID / 蓝图类型 | 默认坐标 `(x, y)` 与尺寸 | 单例/多例 | 底层 PostgreSQL 表 | L0 画布悬浮态呈现的真实业务脉搏 |
| :--- | :--- | :--- | :--- | :--- |
| `node-prd` (`prd`) | `(0, 128)` · `292×276` | `singleton` | `documents`、`document_sections`、`document_assets`、`project_uploads` | 主 PRD 标题与版本号 `vN`、前 3 章节预览、总节数/总字数/配图数 |
| `node-architecture` (`architecture`) | `(392, 12)` · `344×268` | `singleton` | `project_architecture`、`canvas_nodes`（子文档节点） | 架构版本 `vN`、领域数/子模块数/跨领域契约流数、前 4 个领域快捷芯片（单击直达 L2） |
| `node-mailbox` (`mailbox`) | `(392, 320)` · `344×232` | `singleton` | `mailbox_messages`、`project_architecture.contracts_md`、`moot_audit_logs` | 蓝色未读计数、红色路径冲突预警条、前 2 份共享契约标题与最新一封协作信件 |
| `node-tasks` (`tasks`) | `(836, 68)` · `332×420` | `singleton` | `tasks`（含 `GIN(owned_paths)` 与 `GIN(shared_touchpoints)`） | `done/total` 进度条、**按人分工负荷条**（每位成员在手/总数）、冲突预警、高优先任务快捷进入 |
| `node-bitbucket` (`bitbucket`) | `(1268, 136)` · `304×280` | `multi`（默认预置 1 个主仓节点，支持挂载多仓） | `canvas_nodes`、`connector_snapshots` | 仓库标识、绿/灰/红连通灯、前 2 条开放 PR（带关联 `T-xxx` 芯片）、PR 与分支计数 |
| `doc-*` (`document`) | 拖入落点坐标（自动防重叠避让）· `288×218` | **`multi`（无限动态生长）** | `canvas_nodes`（`status` / `upload_id` / `document_id`）、`documents`、`document_sections`、`project_uploads` | 文档分类徽章、标题、作者/上传人、归属架构域芯片、2 行摘要、章节/字数统计、分析中流光环与双击直达阅读 |

---

## 3. 核心灵魂交互闭环：全局拖文件自动生节点 → Moot 理解并更新全局 DAG

这是贯穿 L0 根画布、L1 系统架构空间与 L2 单领域子画布的统一核心引擎：团队成员无需填写任何繁琐表单，只需把本机文档直接拖进画布，系统即可完成「**瞬间落库可视化 → 后台语义理解 → 全局 DAG 自动编排**」。

### 3.1 端到端交互与后台编排链路

1. **空间拖拽感知与精准落点**：
   - 在任意画布舞台层拖入单个或多个本地文件（支持 `.md` / `.markdown` / `.txt` / `.pdf` / `.zip` / `.json` / `.yaml` / `.yml` / `.csv` / `.sql` / 图片等，单文件最高 `600MB`）。
   - 悬停时画布浮现克制的 *Swan Song* 柔光落点指示与轻提示（「松手生成文档节点，Moot 将自动理解并关联全局 DAG」）；前端将指针坐标按当前 `pan` / `zoom` 换算为精确画布世界坐标 `(dropX, dropY)`。
   - 若拖入到底部 `SpatialMootDock` 输入框内，则保持作为指令附件上下文使用；若在 `node-prd` 阅读态内拖入，则直接更新主 PRD 切片。
2. **毫秒级入库与瞬间生节点（`POST /v1/projects/:slug/canvas/drop-file`）**：
   - **流式落盘与自动识别**：后端以 `multer` 磁盘流式接收并写入 `/data/moot/data/blobs/<slug>/<uploadId>/`，写入 `project_uploads` 记录；自动识别文件类型：
     - `.md` / `.markdown` / `.txt`：提取一级标题与摘要，按标题树切片写入 `documents` + `document_sections`；
     - `.zip`：`yauzl` 防 Zip-Slip 流式解压，自动合并主 Markdown、重写图片链接为 `/v1/projects/:slug/blobs/...` 并写入 `document_assets`（无 `.md` 的压缩包自动生成文件清单 Markdown 索引）；
     - `.json` / `.yaml` / `.yml` / `.sql` / `.csv` 等结构化规格文件：生成带原始下载链接与高亮代码块的切片文档，标记为 `api_spec`；
     - `.pdf` / 图片 / 其他二进制：尽力提取纯文本与文件元信息，附带原始 Blob 预览/下载通道，确保绝不报错崩溃且双击立即可读。
   - **原子创建动态节点**：在 `canvas_nodes` 中原子写入新 `document` 节点（`parent_node_id` 对应当前所在画布，坐标优先取 `(dropX, dropY)` 并做防重叠螺旋避让，设置 `status = 'analyzing'`、关联 `upload_id` 与 `document_id`），**接口立即返回 `201`**，前端毫秒级在落点绘出精雕文档卡片并亮起旋转彩色流光环（`.spatial-node-working`）。
3. **立即异步触发后台 Moot 全局 DAG 编排**：
   - 后端立即派发非阻塞 Moot Job，向 Moot 注入：新文件的目录大纲与正文前瞻（长文可通过 `read_document_section` / `read_upload_file` 按需深读），以及当前项目的**全局多层 DAG 拓扑**、所有架构领域、已有文档节点与任务列表。
   - Moot 深度理解文档内容（它是什么、谁写的、属于哪个业务领域、与现有 PRD / 架构 / 他人文档 / 任务的关系），调用 `integrate_document_node_into_dag`（及多层级 DAG 工具）原子完成：
     - 精炼节点标题、副标题、分类（`prd` / `architecture` / `design` / `api_spec` / `dev_note` / `meeting` / `reference`）、作者、归属领域、摘要与标签；
     - 按需微调合适空间位置或归属父画布（默认保留在当前画布便于即时观测）；
     - 在 `canvas_edges` 中自动建立或更新它与全局 DAG 相关节点之间的 1~3 条高信噪比有向贝塞尔连线（如 `需求细化`、`支付域方案输入`、`指导 T-002 实现`）；
     - 将节点状态置为 `materialized`，通过 SSE（`board_mutated` + `spatial_job_finished`）推送给所有在线客户端，画布无刷新平滑更新，流光环淡去并闪过柔和完成微光。
4. **优雅降级与零丢失兜底规则**：
   - **先落库、后理解**：文件二进制、切片章节与 `canvas_nodes` 节点在 Moot 启动前已完成事务提交，任何网络抖动或模型故障都不会丢文件、丢节点或白屏。
   - **自动收敛流光态**：若 LLM 未配置、超时或调用异常，后台兜底逻辑自动将节点状态平滑收敛为 `materialized`（`config.analysisStatus = 'fallback'`），保留确定性提取的标题、目录切片与启发式默认连线，节点立即可双击进入画廊级阅读。

---

## 4. Phase 1 五步逐页重构路线（产研协同日用闭环）

为保证每一页都达到 *Swan Song* 视觉水准与“每天顺手打开”的工程可靠性，Phase 1 按以下 **5 步逐页精雕路线** 依次落地：

| 步骤 | 里程碑名称 | 核心定位与交付标准 | 当前状态 |
| :--- | :--- | :--- | :--- |
| **第 1 步** | **L0 顶层产研全景画布 + 全局拖文件自动生节点与 Moot DAG 编排引擎** | 重塑 L0 默认 5 节点全景脉络（PRD / 架构 / 任务分工 / 信箱契约 / Bitbucket）+ 纯代码精雕 L0 悬浮态与动态文档节点 + 完整打通任意层级「拖文件 → 自动切片建节点 → 立即触发 Moot 理解并更新全局 DAG」闭环与优雅兜底 | **本次落地** |
| **第 2 步** | **通用精雕文档节点组件（画布态 × 画廊级阅读进入态）** | 统一 `prd` 与动态 `document` 节点的高质感画布悬浮态与画廊级阅读进入态：支持章节精准锚点跳转、大文档懒加载衔接、PDF/图片内嵌预览、文档元数据/关联 DAG 上下游芯片展示、新版导入差异提示 | 规划中 |
| **第 3 步** | **系统架构设计重做（L1 领域拓扑 + L2 单领域动态子画布）** | L1 全景领域拓扑支持拖拽微调并持久化坐标、实时显示本域任务进度与活跃 PR；**L2 单领域内部升级为动态子画布**，不仅承载工程子模块拓扑，还直接支持团队成员拖入个人开发/架构设计文档并自动关联到全局 DAG 与支撑任务 | 规划中 |
| **第 4 步** | **任务看板与人员分工空间重做（按人透视 × 确定性快操作）** | 强化「按人透视」视角：一眼看清每个人在做什么、负责哪些模块、当前进度与代码路径冲突；在悬浮任务空间与单卡焦点中补齐亚百毫秒级确定性快捷操作（改状态、认领/改派、勾选验收清单、完工自动解锁下游） | 规划中 |
| **第 5 步** | **协作信箱 + Bitbucket 交付闭环打磨** | 信箱空间顶部独立呈现可操作的路径冲突确认区、未读/与我相关筛选与契约锚点直达；Bitbucket 节点完善 Cloud/Server 真仓同步错误诊断与 PR ↔ `T-xxx` 双向状态联动，合入后自动提醒下游推进 | 规划中 |

---

## 5. Phase 1 活跃边界 vs Phase 2 冻结边界

**Phase 2 冻结项的现有表结构与代码予以保留作为架构资产，但不作为 Phase 1 默认主路径，也不投入新开发。**

| 能力维度 | Phase 1 活跃主线（静态精雕组件 × 动态多层级 DAG） | Phase 2 冻结区（保留资产，暂停投入） |
| :--- | :--- | :--- |
| **组件渲染方式** | 纯手写精雕内置空间组件（`prd`、`document`、`architecture`、`tasks`、`mailbox`、`bitbucket` 的画布态与进入态），严禁运行时用粗糙生成 JSX 覆写核心组件 | 超级管理员三栏装配台（`GlobalConfigStudio`）、受控 JSX 沙箱动态编译引擎（`SandboxedSpatialRenderer`、`surface_code`、`interior_code`、`displayBlueprintId` 动态换肤） |
| **画布与子空间拓扑** | **动态多层级 DAG 全量活跃**：L0 根画布与 L1/L2 子画布节点与连线完全由 PostgreSQL `canvas_nodes` / `canvas_edges` 持久化驱动，支持拖入无限量文档节点并由 Moot 实时编排连线 | 运行时自由创造未知类型的自定义分子组件蓝图与全站视觉令牌改写 |
| **数据模型与表** | `users`、`sessions`、`projects`、`canvas_nodes`（含 `status` / `upload_id` / `document_id`）、`canvas_edges`、`documents`、`document_sections`、`document_assets`、`project_uploads`、`project_architecture`、`tasks`、`mailbox_messages`、`connector_snapshots`、`moot_jobs`、`moot_memory`、`moot_audit_logs`、`chat_turns`、`dag_snapshots`、`moot_conversation_traces` | `node_records`（通用分子业务记录表）、`component_blueprints` 的自定义蓝图自由增改、`visual_space_configs` 的运行时主题改写、`connectors` 中 `status='planned'` 的非核心生态占位 |
| **Moot 工具链** | **文件与动态 DAG 编排工具（核心活跃）**：`integrate_document_node_into_dag`、`read_canvas_topology`、`read_dag_subtree`、`upsert_flow_node`、`remove_flow_node`、`upsert_flow_edge`、`remove_flow_edge`、`upsert_dag_child_node`、`upsert_dag_child_edge`、`remove_dag_child_node`；以及文档切片、架构契约、任务冲突、信箱回滚与 Bitbucket 同步工具 | 装配师工具（`update_visual_space_config`、`upsert_connector_config`、`upsert_component_blueprint`、`delete_component_blueprint`）与通用分子记录/换肤工具（`upsert_node_record`、`batch_upsert_node_records`、`delete_node_record`、`mutate_molecule_node_data`、`apply_blueprint_to_current_canvas`） |
| **外部连接器** | 聚焦打透 **Bitbucket** 真仓同步（含自建 Server/DC 与 Cloud） | 批量建设 `github`、`gitlab`、`feishu_project`、`jira`、`feishu_doc`、`figma`、`k8s_sentry` 等通用连接器生态矩阵 |

---

## 6. Phase 1 → Phase 2 回归门槛（解冻条件）

只有当以下 **4 项可验证门槛全部达成**，团队才启动 Phase 2（解冻 [99-future-general-platform/README.md](./99-future-general-platform/README.md)）：

1. **真实项目连续日常使用验证**：至少 1 个真实在研项目（非 `spark-order-hub` 演示种子）连续 **≥ 2 周** 把 Moot 作为每日产研协同主工作台。
2. **核心产研端到端链路无人工胶水**：完整跑通至少 **1 个完整迭代周期**：拖入真实 PRD 与个人设计文档自动入库并接入全局 DAG → 沉淀领域架构与共享契约 → 拆解无冲突并行任务 → 导出自包含 `.md` 开工包交给本机 Agent 实现 → 通过 Bitbucket 节点回流 PR/分支状态并经信箱对齐。
3. **高频日常操作具备确定性快路径**：拖文件生节点、改任务状态/负责人、标信箱已读、单章检索定位、下载开工包、刷新 Bitbucket 同步、撤销修改均可在 UI 上亚百毫秒级确定性完成，Moot 专注语义理解、全局 DAG 关联与跨面板级联演进。
4. **出现真实且重复的跨场景/新组件拉动需求**：日用过程中真实反复出现 **≥ 2 类**现有精雕组件无法自然承载的高频协作对象，且已沉淀出清晰的 Schema、状态机与确定性 Action——此时再将 Phase 1 产研内核封装为首个标杆领域能力包，解冻 Phase 2。

---

## 7. 关联文档导航

- 核心设计哲学与两阶段演进定位：[design/design.md](./design/design.md)
- Phase 1 活跃工程规格：
  - [01-database-schema.md](./01-database-schema.md) — PostgreSQL 17 表结构、动态多层级 DAG 字段与超长文档分层存储规范
  - [03-moot-orchestrator-and-ingestion.md](./03-moot-orchestrator-and-ingestion.md) — 统筹者 Moot 工具链、`drop-file` 拖入生节点与全局 DAG 编排规范
- Phase 2 远期通用底座（当前冻结参考）：
  - [99-future-general-platform/README.md](./99-future-general-platform/README.md) — 终局立意：厚领域能力包生态 × 薄生成式空间视图
  - [99-future-general-platform/02-component-engine-and-contracts.md](./99-future-general-platform/02-component-engine-and-contracts.md) — 受控空间组件沙箱引擎与通用数据填充契约（冻结）
