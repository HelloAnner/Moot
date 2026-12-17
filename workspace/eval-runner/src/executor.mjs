import fs from "node:fs";
import fsp from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { spawn } from "node:child_process";

const CACHE_DIR = path.resolve(process.env.EVAL_CACHE_DIR || path.join(os.tmpdir(), "moot-eval"));
const MIRRORS_DIR = path.join(CACHE_DIR, "mirrors");
const WORKTREES_DIR = path.join(CACHE_DIR, "worktrees");
const PNPM_STORE_DIR = process.env.PNPM_STORE_DIR || path.join(CACHE_DIR, "pnpm-store");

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

function buildAdaptiveEvalPlan(wtDir, changedFiles, tierMode) {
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

  const candidateSuites = [];

  // 1. Architecture & Dependency Boundary Governance
  if (scripts["check:boundaries"] || existing(["tests/DependencyBoundaries.test.ts"]).length) {
    candidateSuites.push({
      caseId: "E2E-GOV-01",
      title: "架构分层与六边形防腐门禁",
      category: "governance",
      tier: "tier1",
      alwaysRun: true,
      matchPrefixes: ["packages/", "apps/", ".dependency-cruiser.mjs", "tests/"],
      kind: existing(["tests/DependencyBoundaries.test.ts"]).length ? "vitest" : "script",
      scriptName: "check:boundaries",
      testFiles: existing(["tests/DependencyBoundaries.test.ts", "tests/RepositoryGovernance.test.ts"]),
      command: existing(["tests/DependencyBoundaries.test.ts"]).length
        ? "vitest run tests/DependencyBoundaries.test.ts"
        : "pnpm check:boundaries",
    });
  }

  // 2. HTTP Contracts & Role Wiring
  const contractTests = existing([
    "packages/http-contracts/test/HttpContracts.test.ts",
    "apps/server/test/unit/RoleWiringAndDomains.test.ts",
    "packages/platform/test/Platform.test.ts",
  ]);
  if (contractTests.length) {
    candidateSuites.push({
      caseId: "E2E-CONTRACT-01",
      title: "HTTP/SSE 协议契约与组合根接线",
      category: "contract",
      tier: "tier1",
      alwaysRun: true,
      matchPrefixes: ["packages/http-contracts/", "packages/platform/", "apps/server/src/"],
      kind: "vitest",
      testFiles: contractTests,
      command: `vitest run ${contractTests.join(" ")}`,
    });
  }

  // 3. Real NestJS HTTP Pipeline & Fail-Closed Multi-Tenant Session Guard
  const httpTests = existing(["apps/server/test/integration/HttpSessionAndHealth.test.ts"]);
  if (httpTests.length) {
    candidateSuites.push({
      caseId: "E2E-HTTP-01",
      title: "真实 NestJS HTTP 管线与多租户 Fail-Closed 鉴权",
      category: "e2e",
      tier: "tier1",
      alwaysRun: true,
      matchPrefixes: ["apps/server/", "packages/platform/", "packages/http-contracts/"],
      kind: "vitest",
      testFiles: httpTests,
      command: `vitest run ${httpTests.join(" ")}`,
    });
  }

  // 4. Builtin Tools & Local Workspace Sandbox E2E
  const toolsTests = existing([
    "packages/runtime/test/tools/BuiltinToolsLocalE2E.test.ts",
    "packages/runtime/test/NodeLocalWorkspaceSandbox.test.ts",
    "packages/runtime/test/tools/ToolRuntimeCore.test.ts",
  ]);
  if (toolsTests.length) {
    candidateSuites.push({
      caseId: "E2E-TOOLS-01",
      title: "受控沙箱与 5 个内置工具端到端闭环",
      category: "e2e",
      tier: "tier1",
      alwaysRun: false,
      matchPrefixes: ["packages/runtime/src/adapters/tools/", "packages/runtime/src/adapters/node-local/", "packages/runtime/src/ports/", "packages/runtime/"],
      kind: "vitest",
      testFiles: toolsTests,
      command: `vitest run ${toolsTests.join(" ")}`,
    });
  }

  // 5. Multimodal Vision E2E
  const visionTests = existing([
    "packages/runtime/test/tools/ImageReadToolE2E.test.ts",
    "packages/runtime/test/tools/ImageReadTool.test.ts",
  ]);
  if (visionTests.length) {
    candidateSuites.push({
      caseId: "E2E-VISION-01",
      title: "多模态 image_read 免沙箱看图与越权/预算防线",
      category: "e2e",
      tier: "tier1",
      alwaysRun: false,
      matchPrefixes: ["packages/runtime/", "packages/harness/"],
      kind: "vitest",
      testFiles: visionTests,
      command: `vitest run ${visionTests.join(" ")}`,
    });
  }

  // 6. L4 PiAgentLoop Multi-turn Governance & Resilience
  const loopTests = existing([
    "packages/harness/test/PiAgentLoop.test.ts",
    "packages/harness/test/PiAgentLoopGovernance.test.ts",
    "packages/harness/test/PiAgentLoopCancellation.test.ts",
    "packages/harness/test/PiAgentLoopResilience.test.ts",
  ]);
  if (loopTests.length) {
    candidateSuites.push({
      caseId: "E2E-LOOP-01",
      title: "L4 PiAgentLoop 多轮推理、治理切面与取消容错",
      category: "e2e",
      tier: "tier1",
      alwaysRun: false,
      matchPrefixes: ["packages/harness/"],
      kind: "vitest",
      testFiles: loopTests,
      command: `vitest run ${loopTests.join(" ")}`,
    });
  }

  // 7. L3 RunDriver Lifecycle, Steer, Cancel & Stop Scope
  const driverTests = existing([
    "packages/runtime/test/run-driver/RunDriver.test.ts",
    "packages/runtime/test/run-driver/RunDriverLifecycle.test.ts",
    "packages/runtime/test/run-driver/RunCancel.test.ts",
    "packages/runtime/test/run-driver/RunSteer.test.ts",
    "packages/runtime/test/run-driver/RunStopScope.test.ts",
  ]);
  if (driverTests.length) {
    candidateSuites.push({
      caseId: "E2E-RUNTIME-01",
      title: "L3 RunDriver 生命周期、插话与强停治理",
      category: "e2e",
      tier: "tier1",
      alwaysRun: false,
      matchPrefixes: ["packages/runtime/"],
      kind: "vitest",
      testFiles: driverTests,
      command: `vitest run ${driverTests.join(" ")}`,
    });
  }

  // 8. Dynamic PR Feature Suites: HITL (e.g. PR #31)
  const hitlTests = findTests(/hitl|approval|checkpoint|resume/i);
  if (hitlTests.length) {
    candidateSuites.push({
      caseId: "E2E-HITL-01",
      title: "HITL 风险审批挂起、检查点与跨机复跑闭环",
      category: "e2e",
      tier: "tier1",
      alwaysRun: false,
      matchPrefixes: ["packages/runtime/", "packages/harness/", "packages/scheduler/", "docs/spec/l3-runtime/"],
      kind: "vitest",
      testFiles: hitlTests.slice(0, 8),
      command: `vitest run ${hitlTests.slice(0, 8).join(" ")}`,
    });
  }

  // 9. Dynamic PR Feature Suites: Skill & Tool Pruning (e.g. PR #30)
  const skillTests = findTests(/skill|prun/i);
  if (skillTests.length) {
    candidateSuites.push({
      caseId: "E2E-SKILL-01",
      title: "工具裁剪、Skill 最小化加载与沙箱脚本挂载",
      category: "e2e",
      tier: "tier1",
      alwaysRun: false,
      matchPrefixes: ["packages/runtime/", "packages/harness/", "apps/server/"],
      kind: "vitest",
      testFiles: skillTests.slice(0, 8),
      command: `vitest run ${skillTests.slice(0, 8).join(" ")}`,
    });
  }

  // 10. L2 Scheduler Exclusive Lock & Async Queue
  const schedTests = existing(["packages/scheduler/test/Scheduler.test.ts"]);
  if (schedTests.length) {
    candidateSuites.push({
      caseId: "E2E-SCHED-01",
      title: "L2 Scheduler 会话排他锁与异步编排调度",
      category: "e2e",
      tier: "tier1",
      alwaysRun: false,
      matchPrefixes: ["packages/scheduler/", "apps/server/"],
      kind: "vitest",
      testFiles: schedTests,
      command: `vitest run ${schedTests.join(" ")}`,
    });
  }

  // 11. Any newly touched test files directly in PR changedFiles not yet covered
  const coveredFiles = new Set(candidateSuites.flatMap((s) => s.testFiles || []));
  const directPrTests = changedFiles.filter(
    (f) => /\.test\.(ts|tsx|js|mjs)$/.test(f) && fs.existsSync(path.join(wtDir, f)) && !coveredFiles.has(f)
  );
  if (directPrTests.length) {
    candidateSuites.push({
      caseId: "E2E-PR-DIFF-01",
      title: "PR 新增/修改专项测试验收",
      category: "e2e",
      tier: "tier1",
      alwaysRun: true,
      matchPrefixes: [],
      kind: "vitest",
      testFiles: directPrTests.slice(0, 8),
      command: `vitest run ${directPrTests.slice(0, 8).join(" ")}`,
      explicitReason: `PR 直接改动 ${directPrTests.length} 个测试文件`,
    });
  }

  // Fallback for generic Node repos
  if (candidateSuites.length === 0 && allTestFiles.length > 0) {
    const sample = allTestFiles.slice(0, 6);
    candidateSuites.push({
      caseId: "E2E-SMOKE-01",
      title: "仓库核心集成测试冒烟",
      category: "e2e",
      tier: "tier1",
      alwaysRun: true,
      matchPrefixes: [],
      kind: "vitest",
      testFiles: sample,
      command: `vitest run ${sample.join(" ")}`,
    });
  }

  // Filter & annotate match reasons
  const selected = [];
  for (const suite of candidateSuites) {
    const matchedFiles = changedFiles.filter((f) => globMatch(f, suite.matchPrefixes || []));
    if (isFull) {
      selected.push({
        ...suite,
        matchReason:
          suite.explicitReason ||
          (matchedFiles.length
            ? `全量模式 · Diff 命中 ${matchedFiles[0]}${matchedFiles.length > 1 ? ` 等 ${matchedFiles.length} 个文件` : ""}`
            : "全量 E2E 回归套件"),
      });
    } else if (matchedFiles.length > 0) {
      selected.push({
        ...suite,
        matchReason:
          suite.explicitReason ||
          `Diff 命中 ${matchedFiles[0]}${matchedFiles.length > 1 ? ` 等 ${matchedFiles.length} 个文件` : ""}`,
      });
    } else if (suite.alwaysRun) {
      selected.push({
        ...suite,
        matchReason: suite.explicitReason || "核心基线 Smoke 必检",
      });
    }
  }

  // If a PR only touched docs/specs, still include Tools E2E so users see real multi-layer execution
  if (!isFull && selected.length <= 3) {
    const tools = candidateSuites.find((s) => s.caseId === "E2E-TOOLS-01");
    if (tools && !selected.some((s) => s.caseId === tools.caseId)) {
      selected.push({
        ...tools,
        matchReason: "文档/规格变更核心沙箱回归冒烟",
      });
    }
  }

  return selected;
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
      phaseMessage: `正在同步镜像仓并拉取 PR #${job.prId} 与 ${job.targetBranch} 最新代码...`,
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
      // Fallback 1: fetch target branch alone (covers MERGED PRs whose commits are already in targetBranch)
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
      // Fallback 2: if sourceCommit is not yet in mirror, try fetching sourceBranch directly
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
            `PR #${job.prId} 源分支 ${job.sourceBranch} 在远端已删除或不可访问（可能已关闭/清理），无法合成合并态代码`
          );
        }
      }
    }

    // Resolve target & source commits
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

    // Perform real merge of PR source commit into target branch inside ephemeral worktree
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
        phaseMessage: `PR #${job.prId} 与 ${targetBranch} 合并存在代码冲突，已拦截`,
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

    const checkCancel1 = await push({
      type: "run_phase",
      status: "preparing",
      phaseMessage: `已合成合并态 ${mergeCommit.slice(0, 7)}（${effectiveChangedFiles.length} 个变更文件），正在复用共享缓存安装依赖与编译...`,
      mergeCommit,
      changedFiles: effectiveChangedFiles,
    });
    if (checkCancel1?.canceled) return;

    // ======================== Phase 2: Fast Cached Dependencies & Incremental Build ========================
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
      // Retry online once if new packages aren't in local pnpm store yet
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
      throw new Error(
        `依赖安装失败 (exit ${installRes.code}): ${(installRes.stderr || installRes.stdout).slice(-600)}`
      );
    }

    // Build TypeScript project references so dist/ integration targets exist (e.g. apps/server/dist/Main.js)
    let pkgScripts = {};
    try {
      pkgScripts = JSON.parse(fs.readFileSync(path.join(wtDir, "package.json"), "utf8")).scripts || {};
    } catch {
      pkgScripts = {};
    }

    if (pkgScripts["check:types"]) {
      const checkCancel2 = await push({
        type: "run_phase",
        status: "preparing",
        phaseMessage: `依赖就绪（${(installRes.durationMs / 1000).toFixed(1)}s），正在编译合并态 TypeScript 工程引用...`,
        mergeCommit,
      });
      if (checkCancel2?.canceled) return;

      const buildRes = await runCommand(hasPnpmLock ? "pnpm" : "npm", ["run", "check:types"], {
        cwd: wtDir,
        env: { CI: "true", PNPM_STORE_DIR },
        timeoutMs: 240_000,
      });
      if (buildRes.code !== 0) {
        // Still report cleanly as a failed typecheck case so the user sees exact compiler diagnostics!
        await push({
          type: "suite_start",
          mergeCommit,
          changedFiles: effectiveChangedFiles,
          cases: [
            {
              caseId: "E2E-TYPE-01",
              title: "全仓 TypeScript 契约编译门禁",
              category: "compile",
              tier: "tier1",
              matchReason: "合并态代码编译检查",
              command: "pnpm check:types",
            },
          ],
        });
        await push([
          { type: "case_start", caseId: "E2E-TYPE-01" },
          {
            type: "case_step",
            caseId: "E2E-TYPE-01",
            stepNo: 1,
            kind: "error",
            label: "TypeScript 编译失败",
            status: "fail",
            durationMs: buildRes.durationMs,
            detail: { output: (buildRes.stdout + "\n" + buildRes.stderr).trim().slice(-2000) },
          },
          {
            type: "case_end",
            caseId: "E2E-TYPE-01",
            status: "failed",
            durationMs: buildRes.durationMs,
            assertions: [
              {
                name: "pnpm check:types exit code === 0",
                status: "fail",
                durationMs: buildRes.durationMs,
                message: (buildRes.stdout + "\n" + buildRes.stderr).trim().slice(-600),
              },
            ],
            errorSummary: (buildRes.stdout + "\n" + buildRes.stderr).trim().slice(-400),
          },
          {
            type: "suite_end",
            status: "failed",
            durationMs: Date.now() - overallStart,
            passed: 0,
            failed: 1,
            skipped: 0,
            assertionsPassed: 0,
            assertionsFailed: 1,
          },
        ]);
        return;
      }
    }

    // ======================== Phase 3: Execute Case Suite & Stream Live Results ========================
    // Priority 1: Native repo NDJSON eval CLI (`pnpm eval:e2e --reporter ndjson`)
    if (pkgScripts["eval:e2e"]) {
      let lineBuf = "";
      let pendingBatch = [];
      const flushBatch = async () => {
        if (!pendingBatch.length) return;
        const batch = pendingBatch;
        pendingBatch = [];
        await push(batch).catch(() => {});
      };
      const nativeRes = await runCommand(
        hasPnpmLock ? "pnpm" : "npm",
        [
          "run",
          "eval:e2e",
          "--",
          "--changed-files",
          effectiveChangedFiles.join(","),
          "--tier",
          job.tierMode || "diff",
          "--reporter",
          "ndjson",
        ],
        {
          cwd: wtDir,
          env: { CI: "true", PNPM_STORE_DIR, MOOT_MERGE_COMMIT: mergeCommit || "" },
          timeoutMs: 300_000,
          onStdoutLine: (chunk) => {
            lineBuf += chunk;
            const lines = lineBuf.split(/\r?\n/);
            lineBuf = lines.pop() || "";
            for (const line of lines) {
              const trimmed = line.trim();
              if (!trimmed.startsWith("{")) continue;
              try {
                const parsed = JSON.parse(trimmed);
                if (parsed && typeof parsed.type === "string") {
                  pendingBatch.push(parsed);
                  if (pendingBatch.length >= 4 || parsed.type !== "case_step") {
                    void flushBatch();
                  }
                }
              } catch {
                // ignore non-JSON log lines
              }
            }
          },
        }
      );
      await flushBatch();
      if (nativeRes.code !== 0) {
        await push({
          type: "suite_end",
          status: "failed",
          durationMs: Date.now() - overallStart,
        });
      }
      return;
    }

    // Priority 2: Built-in Adaptive E2E Suite Planner (works immediately on fx-agent & Vitest repos)
    const plannedCases = buildAdaptiveEvalPlan(wtDir, effectiveChangedFiles, job.tierMode);

    // Prepend a passed compile gate case if check:types succeeded so users see full pipeline visibility
    const allCasesForManifest = [
      ...(pkgScripts["check:types"]
        ? [
            {
              caseId: "E2E-TYPE-01",
              title: "全仓 TypeScript 契约编译与合并态校验",
              category: "compile",
              tier: "tier1",
              matchReason: `合并提交 ${mergeCommit.slice(0, 7)} 必检`,
              command: "pnpm check:types",
              _prePassed: true,
            },
          ]
        : []),
      ...plannedCases,
    ];

    const cancelAfterPlan = await push({
      type: "suite_start",
      mergeCommit,
      changedFiles: effectiveChangedFiles,
      cases: allCasesForManifest.map((c) => ({
        caseId: c.caseId,
        title: c.title,
        category: c.category,
        tier: c.tier,
        matchReason: c.matchReason,
        command: c.command,
      })),
    });
    if (cancelAfterPlan?.canceled) return;

    let passedCount = 0;
    let failedCount = 0;
    let totalAssertionsPassed = 0;
    let totalAssertionsFailed = 0;

    for (const suite of allCasesForManifest) {
      if (suite._prePassed) {
        passedCount += 1;
        totalAssertionsPassed += 2;
        await push([
          { type: "case_start", caseId: suite.caseId },
          {
            type: "case_step",
            caseId: suite.caseId,
            stepNo: 1,
            kind: "merge",
            label: `合成合并态 ${mergeCommit.slice(0, 7)}（无冲突）`,
            status: "pass",
            detail: { mergeCommit, changedFilesCount: effectiveChangedFiles.length },
          },
          {
            type: "case_step",
            caseId: suite.caseId,
            stepNo: 2,
            kind: "assertion",
            label: "全仓 tsc -b 与类型契约检查通过",
            status: "pass",
          },
          {
            type: "case_end",
            caseId: suite.caseId,
            status: "passed",
            durationMs: 120,
            metrics: { changedFiles: effectiveChangedFiles.length },
            assertions: [
              { name: `git merge ${sourceRef.slice(0, 7)} -> ${targetBranch} clean`, status: "pass" },
              { name: "pnpm check:types zero type errors", status: "pass" },
            ],
          },
        ]);
        continue;
      }

      const startCheck = await push([
        { type: "case_start", caseId: suite.caseId },
        {
          type: "case_step",
          caseId: suite.caseId,
          stepNo: 1,
          kind: "command",
          label: `启动合并态校验 · ${suite.command}`,
          status: "ok",
          detail: { matchReason: suite.matchReason, files: suite.testFiles || [] },
        },
      ]);
      if (startCheck?.canceled) return;

      if (suite.kind === "script") {
        const res = await runCommand(hasPnpmLock ? "pnpm" : "npm", ["run", suite.scriptName], {
          cwd: wtDir,
          env: { CI: "true", PNPM_STORE_DIR },
          timeoutMs: 180_000,
        });
        const ok = res.code === 0;
        if (ok) {
          passedCount += 1;
          totalAssertionsPassed += 1;
        } else {
          failedCount += 1;
          totalAssertionsFailed += 1;
        }
        await push([
          {
            type: "case_step",
            caseId: suite.caseId,
            stepNo: 2,
            kind: "assertion",
            label: ok ? `${suite.scriptName} 检查通过` : `${suite.scriptName} 检查失败`,
            status: ok ? "pass" : "fail",
            durationMs: res.durationMs,
            detail: {
              exitCode: res.code,
              output: (res.stdout + "\n" + res.stderr).trim().slice(-1500),
            },
          },
          {
            type: "case_end",
            caseId: suite.caseId,
            status: ok ? "passed" : "failed",
            durationMs: res.durationMs,
            assertions: [
              {
                name: `${suite.scriptName} exit code === 0`,
                status: ok ? "pass" : "fail",
                durationMs: res.durationMs,
                message: ok ? undefined : (res.stderr || res.stdout).trim().slice(-500),
              },
            ],
            errorSummary: ok ? null : (res.stderr || res.stdout).trim().slice(-400),
          },
        ]);
        continue;
      }

      // Vitest JSON execution for rich per-assertion live timeline!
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
          "--maxWorkers=2",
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
            const msg = Array.isArray(ar.failureMessages) && ar.failureMessages.length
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
                ancestors: ar.ancestorTitles || [],
                ...(msg ? { error: msg } : {}),
              },
            });
          }
        }
      }

      const casePassed =
        vitestRes.code === 0 &&
        assertions.every((a) => a.status !== "fail");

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
          label: casePassed ? "测试套件执行通过" : "测试套件执行失败",
          status: casePassed ? "pass" : "fail",
          durationMs: vitestRes.durationMs,
          detail: { output: (vitestRes.stderr || vitestRes.stdout).trim().slice(-1200) },
        });
      }

      const caseAssertPass = assertions.filter((a) => a.status === "pass").length;
      const caseAssertFail = assertions.filter((a) => a.status === "fail").length;
      totalAssertionsPassed += caseAssertPass;
      totalAssertionsFailed += caseAssertFail;

      if (casePassed) passedCount += 1;
      else failedCount += 1;

      const firstErr = assertions.find((a) => a.status === "fail")?.message ||
        (casePassed ? null : (vitestRes.stderr || vitestRes.stdout).trim().slice(-400));

      const afterCase = await push([
        ...stepEvents.slice(0, 60),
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
      if (afterCase?.canceled) return;
    }

    await push({
      type: "suite_end",
      status: failedCount === 0 ? "passed" : "failed",
      durationMs: Date.now() - overallStart,
      passed: passedCount,
      failed: failedCount,
      skipped: 0,
      assertionsPassed: totalAssertionsPassed,
      assertionsFailed: totalAssertionsFailed,
    });
  } catch (err) {
    await push({
      type: "run_error",
      phaseMessage: "执行合并态 E2E 过程中发生异常",
      errorMessage: err?.message || String(err),
    }).catch(() => {});
  } finally {
    // Always remove ephemeral worktree cleanly
    try {
      await runCommand("git", ["-C", mirrorDir, "worktree", "remove", "--force", wtDir]);
    } catch {
      // ignore
    }
    await fsp.rm(wtDir, { recursive: true, force: true }).catch(() => {});
  }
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
