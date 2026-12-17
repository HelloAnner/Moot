# 04 · PR 合并态轻量 E2E 自动化门禁（Eval Gate）工程规格

> **适用范围（Phase 1 产研闭环）**：面向企业级 Agent 应用（首站 `fx-agent`）的 PR 变更拦截、合并态轻量 E2E 执行与 Moot `代码交付` 空间化门禁联动。严守「零重环境（不每 PR 起 Docker/K8s 全套中间件）+ 真实合并态代码 + 逐 Case 流式可视化」原则。

---

## 1. 核心架构与数据流

```text
Bitbucket Server (code.fineres.com)
  │ 1) Webhook (pr:opened / pr:from_ref_updated) 或 同步变更感知
  ▼
Moot Server (PostgreSQL 17: pr_eval_runs / pr_eval_cases / pr_eval_steps)
  │ 2) FOR UPDATE SKIP LOCKED 派单 + 服务端解析 Git Bearer 凭证
  ▼
moot-eval-runner (独立容器 · node:22-bookworm-slim)
  │ 3) 常驻 --bare 镜像 fetch refs/pull-requests/<id>/from + refs/heads/<target>
  │ 4) 临时 git worktree 真实执行 git merge --no-ff 合成 PR 合并态代码
  │ 5) 复用共享 PNPM_STORE_DIR 秒级安装依赖 + tsc -b 编译
  │ 6) 执行 repo 内置 `pnpm eval:e2e --reporter ndjson` 或自适应 E2E 套件，逐条回推事件
  ▼
Moot Server ──▶ SseHub (eval_run_updated / eval_case_updated / eval_step_appended)
  │                                  │
  ▼                                  ▼
Bitbucket Build Status 回写     Moot 代码交付空间：PR 节点 ──▶ Eval Gate 节点 ──▶ 实时 Case 剧场
```

## 2. 数据库表结构（PostgreSQL 17）

- `pr_eval_runs`：记录每次 PR 评测运行（`pr_id`, `source_commit`, `target_commit`, `merge_commit`, `trigger_source`, `tier_mode`, `status`, `phase_message`, `changed_files`, `summary`, `bitbucket_status_synced`）。同一 PR 产生新运行自动将旧在途任务置为 `superseded`。
- `pr_eval_cases`：记录每个评测 Case 的状态机（`queued -> running -> passed | failed | skipped`）、命中原因（`match_reason`）、断言列表（`assertions`）、耗时与指标。
- `pr_eval_steps`：按序记录每个 Case 内部的实时执行步进（`merge` / `command` / `tool_call` / `assertion` / `error`），驱动 L2 剧场右侧轨迹显微镜。

## 3. 接口与 NDJSON 实时契约

- **前端空间接口**：
  - `GET /v1/projects/:slug/evals/nodes/:nodeId/runs`：获取各 PR 最新评测摘要（含内联 Case 列表）与 Runner 在线状态。
  - `GET /v1/projects/:slug/evals/runs/:runId`：获取单次运行完整 Case、步进轨迹与同 PR 历史运行记录。
  - `POST /v1/projects/:slug/evals/nodes/:nodeId/prs/:prId/run`：手动触发单条 PR 合并态 E2E（支持 `tierMode: "diff" | "full"`）。
  - `POST /v1/projects/:slug/evals/runs/:runId/cancel`：中止在途评测。
- **Webhook 自动拦截**：`POST /v1/webhooks/bitbucket/:slug/:nodeId`（支持 `pr:opened` / `pr:from_ref_updated` / `pr:modified` 与可选 HMAC 验签）。
- **Runner 内部协议**（`Authorization: Bearer <MOOT_EVAL_RUNNER_SECRET>`）：
  - `POST /v1/eval-runner/heartbeat`
  - `POST /v1/eval-runner/claim`
  - `POST /v1/eval-runner/runs/:runId/events`（接收 `run_phase` / `suite_start` / `case_start` / `case_step` / `case_end` / `suite_end` / `run_error`）。

## 4. 空间化 UI 形态

- **L1（`代码交付` · `SpatialBitbucketSpace`）**：默认「PR 交付流」模式中，每条 PR 是一张克制的悬浮白纸节点，右侧经动态贝塞尔光路直连其专属 **E2E 自动化测试节点**（显示实时流光环、进度、微缩 Case 状态点阵列与一键运行/重跑操作）。
- **L2（点击自动化测试节点 · `SpatialEvalRunTheater`）**：双栏实时评测剧场——左侧为实时跳动的 Case 执行流，右侧为选中 Case 的轨迹与断言明细，支持一键呼出底部 `SpatialMootDock` 进行失败根因分析。
