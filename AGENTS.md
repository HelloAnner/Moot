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

Use a feature branch and keep one coherent change per commit. Push to the fork and open a PR against the upstream `main` when authorized. Omit commit attribution trailers pending Levy's confirmation of the attribution convention.
