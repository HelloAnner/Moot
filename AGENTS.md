# Moot

- `origin` is `LevyXie/Moot`, `upstream` is `HelloAnner/Moot`. Branch from `main`.
- `workspace/backend/` contains the API, models, migrations and Python tests. `workspace/frontend/` contains the web app and Vitest tests. `packages/agent-connector/` contains the local agent CLI.
- Keep personal provider credentials and execution on the member's device. Moot coordinates and records decisions. External actions run locally after the member confirms them.

## Local development

- Follow [workspace/README.md](workspace/README.md) for the local Docker Compose setup and account configuration.
- In `workspace/backend`, install `requirements.txt`, `pytest`, `pytest-asyncio`, `pytest-aiohttp` and `pytest-mock`, then run `python -m pytest -q`.
- In `workspace/frontend`, run `npm ci`, `npx next typegen`, `npx tsc --noEmit` and `npm test`.
- In `packages/agent-connector`, run `npm ci` and `npm test`.
- Enable local accounts with `LOCAL_AUTH=1` on the backend and `NEXT_PUBLIC_AUTH_MODE=local` at frontend build time. Set `WORKSPACE_SESSION_SECRET` and `FRONTEND_BASE_URL`. After building the database, run `python -m app.scripts.local_auth bootstrap --email owner@example.com --create-workspace Moot` on the server.

## Commits and pull requests

Use a feature branch and keep one coherent change per commit. Push to the fork and open a PR against the upstream `main` when authorized. Omit commit attribution trailers pending Levy's confirmation of the attribution convention.
