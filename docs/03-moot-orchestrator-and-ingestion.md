# 03 · 统筹者 Moot 工具链、拖文件生节点与全局 DAG 编排规范

> 本文档定义 Moot 的大文件/压缩包流式摄入、画布拖入文件自动生节点并触发 Moot 理解更新全局 DAG 的完整协议、超长文档分层切片阅读接口，以及统筹者 Moot 的活跃工具集与 Phase 2 冻结边界。

> [!NOTE]
> **Phase 1 垂直主线（静态精雕组件 × 动态多层级 DAG）vs Phase 2 通用底座能力边界**（详见 [00-vertical-scenario-roadmap.md](./00-vertical-scenario-roadmap.md)）：
> - **Phase 1 活跃核心能力**：
>   1. **画布拖文件自动生节点 + Moot 实时编排全局 DAG**（`POST /v1/projects/:slug/canvas/drop-file`）与通用大文件/压缩包流式摄入（`POST /v1/projects/:slug/upload`、`GET /v1/projects/:slug/uploads`）；
>   2. **成员专属免密邀请链接、身份绑定全功能 MCP Server（`/mcp`）与多人公共看板分布式排他锁（`moot_locks`）**：管理员一键分发免密邀请直登链接（10 年持久会话）；全员一键复制本地 AI 全局 MCP 安装引导词；所有 Web/MCP/Moot 写路径统一受 PostgreSQL `pg_advisory_xact_lock` + 租约锁保护并实时 SSE 同步；
>   3. **动态多层级 DAG 拓扑工具（Phase 1 核心活跃，非冻结）**：`integrate_document_node_into_dag`、`read_canvas_topology`、`read_dag_subtree`、`upsert_flow_node`、`remove_flow_node`、`upsert_flow_edge`、`remove_flow_edge`、`upsert_dag_child_node`、`upsert_dag_child_edge`、`remove_dag_child_node`——用于让 Moot 动态生长、整理并连线 L0/L1/L2 中的文档节点与 Bitbucket 节点；
>   4. **产研垂直协作与超长文档切片工具**：`list_project_uploads` / `read_upload_file`、`get_document_outline` / `read_document_section` / `search_document_sections` / `upsert_document_section` / `read_prd` / `save_prd`、`read_architecture` / `save_architecture` / `upsert_domain` / `save_domain_detail` / `upsert_edge` / `remove_domain`、`read_contracts` / `save_contracts`、`list_tasks` / `read_task` / `create_task_memo` / `update_task_memo` / `transition_task_status` / `delete_task_memo` / `detect_scope_conflicts`、`list_mailbox` / `send_mailbox_letter`、`sync_connector_node`、`undo_last_mutation`、`read_memory` / `append_memory`。
> - **Phase 2 通用底座预留能力（保留实现，Phase 1 冻结扩展）**：下方第 4 节「全局配置模式（装配师 Moot）」全部工具（`update_visual_space_config`、`upsert_connector_config`、`upsert_component_blueprint`、`delete_component_blueprint`），以及面向自定义自由分子 JSX 换肤与通用 `node_records` 表的工具（`upsert_node_record`、`batch_upsert_node_records`、`delete_node_record`、`mutate_molecule_node_data`、`apply_blueprint_to_current_canvas`）。相关远期架构见 [99-future-general-platform/README.md](./99-future-general-platform/README.md)。

---

## 1. 画布拖入本地文件 → 瞬间生节点 → 触发 Moot 更新全局 DAG（Phase 1 核心引擎）

### 1.1 统一入口：`POST /v1/projects/:slug/canvas/drop-file`

在 L0 产研全景画布、L1 系统架构空间或 L2 单领域子画布中直接拖入本地文件时，前端调用该接口（`multipart/form-data`）：

| 字段名 | 类型 | 必填 | 说明 |
| :--- | :--- | :--- | :--- |
| `file` | `File` | 是 | 本地任意文档或压缩包（`.md` / `.markdown` / `.txt` / `.pdf` / `.zip` / `.json` / `.yaml` / `.yml` / `.csv` / `.sql` / 图片等，最大 `600MB`） |
| `parentNodeId` | `string` | 否 | 所在画布的父节点 ID；留空表示 L0 根画布（`parent_node_id = NULL`），传入 `node-architecture` 或 `domain-*` 则直接落入对应子画布 |
| `scope` | `string` | 否 | 当前所在空间语义类型（`root` / `architecture` / `domain` / `tasks` / `mailbox`） |
| `dropX` / `dropY` | `number` | 否 | 指针在画布世界坐标系中的落点位置；后端会自动做防重叠螺旋避让，确保新节点不压盖既有节点 |

### 1.2 两阶段非阻塞执行协议（毫秒级响应 + 异步全局编排 + 零丢失兜底）

```text
用户将本地文件拖到画布 (dropX, dropY)
  │
  ▼ [同步快路径 · < 300ms · 事务落库 PostgreSQL + Blob 卷]
  1. multer 磁盘流式写入 /data/moot/data/blobs/<slug>/<uploadId>/，记录 project_uploads
  2. 自动识别文件类型并切片入库 documents + document_sections + document_assets：
     · .md/.txt → 标题树分层切片；
     · .zip → yauzl 防 Zip-Slip 流式解压 + 重写图片为 /v1/projects/:slug/blobs/...；
     · .json/.yaml/.sql/.csv → 封装为带代码块与原始下载链接的可读规格切片；
     · .pdf / 图片 / 其他二进制 → 提取可读纯文本/元信息并附带 Blob 预览与下载通道，绝不崩溃
  3. 原子写入 canvas_nodes（type='document', status='analyzing', upload_id, document_id, config）
  4. 立即广播 SSE board_mutated，HTTP 201 返回 { node, upload, document, job }
     └─▶ 前端毫秒级在落点绘出精雕文档节点，四周亮起旋转彩色流光环 (.spatial-node-working)
  │
  ▼ [异步后台编排 · Moot Pi-Agent + 智能领域分流 + 确定性自动布局]
  5. 向 Moot 注入：新文档大纲与正文前瞻 + 当前全局多层 DAG + 架构领域及其子模块列表 + 任务列表
  6. Moot 深度理解文档定位/作者/所属领域/与既有 PRD、架构子模块、任务的关系
  7. Moot 调用 integrate_document_node_into_dag（无需猜测坐标）：
     · 精炼标题/副标题/分类/作者/归属领域/摘要/标签；
     · 智能领域分流：若拖入在 L0 且属于具体架构领域（placement_scope='domain'，非总纲 PRD），自动将 parent_node_id 归位至对应领域 L2 子画布并清理 L0 残留边；仅全局顶层文档留在 L0 Rank 0 文档列；
     · 原子写入 1~3 条高信噪比有向连线 (canvas_edges)，将状态置为 materialized；
     · 服务端自动运行 spatial-layout.ts 对受影响画布重算零重叠坐标并落库，广播 board_mutated + 可点击 spatial_notice（L0 架构卡闪过柔光、3 秒自动淡出）
     └─▶ 前端无刷新平滑弹簧归位，流光环淡去，点击提示或双击节点直达阅读
  │
  ▼ [优雅兜底 · LLM 不可用或超时保护]
  8. 若模型异常/未配置/未在轮次内完成状态收敛，后台 finally 自动执行确定性兜底：
     执行同等领域关键词匹配分流与自动布局，将 canvas_nodes.status 收敛为 'materialized'，
     流光环优雅结束，文件与节点永不丢失、绝不白屏卡死。
```

### 1.3 确定性空间 DAG 自动布局接口：`POST /v1/projects/:slug/canvas/auto-layout`

| 字段名 | 类型 | 必填 | 说明 |
| :--- | :--- | :--- | :--- |
| `parentNodeId` | `string \| null` | 否 | 留空或 `null` 表示整理 L0 产研全景（4+1 齐平主干模式）；传入 `node-architecture` 整理 L1 领域架构；传入 `domain-*` 整理 L2 单领域内部子模块与挂载文档；传入任意节点 ID 整理该嵌套子画布 |
| `force` | `boolean` | 否 | 默认 `true`，强制按确定性算法重排全部节点坐标与标准尺寸并写入 PostgreSQL `canvas_nodes` / `project_architecture`，随后广播 SSE `board_mutated` 驱动前端 `420ms` 弹簧过渡平滑归位 |

- **算法核心**（`workspace/server/src/layout/spatial-layout.ts` & `workspace/frontend/lib/spatial-layout.ts`）：
  - **L0 主干模式**：4 张核心卡等宽等高水平齐平（`264×176`, `gapX=96px`），全局文档沿 Rank 0 下方整列堆叠（`264×148`, `gapY=36px`），`协作信箱与契约`作为单行浮岛居中排布（`460×76`, `gapY=76px`）；静止态仅展示 3 条主干微光实线，辅助线与外绕回流线及标签仅在 Hover/选中卡片时柔和浮现。
  - **L1/L2 通用动态 DAG 模式**：DFS 破环回边识别 + Kahn 最长路径拓扑分层 + 4 轮 Barycenter 重心排序消交叉 + 光学居中（`gapX>=92px, gapY>=40px`）+ 包围盒零重叠断言；连线采用 Liang-Barsky 线段-包围盒碰撞检测，跨层/回流边自动走卡片外侧错轨走廊（`laneOffset=22px`），杜绝穿卡与叠字。

---

## 2. 统筹者 Moot 活跃工具集（全部原子写入 PostgreSQL）

### 2.1 动态多层级 DAG 与拖入文档编排工具（Phase 1 核心活跃）

| 核心 Tool | 职责与原子落库行为 |
| :--- | :--- |
| **`integrate_document_node_into_dag`** | **拖入文档专用原子编排工具**：一次事务内精炼文档节点元信息（`title` / `subtitle` / `doc_category` / `author` / `domain_id` / `domain_name` / `placement_scope` / `summary` / `tags`）、智能将领域专项文档归位至对应 L2 领域子画布（或将顶层全局文档保留在 L0 Rank 0）、建立有向逻辑连线（`canvas_edges`）、收敛 `status='materialized'`，并自动调用 `spatial-layout.ts` 重算受影响画布坐标落库 |
| `read_canvas_topology` / `read_dag_subtree` | 读取 L0 全局拓扑或任意 `parent_node_id` 下的多层级 DAG 子图、连线与外部连接器缓存 |
| `upsert_flow_node` / `remove_flow_node` | 新增、调整或移除 L0 根画布动态节点（如 `document` 文档节点、`bitbucket` 仓库节点），落库后自动触发空间布局引擎排齐 |
| `upsert_flow_edge` / `remove_flow_edge` | 在 L0 根画布节点之间建立、更新或删除有向逻辑连线，自动触发防穿卡重算 |
| `upsert_dag_child_node` / `upsert_dag_child_edge` / `remove_dag_child_node` | 在 L1 架构空间或 L2 单领域等父画布下动态挂载、连线或清理下级 DAG 子节点，落库后自动执行 Sugiyama DAG 布局排齐 |

### 2.2 通用大文件摄入与产研垂直协作工具

| 能力域 | 核心 Tool | 关键特性 |
| :--- | :--- | :--- |
| **大文件/压缩包读取** | `list_project_uploads`、`read_upload_file` | 配合 `POST /v1/projects/:slug/upload`（底部输入框/PRD 空间直传，最大 600MB），按文件相对路径与字符区间按需分段读取，绝不爆上下文 |
| **超长文档切片读写** | `get_document_outline`、`read_document_section`、`search_document_sections`、`upsert_document_section`、`read_prd`、`save_prd` | 同时服务主 PRD（`node-prd`）与所有动态生成的 `document` 节点：目录先导 + 单章局部读写 + PostgreSQL `GIN(tsv)` 全文秒搜 |
| **架构与共享契约** | `read_architecture`、`save_architecture`、`upsert_domain`、`save_domain_detail`、`upsert_edge`、`remove_domain`、`read_contracts`、`save_contracts` | 维护系统领域拓扑、内部子模块、源码路径映射与跨领域接口契约 |
| **任务分工与冲突雷达** | `list_tasks`、`read_task`、`create_task_memo`、`update_task_memo`、`transition_task_status`、`delete_task_memo`、`detect_scope_conflicts` | 按人/按波次拆解并行任务，依赖环拦截、`GIN` 路径冲突检测与自包含 `.md` 开工包导出 |
| **协作信箱、记忆与回滚** | `list_mailbox`、`send_mailbox_letter`、`sync_connector_node`、`undo_last_mutation`、`read_memory`、`append_memory` | 定向变更通知、Bitbucket 真仓同步、基于 `before_snapshots` 一键撤销上次写入与项目长期记忆 |

---

## 3. 高性能超长文档阅读与资源接口

所有接口同时兼容主 PRD（`nodeId = "node-prd"`）与任意动态拖入生成的文档节点（`nodeId = "doc-*"`）：

- `GET /v1/projects/:slug/documents/:nodeId/outline` — 返回轻量文档元信息与完整目录树 `toc`（毫秒级）。
- `GET /v1/projects/:slug/documents/:nodeId/sections?offset=0&limit=20` — 分页流式拉取章节正文。
- `GET /v1/projects/:slug/documents/:nodeId/sections/:sectionId` — 单章精准直达。
- `GET /v1/projects/:slug/documents/:nodeId/search?q=...` — PostgreSQL `GIN(tsv)` 全文检索并返回命中章节与高亮摘录。
- `GET /v1/projects/:slug/blobs/*blobPath` — 直接读取或下载持久化于 `/data/moot/data/blobs` 的原始文档、PDF 与解压配图。

---

## 4. 成员专属免密邀请体系、身份绑定全功能 MCP Server（`/mcp`）与多人分布式排他锁

### 4.1 人员同步与管理员专属免密邀请链接

- **自动人员同步**：服务端启动及查询项目邀请清单时自动调用 `syncProjectMembersToUsers()`，将 `projects.members` 全部成员按 `member_key` / 归一化简称与 `users` 对齐同步，确保不重复建脏账号、不降级既有 `is_super_admin = true`，并为每位成员持久化生成唯一 `invite_token`（`moot_inv_*`）与 `mcp_token`（`moot_mcp_*`）。
- **权限隔离**：
  - `GET /v1/auth/invites?project=<slug>`、`POST /v1/auth/invites/:userId/rotate`、`POST /v1/projects/:slug/members` 均强制校验 `isSuperAdmin === true`，普通成员调用一律返回 `403 Forbidden`，且前端右上角「邀请成员」图标仅对管理员渲染。
  - `POST /v1/auth/invite-login`（免鉴权兑换）校验 `users.invite_token` 后写入 `sessions` 表签发 **10 年超长期会话**；前端打开 `/?invite=<token>&project=<slug>` 时自动兑换、覆盖 `localStorage` 持久化 Token、切换至目标项目并用 `history.replaceState` 清理 URL 参数。
  - 所有一键复制操作统一经由 `copyTextSafely` 封装，兼容非 HTTPS HTTP 站点（自动降级至离屏 `<textarea>` + `document.execCommand('copy')`）。

### 4.2 身份绑定 Streamable HTTP MCP Server（`/mcp`）

- **标准协议支持**：`POST /mcp` 支持 JSON-RPC 2.0 单请求与批处理（`initialize`、`notifications/initialized` → `202`、`ping`、`tools/list`、`tools/call`、`resources/list`、`resources/read`），完整处理 `Mcp-Session-Id`、`GET /mcp`（SSE 通道 / 405）、`DELETE /mcp` 与 CORS；Nginx 侧对 `/mcp` 显式透传 `Authorization` 并关闭缓冲（`proxy_buffering off`）。
- **严格身份绑定**：所有 `/mcp` 请求必须携带 `Authorization: Bearer <user.mcp_token>`（或 `?token=<mcp_token>`），无效或缺失一律返回 `401 Unauthorized`。全员均可通过右上角 MCP 图标（`GET /v1/auth/mcp-config` / `POST /v1/auth/mcp-token/rotate`）一键复制包含自身固定 Token 的本地 AI 全局安装引导词。
- **完整 22 个 MCP 工具清单**：

| 分类 | 工具名 | 核心能力 |
| :--- | :--- | :--- |
| **身份与全局只读视角（9）** | `moot_whoami`、`moot_list_projects`、`moot_get_project_overview`、`moot_get_dag`、`moot_list_tasks`、`moot_get_my_tasks`、`moot_read_document`、`moot_search_documents`、`moot_list_mailbox` | 校验实名绑定身份、读取全局态势（L0/L1/L2 拓扑、领域契约、任务与冲突、文档切片、未读信箱、活跃排他锁） |
| **排他锁保护的写操作（9）** | `moot_upsert_task`、`moot_transition_task_status`、`moot_upsert_dag_node`、`moot_upsert_dag_edge`、`moot_remove_dag_node`、`moot_auto_layout`、`moot_upload_document`、`moot_save_domain_or_contract`、`moot_send_mailbox` | 全部受 `withExclusiveResourceLock` 保护，自动跑路径冲突检测、实名写入 `moot_audit_logs` 并经 SSE 实时刷新在线协作者看板 |
| **Moot 全局大脑统筹（1）** | `moot_chat` | 自动注入调用者真实身份与负责领域/任务，同步或异步驱动服务端 Moot 编排更新 PostgreSQL 并广播 SSE |
| **分布式排他锁协同（3）** | `moot_acquire_lock`、`moot_release_lock`、`moot_list_locks` | 多步写操作前申请短期租约、查看他人锁态与完成后主动释放 |

### 4.3 多人公共看板分布式排他锁（`workspace/server/src/store/lock-store.ts`）

- **双层互斥机制**：
  1. **锁表仲裁层**：在事务内通过 `pg_advisory_xact_lock(hashtext('moot:lock-mgr:' || projectId))` 串行化锁表仲裁，先原子清理 `expires_at <= NOW()` 过期死锁，再校验 `moot_locks` 是否存在冲突租约；
  2. **执行串行层**：获取锁后在执行期间持有事务级 `pg_advisory_xact_lock(hashtext('moot:exec:' || resourceKey))`，进程崩溃或连接断开时由 PostgreSQL 自动回收，永不遗留僵尸锁。
- **层级互斥规则**：`project:<slug>:global` 与该项目下全部子资源互斥；`tasks` 与 `task:*` 互斥；`dag:all` 与 `dag:*` 互斥；`architecture` 与 `dag:node-architecture` / `dag:domain-*` 互斥；互不重叠的兄弟资源（如 `task:T-001` 与 `task:T-002`）支持高并发并行写入。
- **结构化冲突反馈与实时广播**：当目标资源已被他人（或不同 `lease_token` / 不同来源端）显式锁定时，绝不静默覆盖，立即抛出结构化 `LockConflictError`（HTTP `409` / MCP `LOCK_CONFLICT` 错误对象，含 `holderName`、`holderSource`、`reason`、`expiresAt`、`retryAfterSec`）；显式锁的申请与释放通过 SSE `locks_changed` 实时推送至所有在线浏览器。

---

## 5. Phase 2 冻结能力索引（全局配置装配师与通用分子记录）

以下工具与入口保留在代码库中作为远期资产，Phase 1 期间暂停扩展（详见 [99-future-general-platform/README.md](./99-future-general-platform/README.md)）：

| 冻结域 | 工具清单 | 原定位 |
| :--- | :--- | :--- |
| **全局配置模式（装配师 Moot）** | `get_visual_space_config`、`update_visual_space_config`、`list_connectors`、`upsert_connector_config`、`list_component_blueprints`、`upsert_component_blueprint`、`delete_component_blueprint` | 超级管理员三栏装配台：运行时改写主题令牌与自由生成组件 `surface_code` / `interior_code` 受控 JSX |
| **通用分子数据与运行时换肤** | `list_node_records`、`upsert_node_record`、`batch_upsert_node_records`、`delete_node_record`、`mutate_molecule_node_data`、`apply_blueprint_to_current_canvas` | 自由分子组件记录表与动态蓝图覆写 |
