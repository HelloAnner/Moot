# Moot

- `origin` is `LevyXie/Moot`, `upstream` is `HelloAnner/Moot`. Branch from `main`.
- `workspace/backend/` contains the API, models, migrations and Python tests. `workspace/frontend/` contains the web app and Vitest tests. `packages/agent-connector/` contains the local agent CLI.
- Keep personal provider credentials and execution on the member's device. Moot coordinates and records decisions. External actions run locally after the member confirms them.

## Local development

- Follow [workspace/README.md](workspace/README.md) for database and account configuration.
- In `workspace/backend`, install `requirements.txt`, `pytest`, `pytest-asyncio`, `pytest-aiohttp` and `pytest-mock`.
- Run `npm ci` in `workspace/frontend` and `packages/agent-connector`. For frontend type checking, run `npx next typegen` followed by `npx tsc --noEmit`.
- Moot uses local accounts. Set `WORKSPACE_SESSION_SECRET` and `FRONTEND_BASE_URL`. After building the database, run `python -m app.scripts.local_auth bootstrap --email owner@example.com --create-workspace Moot` on the server.

## 低负载验证约定

- 本地只跑改动涉及的测试文件或用例，例如 `pytest tests/test_x.py`、`npx vitest run <file>` 或 `node --test test/<file>`。全量测试交给 CI。
- 确需在本地跑全量时，各套检查依次执行。pytest 最多用 `-n 3`，Vitest 用 `--maxWorkers=50%`，connector 用 `node --test --test-concurrency=4`。类型检查单独运行。
- 端到端验证默认在本机运行 uvicorn、`next dev` 和本地 PostgreSQL。只有发版前，或改动 Dockerfile、Compose 配置、nginx 配置时，才用 Docker Compose 构建验证。
- 修复小问题后只重跑失败的文件或用例。
- 直接等测试命令退出，退出后再读结果，避免反复用 `tail` 轮询日志。

## Commits and pull requests

- Use a feature branch and keep one coherent change per commit.
- **每一次功能改动、重构或 Bug 修复完成后，必须及时 `git commit` 并 `git push` 到远端分支（`origin`）**，保持粒度清晰，方便随时按提交记录回溯整个开发演进过程。
- **Worktree 开发与合入 `main` 规范**：Worker 可在独立 git worktree 中开发，但任务完成后必须**及时将改动干净合并到 `main` 分支并 `git push origin main`**（禁止 force push）。
- Open a PR against the upstream `main` when authorized. Omit commit attribution trailers pending Levy's confirmation of the attribution convention.

## 文档维护与编号约定

- **`docs/design/design.md` 仅用于沉淀核心设计哲学与顶层演进原则**：只有当产品的核心范式、美学哲学或两阶段战略定位发生演进时，才更新 `docs/design/design.md`；不要把表结构、接口清单、实现细节堆进 `design.md`。
- **`docs/00-vertical-scenario-roadmap.md` 为 Phase 1 主线蓝图**：固化“可视化空间画布底线 + 单一产研垂直场景深度定制做到每天可用 + Phase 1/2 冻结边界与回归门槛”，排在 `docs/` 最前面，Phase 1 迭代前必读并随产研主线同步更新。
- **Phase 1 活跃工程与技术规格按两位数字编号写在 `docs/` 目录下**：数据库表结构、智能体工具与文件摄入等具体工程文档统一维护在 `docs/` 下（如 `docs/01-database-schema.md`、`docs/03-moot-orchestrator-and-ingestion.md`），并在文档顶部清晰标注 Phase 1 活跃范围与 Phase 2 预留边界，随代码迭代同步更新。
- **`docs/99-future-general-platform/` 为最底层远期通用底座冻结参考区**：以 `99-` 前缀固定排在 `docs/` 最底部，存放远期终局立意（`docs/99-future-general-platform/README.md`）及自由组件沙箱引擎规格（`docs/99-future-general-platform/02-component-engine-and-contracts.md`）；Phase 1 期间只读冻结、不投入扩展开发，待垂直场景达成回归门槛后再解冻演进。

## 个人开发偏好（Local Overrides）

个人本地开发与验收偏好记录在仓库根目录的 `AGENTS_local.md`（已加入 `.gitignore`，不提交至远端仓库）。开始或收尾开发任务前，请优先读取并遵守 `AGENTS_local.md` 中的约定。
