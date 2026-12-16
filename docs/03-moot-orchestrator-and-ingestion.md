# 03 · 双态 Moot 智能体工具链与大文件摄入规范

> 本文档定义 Moot 的双模式工具集、统筹者模式大文件/压缩包流式摄入流程，以及超长文档按章节切片的按需读写机制。

> [!NOTE]
> **Phase 1 垂直主线 vs Phase 2 通用底座能力边界**（详见 [00-vertical-scenario-roadmap.md](./00-vertical-scenario-roadmap.md)）：
> - **Phase 1 活跃主线能力**：项目空间大文件/压缩包流式摄入（实际路由 `POST /v1/projects/:slug/upload`、`GET /v1/projects/:slug/uploads`）、超长文档切片阅读接口，以及统筹者 Moot 的产研垂直工具（`list_project_uploads` / `read_upload_file`、`get_document_outline` / `read_document_section` / `search_document_sections` / `upsert_document_section` / `read_prd` / `save_prd`、`read_architecture` / `save_architecture` / `upsert_domain` / `save_domain_detail` / `upsert_edge` / `remove_domain`、`read_contracts` / `save_contracts`、`list_tasks` / `read_task` / `create_task_memo` / `update_task_memo` / `transition_task_status` / `delete_task_memo` / `detect_scope_conflicts`、`list_mailbox` / `send_mailbox_letter`、`sync_connector_node`、`undo_last_mutation`、`read_memory` / `append_memory`）。
> - **Phase 2 通用底座预留能力（保留实现，Phase 1 冻结扩展）**：下方第 1 节「全局配置模式（装配师 Moot）」全部工具（`update_visual_space_config`、`upsert_connector_config`、`upsert_component_blueprint`、`delete_component_blueprint`），以及统筹者中面向任意自定义分子节点与多层自由子 DAG 的工具（`upsert_node_record`、`batch_upsert_node_records`、`delete_node_record`、`mutate_molecule_node_data`、`apply_blueprint_to_current_canvas`、`upsert_dag_child_node`、`upsert_dag_child_edge`、`remove_dag_child_node`）；拓扑工具（`upsert_flow_node` 等）在 Phase 1 仅用于按需挂载/配置 Bitbucket 仓库节点，不再自由生成未定制分子节点。相关远期架构见 [99-future-general-platform/README.md](./99-future-general-platform/README.md)。

---

## 1. 全局配置模式（装配师 Moot）工具集

仅超级管理员可用，按左侧 3 个配置入口自动绑定上下文：

| 入口域 | 核心 Tool | 职责 |
| --- | --- | --- |
| **视觉空间 (`visual-space`)** | `get_visual_space_config`、`update_visual_space_config` | 通过对话调整全站 *Swan Song* 视觉令牌、微点阵、阴影与美学母版，实时生效 |
| **连接器 (`connectors`)** | `list_connectors`、`upsert_connector_config` | 查看外部连接器生态契约、配置全局默认连接参数与样例数据 |
| **组件蓝图管理 (`blueprints`)** | `list_connectors`、`list_component_blueprints`、`upsert_component_blueprint`、`delete_component_blueprint` | 按自然语言画面描述，自由生成 `surface_code` + `interior_code` 受控 JSX、定义 PostgreSQL `data_schema` 与 `filling_instructions`、生成真实 `preview_mock` 并落库 |

---

## 2. 项目空间模式（统筹者 Moot）大文件摄入与工具集

### 2.1 通用大文件与压缩包流式摄入（`POST /v1/projects/:slug/uploads`）

- 在项目空间任意层级的底部输入框，用户均可拖拽或点击曲别针上传任意大文件（`.zip`、`.md`、`.txt`、`.json`、`.yaml`、`.csv`、`.png`、`.svg`、`.pdf` 等，支持 **600MB+**）：
  1. **磁盘流式接收**：`multer` 磁盘存储直落临时区，恒定低内存占用。
  2. **流式压缩包解压**：若为 `.zip`，使用纯 Node `yauzl` 逐项流式解压至 `/data/moot/data/blobs/<slug>/<uploadId>/`（严格防 Zip-Slip 路径穿越）。
  3. **自动分层切片**：若包含主 Markdown 文档（且上传发生在 PRD 节点或文档节点，或压缩包含长篇 `.md`），自动按 `#` ~ `######` 标题树切片写入 PostgreSQL `documents` + `document_sections` + `document_assets`，并将图片相对路径重写为 `/v1/projects/:slug/blobs/...`。
  4. **生成摄入清单交付 Moot**：全部文件清单、体积、文本前瞻与已切分章节目录写入 `project_uploads`，同时附带用户指令自动交给后台统筹者 Moot 异步执行。

### 2.2 统筹者核心工具集（全部原子写入 PostgreSQL）

| 能力域 | 核心 Tool | 关键特性 |
| --- | --- | --- |
| **摄入文件读取** | `list_project_uploads`、`read_upload_file` | 按文件路径与字符区间按需读取解压包内任意文件，绝不爆上下文 |
| **超长文档切片读写** | `get_document_outline`、`read_document_section`、`search_document_sections`、`upsert_document_section` | 目录先导 + 单章局部读写 + PostgreSQL `tsvector` 全文秒搜 |
| **蓝图与拓扑统筹** | `list_component_blueprints`（含完整 `data_schema` 与 `filling_instructions`）、`read_canvas_topology`、`upsert_flow_node`、`remove_flow_node`、`upsert_flow_edge`、`remove_flow_edge` | 理解问题后选型合适蓝图，按其数据契约动态组装画布节点与流向线，并做坐标自动防重叠避让 |
| **通用分子填数** | `list_node_records`、`upsert_node_record`、`batch_upsert_node_records`、`delete_node_record` | **按目标节点蓝图的 `data_schema` 严格校验字段并原子落盘 PostgreSQL `node_records`** |
| **核心产研协作** | `save_architecture`、`save_domain_detail`、`save_contracts`、`upsert_task`、`send_mailbox_message`、`sync_connector_node` | 架构领域细化、任务卡拆解（含 `GIN` 路径冲突自动检测）、信箱定向协调、Bitbucket/Webhook 外部同步 |

---

## 3. 高性能超长文档阅读接口

- `GET /v1/projects/:slug/documents/:nodeId/outline` — 返回轻量文档元信息与完整目录树 `toc`（毫秒级）。
- `GET /v1/projects/:slug/documents/:nodeId/sections?offset=0&limit=12` — 分页流式拉取章节正文。
- `GET /v1/projects/:slug/documents/:nodeId/sections/:sectionId` — 单章精准直达。
- `GET /v1/projects/:slug/documents/:nodeId/search?q=...` — PostgreSQL `GIN(tsv)` 全文检索并返回命中章节与高亮摘录。
