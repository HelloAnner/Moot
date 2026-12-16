# 01 · PostgreSQL 17 数据库表结构与分层存储规范

> 本文档定义 Moot 生产级数据底座的完整表结构、索引策略、超长文档分层切片机制以及大文件 Blob 存储分工。

> [!NOTE]
> **底层分离原则与 Phase 1 / Phase 2 表边界**（详见 [design/design.md](./design/design.md) 与 [00-vertical-scenario-roadmap.md](./00-vertical-scenario-roadmap.md)）：
> - **核心架构不变原则（数据保存到数据库，系统代码仅仅是架子 × 静态精雕组件 × 动态多层级 DAG）**：Phase 1 收刀绝不是写死节点数量——所有业务数据、超长文档切片、多层级动态 DAG 节点与连线、架构拓扑、任务状态与协作上下文始终独立严谨地沉淀在 PostgreSQL 17（及 Blob 卷）中；系统代码用纯手写代码精雕每类原始组件，而画布及各级子空间中的节点数、位置与有向连线永远由 PostgreSQL 动态数据驱动并由 Moot 实时编排。
> - **Phase 1 活跃主线表**：`users`（含 `invite_token` / `mcp_token` / `member_key`）、`sessions`（10 年持久会话）、`projects`、`canvas_nodes` / `canvas_edges`（**动态多层级 DAG 核心表**：承载 L0 五大默认节点 + 任意数量拖入生长的 `document` 文档节点 + L1/L2 子画布节点与逻辑连线）、`documents`、`document_sections`、`document_assets`、`project_uploads`、`project_architecture`、`tasks`、`mailbox_messages`、`connector_snapshots`（Bitbucket 同步快照）、`moot_locks`（多人公共看板分布式排他锁表）、`moot_jobs`、`moot_memory`、`moot_audit_logs`、`chat_turns`、`dag_snapshots`、`moot_conversation_traces`。
> - **Phase 2 通用底座预留表（保留结构与种子，Phase 1 冻结扩展）**：`visual_space_configs`（锁定 `swan_song_default` 基准令牌）、`connectors`（除 `bitbucket` 活跃外，其余生态占位暂冻结）、`component_blueprints`（仅消费内置原始组件元信息含 `document` 文档节点，冻结自由蓝图 JSX 生成）、`node_records`（通用分子组件结构化记录表，供 Phase 2 通用底座解冻后演进）。

---

## 1. 存储分工原则（PostgreSQL × Blob Volume）

| 存储层 | 载体与路径 | 存放内容 | 约束 |
| --- | --- | --- | --- |
| **结构化与半结构化数据层** | PostgreSQL 17（`moss-dev-2` 持久化于 `/data/moot/data/pg17`） | 账号会话、视觉空间配置、连接器目录、组件蓝图（含受控 UI 代码与数据契约）、项目画布拓扑、超长文档目录与章节切片、架构域/子模块/契约、悬浮任务卡、协作信箱、通用分子业务记录、连接器同步快照、上传清单、后台任务态与长期记忆 | 所有写操作走原子事务；核心查询与检索均建索引 |
| **二进制对象卷** | 本地持久化卷 `/data/moot/data/blobs` | 上传的 `.zip` 原始包（最高 600MB+）、流式解压出的 PNG/JPG/SVG/PDF/音视频等二进制资源 | 按项目 + SHA-256 寻址存储，**绝不将大二进制写入 PG `BYTEA`** |

---

## 2. 四大领域表结构清单（16 张核心表）

### 域 A · 平台配置与账号域（6 张表）

#### 1. `users`
| 列名 | 类型 | 说明 |
| --- | --- | --- |
| `id` | `TEXT PRIMARY KEY` | 用户 ID（如 `u-anner`） |
| `email` | `TEXT UNIQUE NOT NULL` | 登录邮箱（小写归一化） |
| `name` | `TEXT NOT NULL` | 显示名称 |
| `role` | `TEXT NOT NULL` | 角色头衔 |
| `avatar_color` | `TEXT NOT NULL` | 头像色值 |
| `is_super_admin` | `BOOLEAN NOT NULL DEFAULT FALSE` | 超级管理员标记（控制邀请成员与全局配置入口） |
| `password_hash` | `TEXT NOT NULL` | scrypt 哈希 |
| `invite_token` | `TEXT UNIQUE` | 成员固定专属免密邀请令牌（`moot_inv_<random24>`，永久有效，支持管理员按需重置） |
| `mcp_token` | `TEXT UNIQUE` | 成员固定专属 MCP 鉴权令牌（`moot_mcp_<random32>`，用于 `/mcp` 实名绑定，支持本人或管理员重置） |
| `member_key` | `TEXT` | 与 `projects.members[].id` 关联的稳定成员标识，确保项目分工成员与 `users` 账号一一对应且不重复建脏账号 |
| `created_at` | `TIMESTAMPTZ NOT NULL DEFAULT NOW()` | 创建时间 |
| **索引** | `UNIQUE INDEX (invite_token) WHERE invite_token IS NOT NULL`；`UNIQUE INDEX (mcp_token) WHERE mcp_token IS NOT NULL`；`INDEX (member_key) WHERE member_key IS NOT NULL` | 毫秒级免密邀请兑换与 MCP Bearer 实名鉴权 |

#### 2. `sessions`
| 列名 | 类型 | 说明 |
| --- | --- | --- |
| `token` | `TEXT PRIMARY KEY` | 会话令牌（`moot_sess_<random>`，由 `localStorage` 与 `HttpOnly` Cookie 双向持久化） |
| `user_id` | `TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE` | 关联用户 |
| `expires_at` | `TIMESTAMPTZ NOT NULL` | 过期时间（免密邀请直登签发 **10 年** 超长期会话；常规密码登录签发 1 年） |
| `created_at` | `TIMESTAMPTZ NOT NULL DEFAULT NOW()` | 创建时间 |

#### 3. `visual_space_configs`
| 列名 | 类型 | 说明 |
| --- | --- | --- |
| `id` | `TEXT PRIMARY KEY` | 配置 ID（默认 `swan_song_default`） |
| `name` | `TEXT NOT NULL` | 视觉空间名称 |
| `description` | `TEXT NOT NULL` | 美学理念说明 |
| `is_active` | `BOOLEAN NOT NULL DEFAULT FALSE` | 是否为当前全站生效的美学基座 |
| `tokens` | `JSONB NOT NULL` | 全局设计令牌（画布底色、微点阵密度、圆角、阴影、流光色带、排版密度等） |
| `motifs` | `JSONB NOT NULL DEFAULT '[]'` | 美学参考母版列表（供 Moot 自由设计时借鉴） |
| `updated_at` | `TIMESTAMPTZ NOT NULL DEFAULT NOW()` | 更新时间 |

#### 4. `connectors`
| 列名 | 类型 | 说明 |
| --- | --- | --- |
| `id` | `TEXT PRIMARY KEY` | 连接器 ID（如 `bitbucket`、`webhook`、`github`、`feishu_project`、`jira`、`figma`、`k8s`） |
| `category` | `TEXT NOT NULL` | 分类：`code` / `project` / `docs` / `ops` |
| `name` | `TEXT NOT NULL` | 名称 |
| `tagline` | `TEXT NOT NULL` | 一句话能力描述 |
| `description` | `TEXT NOT NULL` | 详细能力说明 |
| `status` | `TEXT NOT NULL` | `active`（真实可执行）/ `planned`（生态扩展位） |
| `icon` | `TEXT NOT NULL` | 图标标识 |
| `accent` | `TEXT NOT NULL` | 主题强调色 |
| `config_schema` | `JSONB NOT NULL DEFAULT '[]'` | 连接参数定义（如 repoUrl / token / branch） |
| `output_schema` | `JSONB NOT NULL DEFAULT '{}'` | 暴露给组件的数据字段契约（供装配师与渲染器绑定） |
| `default_config` | `JSONB NOT NULL DEFAULT '{}'` | 全局默认配置 |
| `sample_payload` | `JSONB NOT NULL DEFAULT '{}'` | 真实感样例数据（用于全局配置台预览） |
| `updated_at` | `TIMESTAMPTZ NOT NULL DEFAULT NOW()` | 更新时间 |

#### 5. `component_blueprints`
| 列名 | 类型 | 说明 |
| --- | --- | --- |
| `id` | `TEXT PRIMARY KEY` | 规范化蓝图 ID（下划线，如 `prd`、`tasks`、`bitbucket`、`release_gate`） |
| `name` | `TEXT NOT NULL` | 中文/展示名 |
| `description` | `TEXT NOT NULL` | 用途与画面描述 |
| `is_builtin` | `BOOLEAN NOT NULL DEFAULT FALSE` | 内置核心蓝图保护标记 |
| `icon` | `TEXT NOT NULL` | 图标名 |
| `accent` | `TEXT NOT NULL` | 主题色 token |
| `view_primitive` | `TEXT NOT NULL DEFAULT 'custom'` | 兼容回退视图形态（`custom` 表示优先执行受控生成代码） |
| `data_model_kind` | `TEXT NOT NULL` | 绑定数据存储通道：`collection` / `document` / `graph` / `stream` / `connector` / `metrics` |
| `connector_type` | `TEXT` | 可选关联连接器 ID（外键逻辑关联 `connectors.id`） |
| `allowed_scopes` | `TEXT[] NOT NULL` | 允许放置的父层级作用域（如 `['root']`、`['tasks']`） |
| `allowed_children` | `TEXT[] NOT NULL DEFAULT '{}'` | 进入后允许创建的下一级子蓝图 ID 列表 |
| `cardinality` | `TEXT NOT NULL DEFAULT 'multi'` | `singleton` / `multi` |
| `default_title` | `TEXT NOT NULL` | 默认实例化标题 |
| `default_subtitle` | `TEXT` | 默认副标题 |
| `default_size` | `JSONB` | 画布默认宽高 `{w, h}` |
| `config_schema` | `JSONB NOT NULL DEFAULT '[]'` | 节点级配置字段定义 |
| `data_schema` | `JSONB NOT NULL DEFAULT '{}'` | **核心：字段级数据契约**（定义 `recordKind`、允许分组/状态、字段名/类型/必填/说明/示例，直接指导统筹者 Moot 填数） |
| `filling_instructions` | `TEXT NOT NULL DEFAULT ''` | **核心：统筹者填数指南**（告诉项目态 Moot 如何从 PRD/上传文件/对话中抽取并填充本组件数据） |
| `recommended_edges` | `JSONB NOT NULL DEFAULT '[]'` | 推荐上下游连线规则 |
| `surface_code` | `TEXT` | **Moot 生成的画布外立面受控 JSX 代码** |
| `interior_code` | `TEXT` | **Moot 生成的双击进入后内部空间受控 JSX 代码** |
| `preview_mock` | `JSONB NOT NULL DEFAULT '{}'` | **真实感场景 Mock 数据**（严格符合 `data_schema`，驱动全局配置台双态实景预览） |
| `version` | `INTEGER NOT NULL DEFAULT 1` | 蓝图版本号（驱动前端编译缓存失效） |
| `created_at` | `TIMESTAMPTZ NOT NULL DEFAULT NOW()` | 创建时间 |
| `updated_at` | `TIMESTAMPTZ NOT NULL DEFAULT NOW()` | 更新时间 |

#### 6. `projects`
| 列名 | 类型 | 说明 |
| --- | --- | --- |
| `id` | `TEXT PRIMARY KEY` | 项目 ID |
| `slug` | `TEXT UNIQUE NOT NULL` | URL 与路径标识（如 `spark-order-hub`） |
| `name` | `TEXT NOT NULL` | 项目名称 |
| `tagline` | `TEXT NOT NULL DEFAULT ''` | 一句话定位 |
| `status` | `TEXT NOT NULL DEFAULT 'active'` | `active` / `bootstrapping` / `archived` |
| `tech_stack` | `TEXT[] NOT NULL DEFAULT '{}'` | 技术栈 |
| `repo_hint` | `TEXT` | 仓库线索 |
| `members` | `JSONB NOT NULL DEFAULT '[]'` | 项目成员列表 |
| `created_by` | `TEXT NOT NULL` | 创建人 |
| `created_at` | `TIMESTAMPTZ NOT NULL DEFAULT NOW()` | 创建时间 |
| `updated_at` | `TIMESTAMPTZ NOT NULL DEFAULT NOW()` | 更新时间 |

---

### 域 B · 无限空间拓扑域（2 张表）

#### 7. `canvas_nodes`
| 列名 | 类型 | 说明 |
| --- | --- | --- |
| `id` | `TEXT NOT NULL` | 节点 ID（项目内唯一，如 `node-prd`、`node-bitbucket`、`doc-payment-retry-a3f1`） |
| `project_id` | `TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE` | 所属项目 |
| `blueprint_id` | `TEXT NOT NULL` | 绑定原始组件类型（Phase 1 活跃：`prd` / `document` / `architecture` / `tasks` / `mailbox` / `bitbucket`） |
| `parent_node_id` | `TEXT` | 父节点 ID（`NULL` 为 L0 根画布；非空挂载于 L1 架构空间 `node-architecture`、L2 单领域 `domain-*` 或任意父节点，构成动态多层级 DAG） |
| `title` | `TEXT NOT NULL` | 展示标题 |
| `subtitle` | `TEXT` | 副标题（如 `设计文档 · Levy`、`Bitbucket 仓库路径`） |
| `accent` | `TEXT` | 覆盖强调色（`blue` / `emerald` / `amber` / `violet` / `cyan` / `slate` / `rose`） |
| `pos_x` | `DOUBLE PRECISION NOT NULL DEFAULT 0` | 画布 X 坐标（拖入文件优先取换算后的世界落点并防重叠避让） |
| `pos_y` | `DOUBLE PRECISION NOT NULL DEFAULT 0` | 画布 Y 坐标 |
| `width` | `INTEGER` | 节点宽度 |
| `height` | `INTEGER` | 节点高度 |
| `status` | `TEXT NOT NULL DEFAULT 'materialized'` | 节点生命周期态：`analyzing`（文件刚拖入落库、Moot 正在理解并关联 DAG，前端持续点亮旋转流光环）/ `materialized`（已就绪可读）/ `error` |
| `upload_id` | `TEXT REFERENCES project_uploads(id) ON DELETE SET NULL` | 关联的原始上传文件批次 ID（通过 `drop-file` 拖入生成时自动绑定） |
| `document_id` | `TEXT REFERENCES documents(id) ON DELETE SET NULL` | 关联的分层切片文档 ID（`document` / `prd` 节点双击即可秒级切片阅读与全文检索） |
| `config` | `JSONB NOT NULL DEFAULT '{}'` | 实例配置与语义元信息（对于 `document` 节点持久化 `fileName`、`fileExt`、`docCategory`、`author`、`domainId`、`domainName`、`summary`、`tags`、`blobKey`、`analysisStatus`、`analysisSummary`、`analyzedAt`；对于 `bitbucket` 节点持久化仓库绑定参数） |
| `created_at` | `TIMESTAMPTZ NOT NULL DEFAULT NOW()` | 创建时间 |
| `updated_at` | `TIMESTAMPTZ NOT NULL DEFAULT NOW()` | 更新时间 |
| **主键与索引** | `PRIMARY KEY (project_id, id)`；`INDEX (project_id, parent_node_id)`；`INDEX (project_id, upload_id) WHERE upload_id IS NOT NULL`；`INDEX (project_id, document_id) WHERE document_id IS NOT NULL` | 快速查任意层级空间拓扑、按上传/文档反查动态节点 |

#### 8. `canvas_edges`
| 列名 | 类型 | 说明 |
| --- | --- | --- |
| `id` | `TEXT NOT NULL` | 连线 ID |
| `project_id` | `TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE` | 所属项目 |
| `parent_node_id` | `TEXT` | 所在空间父节点（`NULL` 为根画布） |
| `from_node_id` | `TEXT NOT NULL` | 起点节点 ID |
| `to_node_id` | `TEXT NOT NULL` | 终点节点 ID |
| `label` | `TEXT NOT NULL DEFAULT ''` | 数据流标签 |
| `kind` | `TEXT NOT NULL DEFAULT 'flow'` | `flow` / `sync` / `event` / `feedback` / `webhook` |
| `color` | `TEXT` | 可选线条颜色 |
| `dashed` | `BOOLEAN NOT NULL DEFAULT FALSE` | 是否虚线 |
| **主键与索引** | `PRIMARY KEY (project_id, id)`；`INDEX (project_id, parent_node_id)` | |

---

### 域 C · 超长文档分层切片与大文件摄入域（4 张表）

#### 9. `documents`
| 列名 | 类型 | 说明 |
| --- | --- | --- |
| `id` | `TEXT PRIMARY KEY` | 文档 ID |
| `project_id` | `TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE` | 所属项目 |
| `node_id` | `TEXT NOT NULL` | 关联节点 ID（如 `node-prd` 或任意文档类分子节点） |
| `title` | `TEXT NOT NULL` | 文档标题 |
| `summary` | `TEXT NOT NULL DEFAULT ''` | 轻量摘要（用于根画布秒级展示） |
| `toc` | `JSONB NOT NULL DEFAULT '[]'` | 轻量目录树 `[{id, heading, level, ord, charCount, parentId}]` |
| `section_count` | `INTEGER NOT NULL DEFAULT 0` | 章节切片总数 |
| `total_chars` | `INTEGER NOT NULL DEFAULT 0` | 总字数 |
| `asset_count` | `INTEGER NOT NULL DEFAULT 0` | 配图/附件总数 |
| `source_filename` | `TEXT` | 原始文件名（如 `prd-v3.zip`） |
| `version` | `INTEGER NOT NULL DEFAULT 1` | 版本号 |
| `updated_at` | `TIMESTAMPTZ NOT NULL DEFAULT NOW()` | 更新时间 |
| **唯一约束** | `UNIQUE (project_id, node_id)` | 每文档节点对应一篇主文档 |

#### 10. `document_sections`（超长文档高性能核心）
| 列名 | 类型 | 说明 |
| --- | --- | --- |
| `id` | `TEXT PRIMARY KEY` | 切片 ID |
| `document_id` | `TEXT NOT NULL REFERENCES documents(id) ON DELETE CASCADE` | 所属文档 |
| `parent_section_id` | `TEXT` | 父章节 ID（构成层级树） |
| `ord` | `INTEGER NOT NULL` | 文档内严格顺序号（0..N） |
| `level` | `INTEGER NOT NULL DEFAULT 1` | 标题层级（0=前言，1..6=H1..H6） |
| `heading` | `TEXT NOT NULL` | 章节标题 |
| `slug` | `TEXT NOT NULL` | 锚点标识 |
| `summary` | `TEXT NOT NULL DEFAULT ''` | 章节前 180 字预览摘要 |
| `content_md` | `TEXT NOT NULL` | 本章完整 Markdown 内容（含图片相对路径重写为 `/v1/projects/:slug/blobs/...`） |
| `char_count` | `INTEGER NOT NULL DEFAULT 0` | 本章字数 |
| `tsv` | `TSVECTOR GENERATED ALWAYS AS (to_tsvector('simple', coalesce(heading,'') || ' ' || coalesce(content_md,''))) STORED` | 全文检索向量 |
| `updated_at` | `TIMESTAMPTZ NOT NULL DEFAULT NOW()` | 更新时间 |
| **索引** | `INDEX (document_id, ord)`；`GIN (tsv)` | 章节分页秒查 + 全文检索毫秒命中 |

#### 11. `document_assets`
| 列名 | 类型 | 说明 |
| --- | --- | --- |
| `id` | `TEXT PRIMARY KEY` | 资源 ID |
| `project_id` | `TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE` | 所属项目 |
| `document_id` | `TEXT REFERENCES documents(id) ON DELETE CASCADE` | 关联文档 |
| `rel_path` | `TEXT NOT NULL` | 原压缩包内相对路径 |
| `blob_key` | `TEXT NOT NULL` | `/data/moot/blobs` 相对落盘路径 |
| `mime_type` | `TEXT NOT NULL` | MIME 类型 |
| `byte_size` | `BIGINT NOT NULL DEFAULT 0` | 字节大小 |
| `created_at` | `TIMESTAMPTZ NOT NULL DEFAULT NOW()` | 创建时间 |

#### 12. `project_uploads`（统筹者模式通用大文件/压缩包摄入中心）
| 列名 | 类型 | 说明 |
| --- | --- | --- |
| `id` | `TEXT PRIMARY KEY` | 上传批次 ID（如 `upl-xxxx`） |
| `project_id` | `TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE` | 所属项目 |
| `uploaded_by` | `TEXT NOT NULL` | 上传成员 |
| `scope_node_id` | `TEXT` | 上传时所在空间节点 |
| `original_name` | `TEXT NOT NULL` | 原始文件名 |
| `mime_type` | `TEXT NOT NULL` | 文件类型 |
| `byte_size` | `BIGINT NOT NULL` | 文件体积 |
| `is_archive` | `BOOLEAN NOT NULL DEFAULT FALSE` | 是否压缩包（`.zip`） |
| `blob_root` | `TEXT NOT NULL` | 解压/落盘根目录（`/data/moot/blobs/...`） |
| `manifest` | `JSONB NOT NULL DEFAULT '[]'` | 文件清单 `[{relPath, byteSize, mimeType, isText, preview}]` |
| `summary` | `TEXT NOT NULL DEFAULT ''` | 自动生成的摄入摘要（直接喂给 Moot 统筹者） |
| `created_at` | `TIMESTAMPTZ NOT NULL DEFAULT NOW()` | 上传时间 |

---

### 域 D · 产研核心数据、通用分子记录与运行态域（7 张表）

#### 13. `project_architecture`（架构域、子模块、连线与契约）
| 列名 | 类型 | 说明 |
| --- | --- | --- |
| `project_id` | `TEXT PRIMARY KEY REFERENCES projects(id) ON DELETE CASCADE` | 所属项目 |
| `version` | `INTEGER NOT NULL DEFAULT 1` | 架构版本号 |
| `summary` | `TEXT NOT NULL DEFAULT ''` | 架构概述 |
| `domains` | `JSONB NOT NULL DEFAULT '[]'` | 领域与内部子模块拓扑 |
| `edges` | `JSONB NOT NULL DEFAULT '[]'` | 跨领域数据流与契约连线 |
| `contracts_md` | `TEXT NOT NULL DEFAULT ''` | 跨领域共享契约文档 |
| `updated_at` | `TIMESTAMPTZ NOT NULL DEFAULT NOW()` | 更新时间 |

#### 14. `tasks`（悬浮任务卡 + 路径冲突 GIN 索引）
| 列名 | 类型 | 说明 |
| --- | --- | --- |
| `id` | `TEXT NOT NULL` | 任务编号（如 `T-001`） |
| `project_id` | `TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE` | 所属项目 |
| `handwritten_summary` | `TEXT NOT NULL` | 一句话标题 |
| `assignee` | `TEXT NOT NULL` | 预期/当前负责人 |
| `status` | `TEXT NOT NULL` | `backlog` / `ready` / `in_progress` / `review_or_blocked` / `done` |
| `domain_id` | `TEXT NOT NULL DEFAULT ''` | 所属架构域 |
| `wave` | `INTEGER NOT NULL DEFAULT 1` | 并行波次 |
| `prd_refs` | `TEXT[] NOT NULL DEFAULT '{}'` | 关联 PRD 章节 |
| `depends_on` | `TEXT[] NOT NULL DEFAULT '{}'` | 前置依赖任务 |
| `blocks` | `TEXT[] NOT NULL DEFAULT '{}'` | 阻塞下游任务 |
| `owned_paths` | `TEXT[] NOT NULL DEFAULT '{}'` | 独占代码路径（建 `GIN` 索引，路径冲突雷达极速计算） |
| `shared_touchpoints` | `TEXT[] NOT NULL DEFAULT '{}'` | 共享热点文件（建 `GIN` 索引） |
| `out_of_scope` | `TEXT[] NOT NULL DEFAULT '{}'` | 明确禁改边界 |
| `contract_refs` | `TEXT[] NOT NULL DEFAULT '{}'` | 关联契约 |
| `body_md` | `TEXT NOT NULL DEFAULT ''` | 完整开工描述与验收标准 |
| `updated_at` | `TIMESTAMPTZ NOT NULL DEFAULT NOW()` | 更新时间 |
| **主键与索引** | `PRIMARY KEY (project_id, id)`；`GIN (owned_paths)`；`GIN (shared_touchpoints)` | |

#### 15. `mailbox_messages`（协作信箱）
| 列名 | 类型 | 说明 |
| --- | --- | --- |
| `id` | `TEXT PRIMARY KEY` | 信件 ID |
| `project_id` | `TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE` | 所属项目 |
| `recipient` | `TEXT NOT NULL` | 收件人（成员名或 `broadcast`） |
| `kind` | `TEXT NOT NULL` | `task_ready` / `contract_or_prd_delta` / `scope_conflict` / `handoff_note` / `system_welcome` |
| `title` | `TEXT NOT NULL` | 标题 |
| `summary` | `TEXT NOT NULL` | 摘要 |
| `body_md` | `TEXT NOT NULL` | 正文 |
| `related_task_ids` | `TEXT[] NOT NULL DEFAULT '{}'` | 关联任务 |
| `related_domain_ids` | `TEXT[] NOT NULL DEFAULT '{}'` | 关联领域 |
| `sender` | `TEXT NOT NULL DEFAULT 'Moot'` | 发件人 |
| `read_by` | `TEXT[] NOT NULL DEFAULT '{}'` | 已读成员列表 |
| `created_at` | `TIMESTAMPTZ NOT NULL DEFAULT NOW()` | 发送时间 |

#### 16. `node_records`（任意自定义分子组件的通用结构化业务表）
| 列名 | 类型 | 说明 |
| --- | --- | --- |
| `id` | `TEXT PRIMARY KEY` | 记录 ID（如 `rec-xxxx`） |
| `project_id` | `TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE` | 所属项目 |
| `node_id` | `TEXT NOT NULL` | 所属画布节点 ID |
| `parent_record_id` | `TEXT` | 可选父记录 ID（支持嵌套子项） |
| `record_kind` | `TEXT NOT NULL DEFAULT 'card'` | `card` / `metric` / `event` / `graph_node` / `graph_edge` / `kv` |
| `group_key` | `TEXT NOT NULL DEFAULT 'default'` | 分组键（如 `待检查`、`生产环境`、`P0风险`） |
| `title` | `TEXT NOT NULL` | 记录标题 |
| `status` | `TEXT NOT NULL DEFAULT 'open'` | 状态（由蓝图 `data_schema` 约束） |
| `owner_name` | `TEXT` | 负责人 |
| `summary` | `TEXT NOT NULL DEFAULT ''` | 简要说明 |
| `body_md` | `TEXT NOT NULL DEFAULT ''` | 详细正文 |
| `tags` | `TEXT[] NOT NULL DEFAULT '{}'` | 标签 |
| `payload` | `JSONB NOT NULL DEFAULT '{}'` | **按蓝图 `data_schema` 校验并填充的强语义自定义字段** |
| `ord` | `INTEGER NOT NULL DEFAULT 0` | 排序号 |
| `created_at` | `TIMESTAMPTZ NOT NULL DEFAULT NOW()` | 创建时间 |
| `updated_at` | `TIMESTAMPTZ NOT NULL DEFAULT NOW()` | 更新时间 |
| **索引** | `INDEX (project_id, node_id, record_kind, ord)`；`GIN (payload)` | 单节点毫秒级查询与 JSONB 字段检索 |

#### 辅助运行态与对话追踪表（`connector_snapshots` / `dag_snapshots` / `moot_conversation_traces` / `moot_jobs` / `moot_memory` / `moot_audit_logs`）
- `connector_snapshots (project_id, node_id, connector_type, payload JSONB, synced_at, status, error_message)` — 外部连接器实时同步缓存；
- **`dag_snapshots`（多层 DAG 不可变快照表，独立于当前生效表 `canvas_nodes` / `canvas_edges`）**：
  - `id TEXT PRIMARY KEY`、`project_id`、`phase ('before' | 'after' | 'manual')`、`dag_hash TEXT`（SHA-256）、`node_count`、`edge_count`、`topology_version`、`snapshot JSONB`（完整多层 DAG：`rootNodes`, `rootEdges`, `childNodes`, `childEdges`, `nodeRecordCounts`）、`created_at`；
- **`moot_conversation_traces`（完整对话执行 Trace 表，用于效果优化与问题追踪）**：
  - `id TEXT PRIMARY KEY`、`job_id`、`project_id`、`project_slug`、`session_id`、`actor_id`、`actor_name`；
  - 画布上下文：`canvas_kind`、`canvas_node_id`、`canvas_title`、`canvas_depth`、`breadcrumb TEXT[]`、`focus_context JSONB`；
  - 输入与执行：`user_input`、`decorated_prompt`、`model_label`、`status ('running'|'completed'|'error')`、`assistant_output`、`error_message`；
  - 工具与越界追踪：`tool_calls JSONB`（含每次调用参数、耗时、返回摘要与错误态）、`blocked_calls JSONB`（护栏拦截记录）、`mutated_boards TEXT[]`、`mutated_entity_ids TEXT[]`；
  - 前后快照关联：`before_dag_snapshot_id REFERENCES dag_snapshots(id)`、`after_dag_snapshot_id REFERENCES dag_snapshots(id)`、`dag_changed BOOLEAN`、`dag_diff JSONB`（新增/删除/变更节点与连线自动 Diff）；
  - 耗时：`started_at`、`finished_at`、`duration_ms`；
- `moot_jobs (id, project_id, target_key, scope, status, summary, actor, started_at, finished_at)` — 非阻塞并发流光任务持久化；
- `moot_memory (project_id, soul_md, memory_md, updated_at)` — 项目级 Moot 记忆；
- `moot_audit_logs (id, project_id, actor, tool, summary, boards_affected[], payload JSONB, created_at)` — 变更审计轨迹。

#### 17. `moot_locks`（多人公共看板分布式排他锁表）
| 列名 | 类型 | 说明 |
| --- | --- | --- |
| `resource_key` | `TEXT PRIMARY KEY` | 规范化资源锁键（如 `project:<slug>:global`、`project:<slug>:dag:<scope>`、`project:<slug>:task:<TASK_ID>`、`project:<slug>:architecture`、`project:<slug>:document:<nodeId>`、`project:<slug>:mailbox`） |
| `project_id` | `TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE` | 所属项目 ID |
| `holder_user_id` | `TEXT NOT NULL` | 当前持锁用户 ID |
| `holder_name` | `TEXT NOT NULL` | 当前持锁成员显示名（用于冲突返回与看板提示） |
| `holder_source` | `TEXT NOT NULL DEFAULT 'web'` | 持锁来源：`web` / `mcp` / `moot` |
| `lease_token` | `TEXT NOT NULL` | 租约令牌（显式多步租约前缀 `lease_`；单次写操作短时互斥前缀 `ephem_`） |
| `reason` | `TEXT NOT NULL DEFAULT ''` | 锁定原因说明 |
| `acquired_at` | `TIMESTAMPTZ NOT NULL DEFAULT NOW()` | 获取时间 |
| `expires_at` | `TIMESTAMPTZ NOT NULL` | 租约自动过期时间（所有抢锁/写操作前先原子清理 `expires_at <= NOW()`，杜绝死锁） |
| **索引** | `INDEX idx_moot_locks_proj_exp (project_id, expires_at)` | 快速查询项目活跃锁与回收过期租约 |
