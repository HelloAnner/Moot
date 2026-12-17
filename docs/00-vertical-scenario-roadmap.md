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

## 2. 默认入口（首页全景任务与 PR 关系星图）、语义缩放与顶部轻浮空间胶囊

Moot 彻底告别“把一级模块菜单硬画成假流程图”的心智误导，也绝不退回传统的卡片/列表管理后台，而是把 **「首页」直接打磨为整洁、纯可视化的全景任务与交付关系网（`SpatialTodayPanorama`）**，取消独立的「关系网」二级入口：

1. **「首页」全景任务关系星图（`SpatialTodayPanorama`）**：
   - **架构领域横带 × 依赖波次星图**：纵轴按系统架构分层排布领域领地（左侧清晰呈现领域名与当前驻留在该领域的成员头像），横轴按任务 `depends_on` 拓扑波次严格从左向右展开，所有任务依赖均以克制贝塞尔箭头相连，代码路径重叠以琥珀虚线弧警示。
   - **视觉聚焦与呼吸光晕**：全员任务一图尽览；**当前用户的任务**自带钴蓝专属标识与独立光环，**进行中（`in_progress`）任务**自带柔和呼吸光晕（**我的 + 进行中**呈双重流光灯塔，一眼锁定），已完成任务柔和退居幕后。
   - **特殊样式的 PR 交付节点**：已提交 PR 的任务旁直连独立造型的 **菱形/深色玻璃态 PR 节点**（`OPEN` 带翡翠呼吸光晕与 E2E 门禁状态，`MERGED` 呈紫晶态），通过动态交付光束与源任务相连，点击直达 PR E2E DAG。
   - **三阶语义缩放（Semantic Zoom / LOD）**：默认以**宏观（Macro）**鸟瞰比例打开，呈现极简发光圆点、菱形 PR 信标与全局关系脉络；通过触控板捏合缩放或右下角 `宏观 · 中景 · 细节` 控件放大后，节点平滑渐进浮现任务摘要、负责人、归属代码路径、冲突标注与快捷流转操作。
2. **顶部居中轻浮空间切换胶囊（6 项极简导航）**：
   - 悬浮于顶部中央的玻璃胶囊提供 **`首页 · 任务 · 架构 · 文档 · 交付 · 信箱`** 6 个直达入口（附极轻冲突/未读微点提示），兼顾全局一图流与各专业子空间深度作业。
3. **L2 多文档领域双视图切换（`SpatialArchitectureCanvas`）**：
   - 当下钻至挂载多篇设计/规格文档的架构领域（如 `domain-l3-tools` 等 6+ 文档领域）时，顶部副胶囊提供 `空间拓扑 | 文档目录 (N)` 一键切换（6 篇及以上默认展开轻盈的悬浮文档目录画廊，支持关键词筛选与直达阅读），既保留拓扑画布与拖入挂载，又彻底消除多文档堆叠拥挤。

### 2.1 底层数据拓扑（L0 4+1 数据主干与 PostgreSQL 持久层）

底层数据库与 Moot DAG 编排继续保持严谨的 4+1 主干节点与确定性自动布局引擎（`spatial-layout.ts`）：

```text
  [Hover 浮现：顶部防穿卡错轨外绕回流通道 lane0 / lane1，静止态完全隐藏]
             ╭ ─ ─ ─ ─ ─ ─ 进度回流 / 合入回流 (外绕走廊) ─ ─ ─ ─ ─ ─ ─ ╮
             ▼                                                          │
┌─────────────────┐      ┌─────────────────┐      ┌─────────────────┐      ┌─────────────────┐
│    node-prd     │ ───▶ │node-architecture│ ───▶ │   node-tasks    │ ───▶ │ node-bitbucket  │
│    PRD 需求     │      │    系统架构     │      │    任务分工     │      │    代码交付     │
│ (0,0)  264×176  │      │(360,0) 264×176  │      │(720,0) 264×176  │      │(1080,0) 264×176 │
└────────┬────────┘      └────────┬────────┘      └────────▲────────┘      └─────────────────┘
         │ (Hover)                │ (Hover)                │ (Hover)
         │                        ▼                        │
         │                ┌────────────────────────────────┴───────┐
         ╰ ─ ─ ─ ─ ─ ─ ─ ▶│      node-mailbox · 协作信箱与契约      │
                          │          (442, 252)  460×76            │
                          └────────────────────────────────────────┘
         ▲
         │ [L0 仅保留真正全局顶层文档（如总纲 PRD/RFC），在 Rank 0 下方垂直堆叠 gapY=36px]
         │ [归属于具体架构领域的专项设计/开发文档，理解完成后自动归位至对应领域 L2 子空间]
```

- **主干第 1 行（绝对水平齐平 `y = 0`、统一尺寸 `264×176`、`gapX = 96px`）**：`PRD 需求`（Rank 0）→ `系统架构`（Rank 1）→ `任务分工`（Rank 2）→ `代码交付`（Rank 3）。纯白纸面、无彩色顶边条、无徽章墙，每卡严格保留「单色图标+标题与极轻单点信号 / 1 句核心脉搏 / 高留白极简视觉缩影」3 层信息，全部明细留至双击进入 L1/L2 展开。
- **辅助第 2 行（水平绝对居中对齐主干中轴线 `x = 442, y = 252`，`460×76`，`gapY = 76px`）**：`协作信箱与契约`作为单行轻量浮岛居于主干下方，不与主干卡片产生斜穿线。
- **静如止水，动若微光（边渲染层级与防穿卡路由）**：
  - **默认静止态**：画布仅展示 3 条极克制的浅灰主干正向实线（`PRD → 系统架构 → 任务分工 → 代码交付`）与极轻单向微光粒子；**默认隐藏全部非主干辅线、外绕回流弧与全部常驻连线文字标签**，顶栏中央与底部输入框上方无冗余计数/聚焦废话条。
  - **Hover / 选中态**：悬停或选中任意卡片时，其关联的全部上下游主线、垂直辅线与顶部错轨外绕回流线（`laneOffset = 22px`）平滑亮起，并仅在此时于避开所有卡片的曲线中点浮现极简关系标签；移开后恢复宁静。

| 节点 ID / 蓝图类型 | 默认坐标 `(x, y)` 与尺寸 | 单例/多例 | 底层 PostgreSQL 表 | L0 极简三层悬浮态呈现 |
| :--- | :--- | :--- | :--- | :--- |
| `node-prd` (`prd`) | `(0, 0)` · `264×176` | `singleton` | `documents`、`document_sections`、`document_assets`、`project_uploads` | 标题 + 章节数/字数脉搏 + 2 条极细章节骨架预览线 |
| `node-architecture` (`architecture`) | `(360, 0)` · `264×176` | `singleton` | `project_architecture`、`canvas_nodes`（子文档节点） | 标题 + 领域/模块/子文档脉搏 + 2×2 极简领域微缩色点阵列（单击直达 L2） |
| `node-tasks` (`tasks`) | `(720, 0)` · `264×176` | `singleton` | `tasks`（含 `GIN(owned_paths)` 与 `GIN(shared_touchpoints)`） | 标题 + 阻塞/冲突极轻单点 + 协作人数/完成进度脉搏 + 发丝级进度光带与成员微圆点 |
| `node-bitbucket` (`bitbucket`) | `(1080, 0)` · `264×176` | `multi`（默认预置 1 个主仓节点，多仓垂直堆叠于 Rank 3 下方） | `canvas_nodes`、`connector_snapshots` | 标题 + 连通单点 + 分支/PR 脉搏 + 仓状态极简提示 |
| `node-mailbox` (`mailbox`) | `(442, 252)` · `460×76` | `singleton` | `mailbox_messages`、`project_architecture.contracts_md`、`moot_audit_logs` | 单行横向浮岛：左侧图标标题、中间契约与路径预警脉搏、右侧未读轻提示 |
| `doc-*` (`document`) | L0 全局文档排于 Rank 0 下方 `264×148`（`gapY=36px`）；领域专项文档自动归位至对应 L2 领域子画布 | **`multi`（无限动态生长）** | `canvas_nodes`（`status` / `upload_id` / `document_id`）、`documents`、`document_sections`、`project_uploads` | 拖入瞬间流光环反馈，理解后智能分流归位或按确定性 DAG 自动排齐 |

### 2.2 确定性空间 DAG 自动布局引擎与防穿卡路由（`spatial-layout.ts`）

前后端共享统一确定性算法模块（服务端 `workspace/server/src/layout/spatial-layout.ts`、前端 `workspace/frontend/lib/spatial-layout.ts`）：

1. **双模式布局**：
   - **`l0-root` 主干对齐模式**：保证 4 张主干卡等高齐平、辅助信箱居中、顶层全局文档沿 Rank 0 垂直整列，严禁挤压连线通道。
   - **`dag` 通用动态分层布局（L1 架构域 / L2 单领域子画布 / 嵌套子空间）**：DFS 破环识别回边 → Kahn 最长路径拓扑分层 → 4 轮前向/后向重心排序（Barycenter Heuristic）最小化边交叉 → 慷慨留白（`gapX >= 92px`, `gapY >= 40px`）光学居中 → 最终包围盒零重叠断言（`enforceZeroOverlap`）。
2. **防穿卡连线路由（`routeSpatialEdges`）**：
   - 主干相邻边走水平直线/平缓贝塞尔；纵向重叠邻接走垂直正交连线；跨层边与回流边通过 Liang-Barsky 线段-包围盒碰撞检测拦截穿卡，自动引导至卡片外侧错轨走廊（`corridor-top` / `corridor-bottom` / `corridor-gutter`，`laneOffset = 22px`），连线标签同样做防重叠与防压卡校验。
3. **自动布局闭环与一键整理**：
   - 新增 `POST /v1/projects/:slug/canvas/auto-layout`（支持按 `parentNodeId` 整理 L0 / L1 / L2 / 任意子画布并落库推送 SSE）；
   - Moot 调用 `integrate_document_node_into_dag` 或任意 DAG 增删改连线工具后，服务端自动运行布局引擎落库，前端以弹簧过渡（`420ms cubic-bezier(0.22, 1, 0.36, 1)`，拖拽中零延迟）平滑归位；右上角常驻极简无文字图标按钮「整理布局」一键复位排齐。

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
3. **立即异步触发后台 Moot 全局 DAG 编排与智能领域文档分流**：
   - 后端立即派发非阻塞 Moot Job，向 Moot 注入：新文件的目录大纲与正文前瞻（长文可通过 `read_document_section` / `read_upload_file` 按需深读），以及当前项目的**全局多层 DAG 拓扑**、所有架构领域及其内部子模块、已有文档节点与任务列表。
   - Moot 深度理解文档内容后调用 `integrate_document_node_into_dag` 原子完成：
     - 精炼节点标题、副标题、分类（`prd` / `architecture` / `design` / `api_spec` / `dev_note` / `meeting` / `reference`）、作者、归属领域、摘要与标签；
     - **智能领域分流（保持 L0 静谧整洁）**：若文件拖入在 L0 且明确归属于某个具体架构领域（如支付重试方案归属 `domain-payment`），服务端自动将其 `parent_node_id` 归位至该领域的 L2 子画布、建立与领域内部子模块的有向连线，并分别对 L2 与 L0 执行确定性自动布局；归位时 L0「系统架构」卡片亮起柔和完成微光，底部浮现 3 秒自动淡出的可点击轻提示直达该文档；只有真正的顶层全局文档（如总纲 PRD、全系统级 RFC）才保留在 L0 的 Rank 0 文档列；若在 L1/L2 子画布内部拖入文件，则直接留在该当前子画布内连线并排齐；
     - **无需 LLM 猜测坐标**：所有节点坐标与尺寸由服务端 `spatial-layout.ts` 确定性重算落库，并通过 SSE（`board_mutated` + `spatial_notice` + `spatial_job_finished`）驱动前端以 `420ms` 弹簧动画平滑收敛。
4. **优雅降级与零丢失兜底规则**：
   - **先落库、后理解**：文件二进制、切片章节与 `canvas_nodes` 节点在 Moot 启动前已完成事务提交，任何网络抖动或模型故障都不会丢文件、丢节点或白屏。
   - **自动收敛与确定性分流兜底**：若 LLM 未配置、超时或调用异常，后台兜底逻辑执行同样的领域关键词匹配分流与自动布局，将节点平滑收敛为 `materialized`（`config.analysisStatus = 'fallback'`），节点立即可双击进入画廊级阅读。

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
