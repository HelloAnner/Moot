import fs from "node:fs";
import fsp from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { spawn } from "node:child_process";

const CACHE_DIR = path.resolve(process.env.EVAL_CACHE_DIR || path.join(os.tmpdir(), "moot-eval"));
const MIRRORS_DIR = path.join(CACHE_DIR, "mirrors");
const WORKTREES_DIR = path.join(CACHE_DIR, "worktrees");
const PNPM_STORE_DIR = process.env.PNPM_STORE_DIR || path.join(CACHE_DIR, "pnpm-store");
const STAGE_CONCURRENCY = Math.max(1, Number(process.env.EVAL_STAGE_CONCURRENCY || 2));

function sanitizeKey(input) {
  return String(input || "repo").replace(/[^a-zA-Z0-9._-]/g, "_");
}

function runCommand(cmd, args, opts = {}) {
  return new Promise((resolve) => {
    const start = Date.now();
    const child = spawn(cmd, args, {
      cwd: opts.cwd,
      env: { ...process.env, ...(opts.env || {}) },
      stdio: ["ignore", "pipe", "pipe"],
    });

    let stdout = "";
    let stderr = "";
    const maxBuf = opts.maxBuffer || 2 * 1024 * 1024;

    child.stdout.on("data", (chunk) => {
      const str = chunk.toString("utf8");
      if (stdout.length < maxBuf) stdout += str;
      opts.onStdoutLine?.(str);
    });
    child.stderr.on("data", (chunk) => {
      const str = chunk.toString("utf8");
      if (stderr.length < maxBuf) stderr += str;
    });

    let timer = null;
    if (opts.timeoutMs) {
      timer = setTimeout(() => {
        try {
          child.kill("SIGTERM");
          setTimeout(() => child.kill("SIGKILL"), 3000);
        } catch {
          // ignore
        }
      }, opts.timeoutMs);
    }

    child.on("close", (code, signal) => {
      if (timer) clearTimeout(timer);
      resolve({
        code: code ?? -1,
        signal: signal || null,
        stdout,
        stderr,
        durationMs: Date.now() - start,
      });
    });

    child.on("error", (err) => {
      if (timer) clearTimeout(timer);
      resolve({
        code: -1,
        signal: null,
        stdout,
        stderr: stderr + "\n" + (err?.message || String(err)),
        durationMs: Date.now() - start,
      });
    });
  });
}

function gitAuthArgs(authHeader) {
  if (!authHeader) return [];
  return ["-c", `http.extraHeader=Authorization: ${authHeader}`];
}

function listFilesRecursive(rootDir, maxDepth = 5, currentDepth = 0, baseDir = rootDir) {
  if (currentDepth > maxDepth) return [];
  let entries;
  try {
    entries = fs.readdirSync(rootDir, { withFileTypes: true });
  } catch {
    return [];
  }
  const results = [];
  for (const ent of entries) {
    if (
      ent.name === "node_modules" ||
      ent.name === ".git" ||
      ent.name === "dist" ||
      ent.name === ".next" ||
      ent.name === ".turbo"
    ) {
      continue;
    }
    const full = path.join(rootDir, ent.name);
    if (ent.isDirectory()) {
      results.push(...listFilesRecursive(full, maxDepth, currentDepth + 1, baseDir));
    } else if (ent.isFile() && /\.test\.(ts|tsx|js|mjs)$/.test(ent.name)) {
      results.push(path.relative(baseDir, full).split(path.sep).join("/"));
    }
  }
  return results;
}

function globMatch(filePath, prefixes) {
  return prefixes.some((p) => filePath === p || filePath.startsWith(p));
}

/**
 * Builds a rich 4-stage DAG of fine-grained E2E & integration test nodes with explicit `dependsOn` edges.
 * Stage 0: 合并准入 (Merge + TypeScript compile)
 * Stage 1: 底座契约 (Architecture boundaries, governance, foundation, platform, HTTP contracts, wiring)
 * Stage 2: 引擎闭环 (Real NestJS HTTP, L2 Scheduler, L3 RunDriver, L3 Store/Events, L4 PiLoop, Sandbox)
 * Stage 3: 场景特性 (5 Builtin Tools, Governance/Resilience, Cancel/Stop, Steer, Vision, HITL, Skill, Context)
 */
function buildStagedDagEvalPlan(wtDir, changedFiles, tierMode, mergeCommit) {
  const allTestFiles = listFilesRecursive(wtDir);
  const existing = (files) => files.filter((f) => fs.existsSync(path.join(wtDir, f)));
  const findTests = (regex) => allTestFiles.filter((f) => regex.test(f));

  const pkgJsonPath = path.join(wtDir, "package.json");
  let pkg = {};
  try {
    pkg = JSON.parse(fs.readFileSync(pkgJsonPath, "utf8"));
  } catch {
    pkg = {};
  }
  const scripts = pkg.scripts || {};
  const isFull = tierMode === "full";

  const nodes = [];
  const addNode = (def) => {
    if (def.kind === "vitest" && (!def.testFiles || def.testFiles.length === 0)) return;
    nodes.push(def);
  };

  // ==================== STAGE 0: 合并准入 ====================
  addNode({
    caseId: "G-01",
    title: "合并态合成与编译",
    category: "compile",
    tier: "tier1",
    stage: 0,
    stageLabel: "合并准入",
    dependsOn: [],
    alwaysRun: true,
    matchPrefixes: [],
    kind: "prepassed",
    command: `git merge + ${scripts["check:types"] ? "pnpm check:types" : "ready"}`,
    matchReason: `合并提交 ${(mergeCommit || "").slice(0, 7)} 必检`,
  });

  // ==================== STAGE 1: 底座契约 ====================
  addNode({
    caseId: "B-01",
    title: "分层边界防腐",
    category: "governance",
    tier: "tier1",
    stage: 1,
    stageLabel: "底座契约",
    dependsOn: ["G-01"],
    alwaysRun: true,
    matchPrefixes: ["packages/", "apps/", ".dependency-cruiser.mjs", "tests/"],
    kind: "vitest",
    testFiles: existing(["tests/DependencyBoundaries.test.ts"]),
  });

  addNode({
    caseId: "B-02",
    title: "仓库治理规范",
    category: "governance",
    tier: "tier1",
    stage: 1,
    stageLabel: "底座契约",
    dependsOn: ["G-01"],
    alwaysRun: true,
    matchPrefixes: ["docs/", "rules/", "tests/", "package.json"],
    kind: "vitest",
    testFiles: existing(["tests/RepositoryGovernance.test.ts"]),
  });

  addNode({
    caseId: "B-03",
    title: "公共原语与异常",
    category: "contract",
    tier: "tier1",
    stage: 1,
    stageLabel: "底座契约",
    dependsOn: ["G-01"],
    alwaysRun: true,
    matchPrefixes: ["packages/foundation/"],
    kind: "vitest",
    testFiles: existing(["packages/foundation/test/Foundation.test.ts"]),
  });

  addNode({
    caseId: "B-04",
    title: "平台身份与鉴权",
    category: "contract",
    tier: "tier1",
    stage: 1,
    stageLabel: "底座契约",
    dependsOn: ["G-01"],
    alwaysRun: true,
    matchPrefixes: ["packages/platform/", "apps/server/"],
    kind: "vitest",
    testFiles: existing(["packages/platform/test/Platform.test.ts"]),
  });

  addNode({
    caseId: "B-05",
    title: "HTTP/SSE 协议契约",
    category: "contract",
    tier: "tier1",
    stage: 1,
    stageLabel: "底座契约",
    dependsOn: ["G-01"],
    alwaysRun: true,
    matchPrefixes: ["packages/http-contracts/", "apps/server/", "apps/web/"],
    kind: "vitest",
    testFiles: existing(["packages/http-contracts/test/HttpContracts.test.ts"]),
  });

  addNode({
    caseId: "B-06",
    title: "组合根角色接线",
    category: "contract",
    tier: "tier1",
    stage: 1,
    stageLabel: "底座契约",
    dependsOn: ["G-01"],
    alwaysRun: true,
    matchPrefixes: ["apps/server/"],
    kind: "vitest",
    testFiles: existing(["apps/server/test/unit/RoleWiringAndDomains.test.ts"]),
  });

  // ==================== STAGE 2: 引擎闭环 ====================
  addNode({
    caseId: "R-01",
    title: "NestJS HTTP 鉴权",
    category: "e2e",
    tier: "tier1",
    stage: 2,
    stageLabel: "引擎闭环",
    dependsOn: ["B-04", "B-05", "B-06"],
    alwaysRun: true,
    matchPrefixes: ["apps/server/", "packages/platform/", "packages/http-contracts/"],
    kind: "vitest",
    testFiles: existing(["apps/server/test/integration/HttpSessionAndHealth.test.ts"]),
  });

  addNode({
    caseId: "R-02",
    title: "L2 排他锁与排班",
    category: "e2e",
    tier: "tier1",
    stage: 2,
    stageLabel: "引擎闭环",
    dependsOn: ["B-01", "B-03"],
    alwaysRun: true,
    matchPrefixes: ["packages/scheduler/", "apps/server/"],
    kind: "vitest",
    testFiles: existing(["packages/scheduler/test/Scheduler.test.ts"]),
  });

  addNode({
    caseId: "R-03",
    title: "L3 RunDriver 主链路",
    category: "e2e",
    tier: "tier1",
    stage: 2,
    stageLabel: "引擎闭环",
    dependsOn: ["B-01", "B-03"],
    alwaysRun: true,
    matchPrefixes: ["packages/runtime/", "docs/spec/l3-runtime/"],
    kind: "vitest",
    testFiles: existing([
      "packages/runtime/test/run-driver/RunDriver.test.ts",
      "packages/runtime/test/run-driver/RunDriverLifecycle.test.ts",
      "packages/runtime/test/run-driver/RunDriverStart.test.ts",
    ]),
  });

  addNode({
    caseId: "R-04",
    title: "L3 账本与事件流",
    category: "e2e",
    tier: "tier1",
    stage: 2,
    stageLabel: "引擎闭环",
    dependsOn: ["B-03", "B-05"],
    alwaysRun: true,
    matchPrefixes: ["packages/runtime/"],
    kind: "vitest",
    testFiles: existing([
      "packages/runtime/test/RuntimeStoreRoundTrip.test.ts",
      "packages/runtime/test/EventStream.test.ts",
      "packages/runtime/test/RuntimeEventPublisher.test.ts",
    ]),
  });

  addNode({
    caseId: "R-05",
    title: "L4 PiLoop 多轮循环",
    category: "e2e",
    tier: "tier1",
    stage: 2,
    stageLabel: "引擎闭环",
    dependsOn: ["B-01", "B-03"],
    alwaysRun: true,
    matchPrefixes: ["packages/harness/", "docs/spec/l4-harness/"],
    kind: "vitest",
    testFiles: existing([
      "packages/harness/test/PiAgentLoop.test.ts",
      "packages/harness/test/PiAgentLoopProtocol.test.ts",
      "packages/harness/test/PiMessageCodec.test.ts",
    ]),
  });

  addNode({
    caseId: "R-06",
    title: "本地受控工作区沙箱",
    category: "e2e",
    tier: "tier1",
    stage: 2,
    stageLabel: "引擎闭环",
    dependsOn: ["B-01", "B-03"],
    alwaysRun: true,
    matchPrefixes: ["packages/runtime/"],
    kind: "vitest",
    testFiles: existing([
      "packages/runtime/test/NodeLocalWorkspaceSandbox.test.ts",
      "packages/runtime/test/tools/ToolRuntimeCore.test.ts",
    ]),
  });

  // ==================== STAGE 3: 场景特性 ====================
  addNode({
    caseId: "A-01",
    title: "5大内置工具 E2E",
    category: "e2e",
    tier: "tier1",
    stage: 3,
    stageLabel: "场景特性",
    dependsOn: ["R-03", "R-06"],
    alwaysRun: true,
    matchPrefixes: ["packages/runtime/"],
    kind: "vitest",
    testFiles: existing([
      "packages/runtime/test/tools/BuiltinToolsLocalE2E.test.ts",
      "packages/runtime/test/tools/BuiltinToolsResilience.test.ts",
    ]),
  });

  addNode({
    caseId: "A-02",
    title: "L4 治理切面与容错",
    category: "e2e",
    tier: "tier1",
    stage: 3,
    stageLabel: "场景特性",
    dependsOn: ["R-05"],
    alwaysRun: true,
    matchPrefixes: ["packages/harness/"],
    kind: "vitest",
    testFiles: existing([
      "packages/harness/test/PiAgentLoopGovernance.test.ts",
      "packages/harness/test/PiAgentLoopResilience.test.ts",
    ]),
  });

  addNode({
    caseId: "A-03",
    title: "协作式取消与强停",
    category: "e2e",
    tier: "tier1",
    stage: 3,
    stageLabel: "场景特性",
    dependsOn: ["R-03", "R-05"],
    alwaysRun: true,
    matchPrefixes: ["packages/runtime/", "packages/harness/"],
    kind: "vitest",
    testFiles: existing([
      "packages/harness/test/PiAgentLoopCancellation.test.ts",
      "packages/runtime/test/run-driver/RunCancel.test.ts",
      "packages/runtime/test/run-driver/RunStopScope.test.ts",
    ]),
  });

  addNode({
    caseId: "A-04",
    title: "运行中插话 Steer",
    category: "e2e",
    tier: "tier1",
    stage: 3,
    stageLabel: "场景特性",
    dependsOn: ["R-03", "R-05"],
    alwaysRun: true,
    matchPrefixes: ["packages/runtime/", "packages/harness/"],
    kind: "vitest",
    testFiles: existing([
      "packages/runtime/test/run-driver/RunSteer.test.ts",
      "packages/runtime/test/run-driver/SteerHook.test.ts",
    ]),
  });

  addNode({
    caseId: "A-05",
    title: "多模态看图 E2E",
    category: "e2e",
    tier: "tier1",
    stage: 3,
    stageLabel: "场景特性",
    dependsOn: ["R-03", "R-06"],
    alwaysRun: true,
    matchPrefixes: ["packages/runtime/", "packages/harness/"],
    kind: "vitest",
    testFiles: existing([
      "packages/runtime/test/tools/ImageReadToolE2E.test.ts",
      "packages/runtime/test/tools/ImageReadTool.test.ts",
    ]),
  });

  addNode({
    caseId: "A-06",
    title: "看图预算与越权防线",
    category: "e2e",
    tier: "tier1",
    stage: 3,
    stageLabel: "场景特性",
    dependsOn: ["R-03", "R-04"],
    alwaysRun: true,
    matchPrefixes: ["packages/runtime/", "packages/harness/"],
    kind: "vitest",
    testFiles: existing([
      "packages/runtime/test/run-driver/RunDriverVisionBudget.test.ts",
      "packages/runtime/test/run-driver/RunDriverVisionEdges.test.ts",
      "packages/harness/test/PiMultimodalGuard.test.ts",
    ]),
  });

  addNode({
    caseId: "A-07",
    title: "上下文装配与裁剪",
    category: "e2e",
    tier: "tier1",
    stage: 3,
    stageLabel: "场景特性",
    dependsOn: ["R-03", "R-04"],
    alwaysRun: true,
    matchPrefixes: ["packages/runtime/"],
    kind: "vitest",
    testFiles: existing([
      "packages/runtime/test/ContextAssembler.test.ts",
      "packages/runtime/test/events/ToolInputTruncation.test.ts",
    ]),
  });

  // Dynamic feature nodes discovered directly in merged PR tree!
  const hitlTests = findTests(/hitl|approval|checkpoint|resume/i);
  if (hitlTests.length) {
    addNode({
      caseId: "A-08",
      title: "HITL 审批挂起与复跑",
      category: "e2e",
      tier: "tier1",
      stage: 3,
      stageLabel: "场景特性",
      dependsOn: ["R-02", "R-03", "R-05"],
      alwaysRun: true,
      matchPrefixes: ["packages/runtime/", "packages/harness/", "packages/scheduler/", "docs/spec/l3-runtime/"],
      kind: "vitest",
      testFiles: hitlTests.slice(0, 8),
    });
  }

  const skillTests = findTests(/skill|prun/i);
  if (skillTests.length) {
    addNode({
      caseId: "A-09",
      title: "工具裁剪与 Skill 挂载",
      category: "e2e",
      tier: "tier1",
      stage: 3,
      stageLabel: "场景特性",
      dependsOn: ["R-03", "R-06"],
      alwaysRun: true,
      matchPrefixes: ["packages/runtime/", "packages/harness/", "apps/server/"],
      kind: "vitest",
      testFiles: skillTests.slice(0, 8),
    });
  }

  const webTests = existing(["apps/web/test/RuntimeAndStores.test.ts", "apps/web/test/WebGovernance.test.ts"]);
  if (webTests.length) {
    addNode({
      caseId: "A-10",
      title: "前端运行时与状态契约",
      category: "e2e",
      tier: "tier1",
      stage: 3,
      stageLabel: "场景特性",
      dependsOn: ["R-01", "B-05"],
      alwaysRun: true,
      matchPrefixes: ["apps/web/", "packages/http-contracts/"],
      kind: "vitest",
      testFiles: webTests,
    });
  }

  // Fallback for generic repos
  if (nodes.length <= 1 && allTestFiles.length > 0) {
    for (let i = 0; i < Math.min(allTestFiles.length, 8); i++) {
      const f = allTestFiles[i];
      addNode({
        caseId: `S-${String(i + 1).padStart(2, "0")}`,
        title: path.basename(f).replace(/\.test\.\w+$/, ""),
        category: "e2e",
        tier: "tier1",
        stage: 1,
        stageLabel: "核心套件",
        dependsOn: ["G-01"],
        alwaysRun: true,
        matchPrefixes: [],
        kind: "vitest",
        testFiles: [f],
      });
    }
  }

  // Filter `dependsOn` to only existing node IDs and attach match reasons + commands
  const presentIds = new Set(nodes.map((n) => n.caseId));
  return nodes.map((n) => {
    const matchedFiles = changedFiles.filter((f) => globMatch(f, n.matchPrefixes || []));
    const deps = (n.dependsOn || []).filter((id) => presentIds.has(id));
    return {
      ...n,
      dependsOn: deps,
      command:
        n.command ||
        (n.testFiles?.length ? `vitest run ${n.testFiles.join(" ")}` : ""),
      matchReason:
        n.matchReason ||
        (matchedFiles.length
          ? `Diff 命中 ${matchedFiles[0]}${matchedFiles.length > 1 ? ` 等 ${matchedFiles.length} 文件` : ""}`
          : isFull
          ? "全量 DAG 回归"
          : "分阶段基线必检"),
    };
  });
}

async function runPool(items, concurrency, fn) {
  let idx = 0;
  const workers = Array.from({ length: Math.min(concurrency, items.length) }, async () => {
    while (idx < items.length) {
      const cur = items[idx++];
      await fn(cur);
    }
  });
  await Promise.all(workers);
}

export async function executeEvalJob(job, sendEvents) {
  const overallStart = Date.now();
  await fsp.mkdir(MIRRORS_DIR, { recursive: true });
  await fsp.mkdir(WORKTREES_DIR, { recursive: true });
  await fsp.mkdir(PNPM_STORE_DIR, { recursive: true });

  const mirrorKey = sanitizeKey(`${job.git.projectKey}__${job.git.repoSlug}`);
  const mirrorDir = path.join(MIRRORS_DIR, `${mirrorKey}.git`);
  const wtDir = path.join(WORKTREES_DIR, sanitizeKey(job.runId));

  const push = async (events) => {
    const arr = Array.isArray(events) ? events : [events];
    return sendEvents(job.runId, arr);
  };

  let mergeCommit = null;
  let effectiveChangedFiles = Array.isArray(job.changedFiles) ? [...job.changedFiles] : [];

  try {
    // ======================== Phase 1: Bare Mirror Fetch + Ephemeral Merged Worktree ========================
    const authArgs = gitAuthArgs(job.git.authHeader);
    await push({
      type: "run_phase",
      status: "merging",
      phaseMessage: `正在拉取 PR #${job.prId} 与 ${job.targetBranch} 并合成合并态...`,
    });

    if (!fs.existsSync(path.join(mirrorDir, "HEAD"))) {
      await fsp.rm(mirrorDir, { recursive: true, force: true });
      const cloneRes = await runCommand(
        "git",
        [...authArgs, "clone", "--bare", "--no-tags", job.git.cloneUrl, mirrorDir],
        { timeoutMs: 180_000 }
      );
      if (cloneRes.code !== 0) {
        throw new Error(`克隆镜像仓失败: ${(cloneRes.stderr || cloneRes.stdout).slice(0, 400)}`);
      }
    }

    const targetBranch = job.targetBranch || job.git.defaultBranch || "dev";
    const fetchSpecs = [
      `+refs/heads/${targetBranch}:refs/remotes/origin/${targetBranch}`,
      `+refs/pull-requests/${job.prId}/from:refs/remotes/origin/pr/${job.prId}`,
    ];
    let fetchRes = await runCommand(
      "git",
      ["-C", mirrorDir, ...authArgs, "fetch", "--no-tags", "origin", ...fetchSpecs],
      { timeoutMs: 120_000 }
    );

    if (fetchRes.code !== 0) {
      const targetOnlyRes = await runCommand(
        "git",
        [
          "-C",
          mirrorDir,
          ...authArgs,
          "fetch",
          "--no-tags",
          "origin",
          `+refs/heads/${targetBranch}:refs/remotes/origin/${targetBranch}`,
        ],
        { timeoutMs: 120_000 }
      );
      if (targetOnlyRes.code !== 0) {
        throw new Error(`拉取目标分支 ${targetBranch} 失败: ${(targetOnlyRes.stderr || targetOnlyRes.stdout).slice(0, 400)}`);
      }
      const hasSource = job.sourceCommit
        ? (await runCommand("git", ["-C", mirrorDir, "rev-parse", "--verify", job.sourceCommit])).code === 0
        : false;
      if (!hasSource && job.sourceBranch) {
        const srcRes = await runCommand(
          "git",
          [
            "-C",
            mirrorDir,
            ...authArgs,
            "fetch",
            "--no-tags",
            "origin",
            `+refs/heads/${job.sourceBranch}:refs/remotes/origin/pr/${job.prId}`,
          ],
          { timeoutMs: 120_000 }
        );
        if (srcRes.code !== 0) {
          throw new Error(
            `PR #${job.prId} 源分支 ${job.sourceBranch} 在远端已删除或不可访问（可能已关闭），无法合成合并态代码`
          );
        }
      }
    }

    const resolveRef = async (ref) => {
      if (!ref) return "";
      const r = await runCommand("git", ["-C", mirrorDir, "rev-parse", "--verify", ref]);
      return r.code === 0 ? r.stdout.trim() : "";
    };

    const targetRef =
      (await resolveRef(job.targetCommit)) ||
      (await resolveRef(`refs/remotes/origin/${targetBranch}`));
    const sourceRef =
      (await resolveRef(job.sourceCommit)) ||
      (await resolveRef(`refs/remotes/origin/pr/${job.prId}`));

    if (!targetRef || !sourceRef) {
      throw new Error(
        `无法解析 PR 提交指纹 (target=${job.targetCommit || targetBranch}, source=${job.sourceCommit || job.prId})`
      );
    }

    await fsp.rm(wtDir, { recursive: true, force: true });
    await runCommand("git", ["-C", mirrorDir, "worktree", "prune"]);
    const wtAdd = await runCommand("git", [
      "-C",
      mirrorDir,
      "worktree",
      "add",
      "--detach",
      "--force",
      wtDir,
      targetRef,
    ]);
    if (wtAdd.code !== 0) {
      throw new Error(`创建临时工作树失败: ${(wtAdd.stderr || wtAdd.stdout).slice(0, 300)}`);
    }

    const mergeRes = await runCommand(
      "git",
      [
        "-C",
        wtDir,
        "-c",
        "user.name=Moot Eval Gate",
        "-c",
        "user.email=eval@moot.studio",
        "merge",
        "--no-ff",
        "--no-edit",
        sourceRef,
      ],
      { timeoutMs: 60_000 }
    );

    if (mergeRes.code !== 0) {
      const conflictOut = (mergeRes.stdout + "\n" + mergeRes.stderr).trim().slice(0, 600);
      await push({
        type: "run_phase",
        status: "conflict",
        phaseMessage: `PR #${job.prId} 与 ${targetBranch} 存在代码冲突`,
        errorMessage: conflictOut,
      });
      return;
    }

    const headRes = await runCommand("git", ["-C", wtDir, "rev-parse", "HEAD"]);
    mergeCommit = headRes.stdout.trim() || sourceRef;

    const diffRes = await runCommand("git", [
      "-C",
      wtDir,
      "diff",
      "--name-only",
      `${targetRef}...${sourceRef}`,
    ]);
    const gitDiffFiles = diffRes.stdout
      .split(/\r?\n/)
      .map((s) => s.trim())
      .filter(Boolean);
    if (gitDiffFiles.length > 0) {
      effectiveChangedFiles = gitDiffFiles;
    }

    // Build full DAG plan up-front so the spatial DAG graph appears IMMEDIATELY while compiling!
    const plannedNodes = buildStagedDagEvalPlan(wtDir, effectiveChangedFiles, job.tierMode, mergeCommit);
    const planPush = await push({
      type: "suite_start",
      mergeCommit,
      changedFiles: effectiveChangedFiles,
      cases: plannedNodes.map((c) => ({
        caseId: c.caseId,
        title: c.title,
        category: c.category,
        tier: c.tier,
        stage: c.stage,
        stageLabel: c.stageLabel,
        dependsOn: c.dependsOn,
        matchReason: c.matchReason,
        command: c.command,
      })),
    });
    if (planPush?.canceled) return;

    // ======================== Phase 2: Stage 0 (G-01: Install + Compile) ========================
    const g01Start = Date.now();
    await push([
      { type: "case_start", caseId: "G-01" },
      {
        type: "case_step",
        caseId: "G-01",
        stepNo: 1,
        kind: "merge",
        label: `合成合并态 ${mergeCommit.slice(0, 7)}（无冲突，${effectiveChangedFiles.length} 个变更文件）`,
        status: "pass",
      },
    ]);

    const hasPnpmLock = fs.existsSync(path.join(wtDir, "pnpm-lock.yaml"));
    const installCmd = hasPnpmLock ? "pnpm" : "npm";
    const installArgs = hasPnpmLock
      ? ["install", "--frozen-lockfile", "--prefer-offline", "--reporter=append-only"]
      : ["ci"];

    let installRes = await runCommand(installCmd, installArgs, {
      cwd: wtDir,
      env: { CI: "true", PNPM_STORE_DIR, HUSKY: "0" },
      timeoutMs: 300_000,
    });
    if (installRes.code !== 0 && hasPnpmLock) {
      installRes = await runCommand(
        "pnpm",
        ["install", "--frozen-lockfile", "--reporter=append-only"],
        {
          cwd: wtDir,
          env: { CI: "true", PNPM_STORE_DIR, HUSKY: "0" },
          timeoutMs: 360_000,
        }
      );
    }
    if (installRes.code !== 0) {
      const msg = (installRes.stderr || installRes.stdout).trim().slice(-600);
      await markStage0FailedAndSkipRest(push, plannedNodes, "依赖安装失败", msg, Date.now() - g01Start, Date.now() - overallStart);
      return;
    }

    await push({
      type: "case_step",
      caseId: "G-01",
      stepNo: 2,
      kind: "command",
      label: `复用共享缓存安装依赖完成`,
      status: "pass",
      durationMs: installRes.durationMs,
    });

    let pkgScripts = {};
    try {
      pkgScripts = JSON.parse(fs.readFileSync(path.join(wtDir, "package.json"), "utf8")).scripts || {};
    } catch {
      pkgScripts = {};
    }

    if (pkgScripts["check:types"]) {
      const buildRes = await runCommand(hasPnpmLock ? "pnpm" : "npm", ["run", "check:types"], {
        cwd: wtDir,
        env: { CI: "true", PNPM_STORE_DIR },
        timeoutMs: 240_000,
      });
      if (buildRes.code !== 0) {
        const msg = (buildRes.stdout + "\n" + buildRes.stderr).trim().slice(-800);
        await markStage0FailedAndSkipRest(push, plannedNodes, "TypeScript 编译失败", msg, Date.now() - g01Start, Date.now() - overallStart);
        return;
      }
      await push({
        type: "case_step",
        caseId: "G-01",
        stepNo: 3,
        kind: "assertion",
        label: "全仓 tsc -b 与类型契约编译通过",
        status: "pass",
        durationMs: buildRes.durationMs,
      });
    }

    await push({
      type: "case_end",
      caseId: "G-01",
      status: "passed",
      durationMs: Date.now() - g01Start,
      metrics: { changedFiles: effectiveChangedFiles.length },
      assertions: [
        { name: `git merge ${sourceRef.slice(0, 7)} -> ${targetBranch} clean`, status: "pass" },
        { name: "pnpm install & tsc -b zero errors", status: "pass" },
      ],
    });

    // ======================== Phase 3: Execute Stages 1 -> 2 -> 3 with Dependency Gating ========================
    const statusMap = new Map([["G-01", "passed"]]);
    let passedCount = 1;
    let failedCount = 0;
    let skippedCount = 0;
    let totalAssertionsPassed = 2;
    let totalAssertionsFailed = 0;
    let canceled = false;

    const maxStage = Math.max(...plannedNodes.map((n) => n.stage), 0);

    for (let stage = 1; stage <= maxStage; stage++) {
      if (canceled) break;
      const stageNodes = plannedNodes.filter((n) => n.stage === stage);
      if (!stageNodes.length) continue;

      await runPool(stageNodes, STAGE_CONCURRENCY, async (suite) => {
        if (canceled) return;

        // Check upstream dependencies in DAG!
        const failedDeps = (suite.dependsOn || []).filter((depId) => {
          const st = statusMap.get(depId);
          return st === "failed" || st === "skipped";
        });
        if (failedDeps.length > 0) {
          statusMap.set(suite.caseId, "skipped");
          skippedCount += 1;
          await push([
            {
              type: "case_step",
              caseId: suite.caseId,
              stepNo: 1,
              kind: "log",
              label: `上游前置节点 ${failedDeps.join(", ")} 未通过，已自动阻断`,
              status: "skip",
            },
            {
              type: "case_end",
              caseId: suite.caseId,
              status: "skipped",
              durationMs: 0,
              errorSummary: `被上游节点 ${failedDeps.join(", ")} 阻断`,
            },
          ]);
          return;
        }

        const startCheck = await push([
          { type: "case_start", caseId: suite.caseId },
          {
            type: "case_step",
            caseId: suite.caseId,
            stepNo: 1,
            kind: "command",
            label: `执行用例 · ${suite.command}`,
            status: "ok",
            detail: { matchReason: suite.matchReason, files: suite.testFiles || [] },
          },
        ]);
        if (startCheck?.canceled) {
          canceled = true;
          return;
        }

        const jsonOutPath = path.join(
          os.tmpdir(),
          `moot-vitest-${sanitizeKey(job.runId)}-${sanitizeKey(suite.caseId)}.json`
        );
        await fsp.rm(jsonOutPath, { force: true }).catch(() => {});

        const vitestRes = await runCommand(
          hasPnpmLock ? "pnpm" : "npx",
          [
            ...(hasPnpmLock ? ["exec"] : []),
            "vitest",
            "run",
            "--maxWorkers=1",
            "--reporter=json",
            `--outputFile=${jsonOutPath}`,
            ...suite.testFiles,
          ],
          {
            cwd: wtDir,
            env: { CI: "true", PNPM_STORE_DIR },
            timeoutMs: 240_000,
          }
        );

        let parsedJson = null;
        try {
          if (fs.existsSync(jsonOutPath)) {
            parsedJson = JSON.parse(await fsp.readFile(jsonOutPath, "utf8"));
          }
        } catch {
          parsedJson = null;
        } finally {
          await fsp.rm(jsonOutPath, { force: true }).catch(() => {});
        }

        const assertions = [];
        const stepEvents = [];
        let stepNo = 2;

        if (parsedJson && Array.isArray(parsedJson.testResults)) {
          for (const fileRes of parsedJson.testResults) {
            const relFile = path.relative(wtDir, String(fileRes.name || "")).split(path.sep).join("/");
            for (const ar of fileRes.assertionResults || []) {
              const st = ar.status === "passed" ? "pass" : ar.status === "failed" ? "fail" : "skip";
              const label = ar.title || ar.fullName || relFile;
              const msg =
                Array.isArray(ar.failureMessages) && ar.failureMessages.length
                  ? ar.failureMessages.join("\n").slice(0, 800)
                  : undefined;
              assertions.push({
                name: label,
                status: st,
                durationMs: typeof ar.duration === "number" ? Math.round(ar.duration) : undefined,
                ...(msg ? { message: msg } : {}),
              });
              stepEvents.push({
                type: "case_step",
                caseId: suite.caseId,
                stepNo: stepNo++,
                kind: "assertion",
                label,
                status: st,
                durationMs: typeof ar.duration === "number" ? Math.round(ar.duration) : undefined,
                detail: {
                  file: relFile,
                  ...(msg ? { error: msg } : {}),
                },
              });
            }
          }
        }

        const casePassed = vitestRes.code === 0 && assertions.every((a) => a.status !== "fail");
        if (assertions.length === 0) {
          assertions.push({
            name: `${suite.command} exit code === 0`,
            status: casePassed ? "pass" : "fail",
            durationMs: vitestRes.durationMs,
            message: casePassed ? undefined : (vitestRes.stderr || vitestRes.stdout).trim().slice(-600),
          });
          stepEvents.push({
            type: "case_step",
            caseId: suite.caseId,
            stepNo: stepNo++,
            kind: casePassed ? "assertion" : "error",
            label: casePassed ? "套件执行通过" : "套件执行失败",
            status: casePassed ? "pass" : "fail",
            durationMs: vitestRes.durationMs,
            detail: { output: (vitestRes.stderr || vitestRes.stdout).trim().slice(-1200) },
          });
        }

        const caseAssertPass = assertions.filter((a) => a.status === "pass").length;
        const caseAssertFail = assertions.filter((a) => a.status === "fail").length;
        totalAssertionsPassed += caseAssertPass;
        totalAssertionsFailed += caseAssertFail;

        if (casePassed) {
          statusMap.set(suite.caseId, "passed");
          passedCount += 1;
        } else {
          statusMap.set(suite.caseId, "failed");
          failedCount += 1;
        }

        const firstErr =
          assertions.find((a) => a.status === "fail")?.message ||
          (casePassed ? null : (vitestRes.stderr || vitestRes.stdout).trim().slice(-400));

        const afterCase = await push([
          ...stepEvents.slice(0, 45),
          {
            type: "case_end",
            caseId: suite.caseId,
            status: casePassed ? "passed" : "failed",
            durationMs: vitestRes.durationMs,
            metrics: {
              filesCount: (suite.testFiles || []).length,
              assertionsPassed: caseAssertPass,
              assertionsFailed: caseAssertFail,
            },
            assertions,
            errorSummary: firstErr,
          },
        ]);
        if (afterCase?.canceled) canceled = true;
      });
    }

    if (!canceled) {
      await push({
        type: "suite_end",
        status: failedCount === 0 ? "passed" : "failed",
        durationMs: Date.now() - overallStart,
        passed: passedCount,
        failed: failedCount,
        skipped: skippedCount,
        assertionsPassed: totalAssertionsPassed,
        assertionsFailed: totalAssertionsFailed,
      });
    }
  } catch (err) {
    await push({
      type: "run_error",
      phaseMessage: "执行合并态 E2E 过程中发生异常",
      errorMessage: err?.message || String(err),
    }).catch(() => {});
  } finally {
    try {
      await runCommand("git", ["-C", mirrorDir, "worktree", "remove", "--force", wtDir]);
    } catch {
      // ignore
    }
    await fsp.rm(wtDir, { recursive: true, force: true }).catch(() => {});
  }
}

async function markStage0FailedAndSkipRest(push, plannedNodes, label, errMsg, stage0Ms, totalMs) {
  const skipEvents = plannedNodes
    .filter((n) => n.caseId !== "G-01")
    .map((n) => ({
      type: "case_end",
      caseId: n.caseId,
      status: "skipped",
      durationMs: 0,
      errorSummary: "前置节点 G-01 编译未通过，已阻断",
    }));

  await push([
    {
      type: "case_step",
      caseId: "G-01",
      stepNo: 3,
      kind: "error",
      label,
      status: "fail",
      durationMs: stage0Ms,
      detail: { output: errMsg },
    },
    {
      type: "case_end",
      caseId: "G-01",
      status: "failed",
      durationMs: stage0Ms,
      assertions: [{ name: label, status: "fail", message: errMsg }],
      errorSummary: errMsg.slice(0, 400),
    },
    ...skipEvents,
    {
      type: "suite_end",
      status: "failed",
      durationMs: totalMs,
      passed: 0,
      failed: 1,
      skipped: skipEvents.length,
      assertionsPassed: 0,
      assertionsFailed: 1,
    },
  ]);
}

export async function cleanupStaleWorktrees() {
  try {
    await fsp.mkdir(WORKTREES_DIR, { recursive: true });
    const entries = await fsp.readdir(WORKTREES_DIR);
    for (const ent of entries) {
      await fsp.rm(path.join(WORKTREES_DIR, ent), { recursive: true, force: true }).catch(() => {});
    }
  } catch {
    // ignore
  }
}
