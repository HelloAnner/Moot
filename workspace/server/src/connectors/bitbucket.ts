import type { SpatialFlowNode, TaskMemo } from "../types.js";

export interface BitbucketReviewer {
  name: string;
  slug?: string;
  approved: boolean;
  status: "APPROVED" | "NEEDS_WORK" | "UNAPPROVED" | string;
}

export interface BitbucketPullRequest {
  id: string;
  title: string;
  state: "OPEN" | "MERGED" | "DECLINED" | string;
  author: string;
  sourceBranch: string;
  targetBranch: string;
  sourceCommit?: string;
  targetCommit?: string;
  mergeOutcome?: string;
  url?: string;
  createdAt?: string;
  updatedAt?: string;
  commentCount?: number;
  reviewers?: BitbucketReviewer[];
  linkedTaskIds: string[];
}

export interface BitbucketBranch {
  name: string;
  isDefault?: boolean;
  latestCommit?: string;
  latestCommitMessage?: string;
  latestCommitAuthor?: string;
  latestCommitAt?: string;
  associatedPrId?: string;
  associatedPrState?: "OPEN" | "MERGED" | "DECLINED" | string;
  linkedTaskIds: string[];
}

export interface BitbucketCommit {
  hash: string;
  message: string;
  author: string;
  date?: string;
  branchHints?: string[];
  linkedTaskIds: string[];
}

export interface BitbucketRepoInfo {
  name: string;
  projectKey: string;
  slug: string;
  repoKind: "project" | "user" | "cloud";
  defaultBranch: string;
  browseUrl?: string;
  description?: string;
}

export interface BitbucketAuthSummary {
  hasToken: boolean;
  hasNodeToken: boolean;
  usingServerToken: boolean;
  authKind: "bearer" | "basic" | "none";
  hasServerDefaultBaseUrl: boolean;
  serverDefaultBaseUrlHint?: string;
}

export interface BitbucketSyncCounts {
  branches: number;
  pullRequestsTotal: number;
  openPrs: number;
  mergedPrs: number;
  declinedPrs: number;
  commits: number;
}

export interface BitbucketSyncResult {
  status: "connected" | "awaiting_config" | "error";
  mode: "cloud" | "server";
  syncedAt: string;
  repoDisplay: string;
  defaultBranch: string;
  baseUrl?: string;
  browseUrl?: string;
  repo?: BitbucketRepoInfo;
  counts?: BitbucketSyncCounts;
  auth?: BitbucketAuthSummary;
  message?: string;
  pullRequests: BitbucketPullRequest[];
  branches: BitbucketBranch[];
  commits: BitbucketCommit[];
}

export interface ParsedBitbucketTarget {
  valid: boolean;
  mode: "cloud" | "server";
  repoKind: "project" | "user" | "cloud";
  baseUrl: string;
  explicitBaseUrl: string;
  projectKey: string;
  ownerSlug: string;
  repoSlug: string;
  defaultBranch: string;
  repoDisplay: string;
  browseUrl: string;
  reason?: string;
}

export interface BitbucketSyncOptions {
  tasks?: Array<Pick<TaskMemo, "id" | "handwritten_summary" | "body" | "owned_paths" | "prd_refs">>;
  env?: NodeJS.ProcessEnv;
  fetchImpl?: typeof fetch;
  timeoutMs?: number;
}

const SENSITIVE_CONFIG_KEYS = new Set([
  "token",
  "password",
  "appPassword",
  "authHeader",
  "accessToken",
  "secret",
]);

const GENERIC_LINK_STOPWORDS = new Set([
  "feat",
  "fix",
  "docs",
  "doc",
  "test",
  "tests",
  "chore",
  "refactor",
  "perf",
  "style",
  "build",
  "ci",
  "merge",
  "pull",
  "request",
  "from",
  "into",
  "with",
  "main",
  "master",
  "dev",
  "develop",
  "release",
  "hotfix",
  "feature",
  "branch",
  "commit",
  "update",
  "support",
  "agent",
  "runtime",
  "spec",
  "core",
  "base",
  "common",
  "service",
  "client",
  "server",
  "frontend",
  "backend",
  "index",
  "types",
  "utils",
  "config",
  "实现",
  "落地",
  "支持",
  "优化",
  "修复",
  "补充",
  "完善",
  "接入",
  "搭建",
  "确立",
  "重组",
  "统一",
  "抽出",
  "系统",
  "模块",
  "接口",
  "功能",
  "阶段",
  "任务",
  "问题",
  "方案",
  "闭环",
  "通用",
  "本地",
]);

function stripGitSuffix(name: string): string {
  return name.replace(/\.git$/i, "").trim();
}

export function isBitbucketCloudHost(hostname: string): boolean {
  const h = hostname.trim().toLowerCase();
  return h === "bitbucket.org" || h === "www.bitbucket.org" || h === "api.bitbucket.org";
}

export function normalizeBitbucketBaseUrl(raw?: string | null): string {
  const trimmed = String(raw || "").trim();
  if (!trimmed) return "";

  const withScheme = /^[a-zA-Z][a-zA-Z0-9+.-]*:\/\//.test(trimmed)
    ? trimmed
    : `https://${trimmed}`;

  try {
    const u = new URL(withScheme);
    if (u.protocol !== "http:" && u.protocol !== "https:") return "";
    u.username = "";
    u.password = "";
    u.search = "";
    u.hash = "";

    let pathname = u.pathname.replace(/\/+$/, "");
    // Strip REST API suffixes or repo path suffixes if a user pasted them into baseUrl
    pathname = pathname
      .replace(/\/rest\/api\/[0-9.]+(?:\/.*)?$/i, "")
      .replace(/\/2\.0(?:\/.*)?$/i, "")
      .replace(/\/(?:projects|users)\/[^/]+\/repos\/[^/]+(?:\/.*)?$/i, "")
      .replace(/\/scm\/[^/]+\/[^/]+(?:\/.*)?$/i, "")
      .replace(/\/+$/, "");

    if (isBitbucketCloudHost(u.hostname)) {
      return "https://bitbucket.org";
    }
    return `${u.origin}${pathname}`;
  } catch {
    return "";
  }
}

export function extractHostHint(baseUrl?: string | null): string | undefined {
  const normalized = normalizeBitbucketBaseUrl(baseUrl);
  if (!normalized) return undefined;
  try {
    const u = new URL(normalized);
    return u.host || u.hostname || undefined;
  } catch {
    return undefined;
  }
}

interface ParsedRawLocation {
  baseUrl?: string;
  host?: string;
  modeHint?: "cloud" | "server";
  repoKind?: "project" | "user" | "cloud";
  projectKey: string;
  ownerSlug: string;
  repoSlug: string;
}

function parseRepoLocationString(rawInput: string, fallbackBaseUrl: string): ParsedRawLocation | null {
  const raw = rawInput.trim();
  if (!raw) return null;

  // 1. SSH URL: ssh://git@host:7999/proj/demo-repo.git or ssh://git@host:7999/~user/demo-repo.git
  if (/^ssh:\/\//i.test(raw)) {
    try {
      const u = new URL(raw);
      const hostname = u.hostname;
      if (!hostname) return null;
      let p = decodeURIComponent(u.pathname || "").replace(/^\/+/, "").replace(/\/+$/, "");
      if (p.toLowerCase().startsWith("scm/")) p = p.slice(4);
      const segments = p.split("/").filter(Boolean);
      if (segments.length < 2) return null;

      const rawOwner = segments[0];
      const repoSlug = stripGitSuffix(segments[1]);
      if (!repoSlug) return null;

      if (isBitbucketCloudHost(hostname)) {
        return {
          baseUrl: "https://bitbucket.org",
          host: hostname,
          modeHint: "cloud",
          repoKind: "cloud",
          projectKey: rawOwner,
          ownerSlug: rawOwner,
          repoSlug,
        };
      }

      // Prefer matching fallback baseUrl (preserves custom port/http/context path) if same host
      let resolvedBase = `https://${hostname}`;
      if (fallbackBaseUrl) {
        try {
          const fb = new URL(fallbackBaseUrl);
          if (fb.hostname.toLowerCase() === hostname.toLowerCase()) {
            resolvedBase = fallbackBaseUrl;
          }
        } catch {
          // ignore
        }
      }

      if (rawOwner.startsWith("~")) {
        const ownerSlug = rawOwner.slice(1).trim();
        if (!ownerSlug) return null;
        return {
          baseUrl: resolvedBase,
          host: hostname,
          modeHint: "server",
          repoKind: "user",
          projectKey: `~${ownerSlug}`,
          ownerSlug,
          repoSlug,
        };
      }

      const projectKey = rawOwner.toUpperCase();
      return {
        baseUrl: resolvedBase,
        host: hostname,
        modeHint: "server",
        repoKind: "project",
        projectKey,
        ownerSlug: projectKey,
        repoSlug,
      };
    } catch {
      return null;
    }
  }

  // 2. SCP-like SSH: git@host:owner/repo.git
  const scpMatch = raw.match(
    /^(?:[^@\s/:]+@)?([a-zA-Z0-9.-]+):([^/\s][^:\s]*\/[^/\s]+?)(?:\.git)?\/?$/
  );
  if (scpMatch && !/^[a-zA-Z][a-zA-Z0-9+.-]*:\/\//.test(raw)) {
    const hostname = scpMatch[1];
    let rest = scpMatch[2].replace(/^\/+/, "");
    if (rest.toLowerCase().startsWith("scm/")) rest = rest.slice(4);
    const segments = rest.split("/").filter(Boolean);
    if (segments.length >= 2) {
      const rawOwner = segments[0];
      const repoSlug = stripGitSuffix(segments[1]);
      if (isBitbucketCloudHost(hostname)) {
        return {
          baseUrl: "https://bitbucket.org",
          host: hostname,
          modeHint: "cloud",
          repoKind: "cloud",
          projectKey: rawOwner,
          ownerSlug: rawOwner,
          repoSlug,
        };
      }
      if (rawOwner.startsWith("~")) {
        const ownerSlug = rawOwner.slice(1).trim();
        return {
          baseUrl: `https://${hostname}`,
          host: hostname,
          modeHint: "server",
          repoKind: "user",
          projectKey: `~${ownerSlug}`,
          ownerSlug,
          repoSlug,
        };
      }
      const projectKey = rawOwner.toUpperCase();
      return {
        baseUrl: `https://${hostname}`,
        host: hostname,
        modeHint: "server",
        repoKind: "project",
        projectKey,
        ownerSlug: projectKey,
        repoSlug,
      };
    }
  }

  // 3. HTTP / HTTPS full repository URL
  if (/^https?:\/\//i.test(raw)) {
    try {
      const u = new URL(raw);
      u.username = "";
      u.password = "";
      const pathname = u.pathname.replace(/\/+$/, "");

      // Self-hosted project URL: /projects/{PROJECT}/repos/{slug}[/browse|...]
      const projMatch = pathname.match(/^(.*?)\/projects\/([^/]+)\/repos\/([^/]+)(?:\/.*)?$/i);
      if (projMatch) {
        const prefix = projMatch[1].replace(/\/+$/, "");
        const projectKey = decodeURIComponent(projMatch[2]).trim();
        const repoSlug = stripGitSuffix(decodeURIComponent(projMatch[3]));
        if (projectKey && repoSlug) {
          if (projectKey.startsWith("~")) {
            const ownerSlug = projectKey.slice(1);
            return {
              baseUrl: `${u.origin}${prefix}`,
              host: u.host,
              modeHint: "server",
              repoKind: "user",
              projectKey: `~${ownerSlug}`,
              ownerSlug,
              repoSlug,
            };
          }
          return {
            baseUrl: `${u.origin}${prefix}`,
            host: u.host,
            modeHint: "server",
            repoKind: "project",
            projectKey,
            ownerSlug: projectKey,
            repoSlug,
          };
        }
      }

      // Self-hosted personal repo URL: /users/{username}/repos/{slug}[/browse|...]
      const userMatch = pathname.match(/^(.*?)\/users\/([^/]+)\/repos\/([^/]+)(?:\/.*)?$/i);
      if (userMatch) {
        const prefix = userMatch[1].replace(/\/+$/, "");
        const ownerSlug = decodeURIComponent(userMatch[2]).trim().replace(/^~/, "");
        const repoSlug = stripGitSuffix(decodeURIComponent(userMatch[3]));
        if (ownerSlug && repoSlug) {
          return {
            baseUrl: `${u.origin}${prefix}`,
            host: u.host,
            modeHint: "server",
            repoKind: "user",
            projectKey: `~${ownerSlug}`,
            ownerSlug,
            repoSlug,
          };
        }
      }

      // Self-hosted HTTP clone URL: /scm/{project|~user}/{slug}.git
      const scmMatch = pathname.match(/^(.*?)\/scm\/([^/]+)\/([^/]+)(?:\/.*)?$/i);
      if (scmMatch) {
        const prefix = scmMatch[1].replace(/\/+$/, "");
        const rawOwner = decodeURIComponent(scmMatch[2]).trim();
        const repoSlug = stripGitSuffix(decodeURIComponent(scmMatch[3]));
        if (rawOwner && repoSlug) {
          if (rawOwner.startsWith("~")) {
            const ownerSlug = rawOwner.slice(1);
            return {
              baseUrl: `${u.origin}${prefix}`,
              host: u.host,
              modeHint: "server",
              repoKind: "user",
              projectKey: `~${ownerSlug}`,
              ownerSlug,
              repoSlug,
            };
          }
          const projectKey = rawOwner.toUpperCase();
          return {
            baseUrl: `${u.origin}${prefix}`,
            host: u.host,
            modeHint: "server",
            repoKind: "project",
            projectKey,
            ownerSlug: projectKey,
            repoSlug,
          };
        }
      }

      // Bitbucket Cloud web URL: https://bitbucket.org/{workspace}/{repo}[/...]
      const segments = pathname.split("/").filter(Boolean);
      if (isBitbucketCloudHost(u.hostname) && segments.length >= 2) {
        const workspace = decodeURIComponent(segments[0]);
        const repoSlug = stripGitSuffix(decodeURIComponent(segments[1]));
        if (workspace && repoSlug) {
          return {
            baseUrl: "https://bitbucket.org",
            host: u.hostname,
            modeHint: "cloud",
            repoKind: "cloud",
            projectKey: workspace,
            ownerSlug: workspace,
            repoSlug,
          };
        }
      }

      // Non-cloud host with simple /OWNER/REPO path
      if (!isBitbucketCloudHost(u.hostname) && segments.length >= 2) {
        const rawOwner = decodeURIComponent(segments[0]);
        const repoSlug = stripGitSuffix(decodeURIComponent(segments[1]));
        if (rawOwner && repoSlug && !["projects", "users", "rest", "scm"].includes(rawOwner.toLowerCase())) {
          if (rawOwner.startsWith("~")) {
            const ownerSlug = rawOwner.slice(1);
            return {
              baseUrl: u.origin,
              host: u.host,
              modeHint: "server",
              repoKind: "user",
              projectKey: `~${ownerSlug}`,
              ownerSlug,
              repoSlug,
            };
          }
          return {
            baseUrl: u.origin,
            host: u.host,
            modeHint: "server",
            repoKind: "project",
            projectKey: rawOwner,
            ownerSlug: rawOwner,
            repoSlug,
          };
        }
      }
    } catch {
      return null;
    }
  }

  // 4. Shorthand: PROJ/demo-repo, PROJ / demo-repo, ~alice/demo-repo
  const cleaned = raw.replace(/\s*\/\s*/g, "/").replace(/^\/+|\/+$/g, "");
  const parts = cleaned.split("/").filter(Boolean);
  if (parts.length === 2 && !parts[0].includes(":")) {
    const rawOwner = parts[0].trim();
    const repoSlug = stripGitSuffix(parts[1].trim());
    if (!rawOwner || !repoSlug) return null;
    if (rawOwner.startsWith("~")) {
      const ownerSlug = rawOwner.slice(1).trim();
      if (!ownerSlug) return null;
      return {
        modeHint: "server",
        repoKind: "user",
        projectKey: `~${ownerSlug}`,
        ownerSlug,
        repoSlug,
      };
    }
    return {
      projectKey: rawOwner,
      ownerSlug: rawOwner,
      repoSlug,
    };
  }

  return null;
}

export function buildBitbucketBrowseUrl(
  mode: "cloud" | "server",
  baseUrl: string,
  repoKind: "project" | "user" | "cloud",
  ownerSlug: string,
  repoSlug: string
): string {
  if (!ownerSlug || !repoSlug) return "";
  if (mode === "cloud" || repoKind === "cloud") {
    return `https://bitbucket.org/${encodeURIComponent(ownerSlug)}/${encodeURIComponent(repoSlug)}`;
  }
  const cleanBase = baseUrl.replace(/\/+$/, "");
  if (!cleanBase) return "";
  if (repoKind === "user") {
    return `${cleanBase}/users/${encodeURIComponent(ownerSlug)}/repos/${encodeURIComponent(repoSlug)}/browse`;
  }
  return `${cleanBase}/projects/${encodeURIComponent(ownerSlug)}/repos/${encodeURIComponent(repoSlug)}/browse`;
}

export function parseBitbucketTarget(
  config: Record<string, any> = {},
  env: NodeJS.ProcessEnv = process.env
): ParsedBitbucketTarget {
  const envBaseUrl = normalizeBitbucketBaseUrl(env.BITBUCKET_BASE_URL || "");
  const rawConfigBaseUrl = String(config.baseUrl || "").trim();
  const explicitBaseUrl = normalizeBitbucketBaseUrl(rawConfigBaseUrl);
  const providerHint = String(config.provider || "").trim().toLowerCase();
  const defaultBranch = String(config.defaultBranch || "").trim();

  // Try parsing any full URL or shorthand from repoUrl, url, repo, projectKey, or even baseUrl
  const candidateInputs = [
    String(config.repoUrl || "").trim(),
    String(config.url || "").trim(),
    String(config.repo || "").trim(),
    String(config.projectKey || "").trim(),
    rawConfigBaseUrl,
  ].filter(Boolean);

  let parsedLoc: ParsedRawLocation | null = null;
  for (const candidate of candidateInputs) {
    // Only parse baseUrl if it actually contains a repository path
    if (candidate === rawConfigBaseUrl && !/\/(projects|users|scm)\//i.test(candidate)) {
      if (!/bitbucket\.org\/[^/]+\/[^/]+/i.test(candidate)) {
        continue;
      }
    }
    const loc = parseRepoLocationString(candidate, explicitBaseUrl || envBaseUrl);
    if (loc) {
      parsedLoc = loc;
      break;
    }
  }

  let projectKey = String(config.projectKey || config.workspace || "").trim();
  let repoSlug = stripGitSuffix(String(config.repoSlug || "").trim());

  // If projectKey itself was shorthand like "PROJ/demo-repo", split it
  if (projectKey.includes("/") && !repoSlug) {
    const split = parseRepoLocationString(projectKey, explicitBaseUrl || envBaseUrl);
    if (split) {
      projectKey = split.projectKey;
      repoSlug = split.repoSlug;
    }
  }

  if (parsedLoc) {
    if (!projectKey || projectKey.includes("/") || /^https?:|^ssh:/i.test(projectKey)) {
      projectKey = parsedLoc.projectKey;
    }
    if (!repoSlug || repoSlug.includes("/") || /^https?:|^ssh:/i.test(repoSlug)) {
      repoSlug = parsedLoc.repoSlug;
    }
  }

  // Fallback to env project/repo only when not provided in node config
  if (!projectKey) {
    projectKey = String(env.BITBUCKET_PROJECT || env.BITBUCKET_WORKSPACE || "").trim();
  }
  if (!repoSlug) {
    repoSlug = stripGitSuffix(String(env.BITBUCKET_REPO || "").trim());
  }

  // Determine effective base URL: explicit URL parsed from repoUrl > explicit config.baseUrl > env BITBUCKET_BASE_URL
  const parsedBaseUrl = parsedLoc?.baseUrl ? normalizeBitbucketBaseUrl(parsedLoc.baseUrl) : "";
  const effectiveBaseUrl = parsedBaseUrl || explicitBaseUrl || envBaseUrl;

  let mode: "cloud" | "server";
  if (parsedLoc?.modeHint) {
    mode = parsedLoc.modeHint;
  } else if (providerHint === "cloud") {
    mode = "cloud";
  } else if (providerHint === "server") {
    mode = "server";
  } else if (effectiveBaseUrl) {
    try {
      const h = new URL(effectiveBaseUrl).hostname;
      mode = isBitbucketCloudHost(h) ? "cloud" : "server";
    } catch {
      mode = "cloud";
    }
  } else if (projectKey.startsWith("~")) {
    mode = "server";
  } else {
    mode = "cloud";
  }

  const finalBaseUrl = mode === "cloud" ? "https://bitbucket.org" : effectiveBaseUrl;

  let repoKind: "project" | "user" | "cloud";
  let ownerSlug: string;
  if (mode === "cloud") {
    repoKind = "cloud";
    ownerSlug = projectKey.replace(/^~/, "");
  } else if (
    parsedLoc?.repoKind === "user" ||
    String(config.repoKind || "").toLowerCase() === "user" ||
    projectKey.startsWith("~")
  ) {
    repoKind = "user";
    ownerSlug = projectKey.replace(/^~/, "");
    projectKey = ownerSlug ? `~${ownerSlug}` : "";
  } else {
    repoKind = "project";
    ownerSlug = projectKey;
  }

  const repoDisplay =
    projectKey && repoSlug
      ? `${projectKey}/${repoSlug}`
      : repoSlug || projectKey || "未绑定仓库";

  const browseUrl = buildBitbucketBrowseUrl(mode, finalBaseUrl, repoKind, ownerSlug, repoSlug);

  if (!ownerSlug || !repoSlug) {
    return {
      valid: false,
      mode,
      repoKind,
      baseUrl: finalBaseUrl,
      explicitBaseUrl: parsedBaseUrl || explicitBaseUrl,
      projectKey,
      ownerSlug,
      repoSlug,
      defaultBranch: defaultBranch || "main",
      repoDisplay,
      browseUrl,
      reason: "请填写完整 Bitbucket 仓库地址（如完整 URL、SSH 地址或 PROJECT/repo 简写）。",
    };
  }

  if (mode === "server" && !finalBaseUrl) {
    return {
      valid: false,
      mode,
      repoKind,
      baseUrl: "",
      explicitBaseUrl: "",
      projectKey,
      ownerSlug,
      repoSlug,
      defaultBranch: defaultBranch || "main",
      repoDisplay,
      browseUrl: "",
      reason: "检测到个人/自建仓库路径，请填写 Bitbucket Server 服务地址或在服务端配置 BITBUCKET_BASE_URL。",
    };
  }

  return {
    valid: true,
    mode,
    repoKind,
    baseUrl: finalBaseUrl,
    explicitBaseUrl: parsedBaseUrl || explicitBaseUrl,
    projectKey,
    ownerSlug,
    repoSlug,
    defaultBranch: defaultBranch || "main",
    repoDisplay,
    browseUrl,
  };
}

export function resolveBitbucketAuthSummary(
  config: Record<string, any> = {},
  env: NodeJS.ProcessEnv = process.env
): BitbucketAuthSummary {
  const tokenEnvName =
    typeof config.tokenEnv === "string" && config.tokenEnv.trim()
      ? config.tokenEnv.trim()
      : "BITBUCKET_TOKEN";
  const nodeToken = String(config.token || "").trim();
  const nodeUser = String(config.username || "").trim();
  const nodePass = String(config.password || config.appPassword || "").trim();

  const serverToken = String(env[tokenEnvName] || env.BITBUCKET_TOKEN || "").trim();
  const serverUser = String(env.BITBUCKET_USERNAME || "").trim();
  const serverPass = String(env.BITBUCKET_PASSWORD || env.BITBUCKET_APP_PASSWORD || "").trim();

  const serverBaseUrl = normalizeBitbucketBaseUrl(env.BITBUCKET_BASE_URL || "");
  const serverDefaultBaseUrlHint = extractHostHint(serverBaseUrl);

  let authKind: "bearer" | "basic" | "none" = "none";
  if (nodeToken) {
    authKind = "bearer";
  } else if (nodeUser && nodePass) {
    authKind = "basic";
  } else if (serverToken) {
    authKind = "bearer";
  } else if ((nodeUser || serverUser) && serverPass) {
    authKind = "basic";
  }

  const hasNodeToken = Boolean(nodeToken || (nodeUser && nodePass));
  const usingServerToken = Boolean(!hasNodeToken && (serverToken || (serverUser && serverPass)));
  const hasToken = authKind !== "none";

  return {
    hasToken,
    hasNodeToken,
    usingServerToken,
    authKind,
    hasServerDefaultBaseUrl: Boolean(serverBaseUrl),
    ...(serverDefaultBaseUrlHint ? { serverDefaultBaseUrlHint } : {}),
  };
}

function buildAuthHeaders(
  config: Record<string, any>,
  env: NodeJS.ProcessEnv = process.env
): { headers: Record<string, string>; authSummary: BitbucketAuthSummary } {
  const headers: Record<string, string> = {
    Accept: "application/json",
    "User-Agent": "moot-bitbucket-connector/2.0",
    "X-Atlassian-Token": "no-check",
    "X-Requested-With": "XMLHttpRequest",
  };

  const tokenEnvName =
    typeof config.tokenEnv === "string" && config.tokenEnv.trim()
      ? config.tokenEnv.trim()
      : "BITBUCKET_TOKEN";
  const nodeToken = String(config.token || "").trim();
  const nodeUser = String(config.username || "").trim();
  const nodePass = String(config.password || config.appPassword || "").trim();

  const serverToken = String(env[tokenEnvName] || env.BITBUCKET_TOKEN || "").trim();
  const serverUser = String(env.BITBUCKET_USERNAME || "").trim();
  const serverPass = String(env.BITBUCKET_PASSWORD || env.BITBUCKET_APP_PASSWORD || "").trim();

  if (nodeToken) {
    headers.Authorization = `Bearer ${nodeToken}`;
  } else if (nodeUser && nodePass) {
    headers.Authorization = `Basic ${Buffer.from(`${nodeUser}:${nodePass}`).toString("base64")}`;
  } else if (serverToken) {
    headers.Authorization = `Bearer ${serverToken}`;
  } else if ((nodeUser || serverUser) && serverPass) {
    const u = nodeUser || serverUser;
    headers.Authorization = `Basic ${Buffer.from(`${u}:${serverPass}`).toString("base64")}`;
  }

  return {
    headers,
    authSummary: resolveBitbucketAuthSummary(config, env),
  };
}

/**
 * Normalizes and merges incoming Bitbucket node config into persisted DB config.
 * Preserves existing node-level token/password unless overwritten or explicitly cleared via `clearToken: true`.
 */
export function normalizeBitbucketConfigForStorage(
  existingConfig: Record<string, any> = {},
  incomingConfig: Record<string, any> = {},
  env: NodeJS.ProcessEnv = process.env
): Record<string, any> {
  const merged: Record<string, any> = { ...existingConfig };

  // Remove any previously leaked derived UI flags if accidentally echoed back
  for (const derivedKey of [
    "hasToken",
    "hasNodeToken",
    "usingServerToken",
    "hasServerDefaultBaseUrl",
    "serverDefaultBaseUrlHint",
    "authKind",
  ]) {
    delete merged[derivedKey];
  }

  // Handle explicit token clearing
  if (incomingConfig.clearToken === true) {
    delete merged.token;
    delete merged.password;
    delete merged.appPassword;
  }

  // Copy non-secret fields from incomingConfig
  const incomingRepoUrl =
    typeof incomingConfig.repoUrl === "string"
      ? incomingConfig.repoUrl.trim()
      : typeof incomingConfig.url === "string"
      ? incomingConfig.url.trim()
      : "";

  const incomingBaseUrlPresent = Object.prototype.hasOwnProperty.call(incomingConfig, "baseUrl");
  const incomingBaseUrlRaw = incomingBaseUrlPresent ? String(incomingConfig.baseUrl ?? "").trim() : undefined;

  if (incomingBaseUrlPresent) {
    if (incomingBaseUrlRaw) {
      merged.baseUrl = normalizeBitbucketBaseUrl(incomingBaseUrlRaw) || incomingBaseUrlRaw;
    } else {
      delete merged.baseUrl;
    }
  }

  if (Object.prototype.hasOwnProperty.call(incomingConfig, "projectKey")) {
    const v = String(incomingConfig.projectKey ?? "").trim();
    if (v) merged.projectKey = v;
    else delete merged.projectKey;
  }
  if (Object.prototype.hasOwnProperty.call(incomingConfig, "workspace")) {
    const v = String(incomingConfig.workspace ?? "").trim();
    if (v && !merged.projectKey) merged.projectKey = v;
  }
  if (Object.prototype.hasOwnProperty.call(incomingConfig, "repoSlug")) {
    const v = stripGitSuffix(String(incomingConfig.repoSlug ?? "").trim());
    if (v) merged.repoSlug = v;
    else delete merged.repoSlug;
  }
  if (Object.prototype.hasOwnProperty.call(incomingConfig, "repo")) {
    const v = String(incomingConfig.repo ?? "").trim();
    if (v && !incomingRepoUrl) {
      merged.repo = v;
    }
  }
  if (Object.prototype.hasOwnProperty.call(incomingConfig, "defaultBranch")) {
    const v = String(incomingConfig.defaultBranch ?? "").trim();
    if (v) merged.defaultBranch = v;
    else delete merged.defaultBranch;
  }
  if (Object.prototype.hasOwnProperty.call(incomingConfig, "tokenEnv")) {
    const v = String(incomingConfig.tokenEnv ?? "").trim();
    if (v) merged.tokenEnv = v;
    else delete merged.tokenEnv;
  }
  if (Object.prototype.hasOwnProperty.call(incomingConfig, "username")) {
    const v = String(incomingConfig.username ?? "").trim();
    if (v) merged.username = v;
    else delete merged.username;
  }
  if (Object.prototype.hasOwnProperty.call(incomingConfig, "provider")) {
    const v = String(incomingConfig.provider ?? "").trim().toLowerCase();
    if (v === "cloud" || v === "server") merged.provider = v;
    else delete merged.provider;
  }
  if (Object.prototype.hasOwnProperty.call(incomingConfig, "autoEvalOnPrChange")) {
    merged.autoEvalOnPrChange = Boolean(incomingConfig.autoEvalOnPrChange);
  }
  if (Object.prototype.hasOwnProperty.call(incomingConfig, "enableBitbucketBuildStatus")) {
    merged.enableBitbucketBuildStatus = Boolean(incomingConfig.enableBitbucketBuildStatus);
  }
  if (Object.prototype.hasOwnProperty.call(incomingConfig, "evalDefaultTier")) {
    const t = String(incomingConfig.evalDefaultTier || "").trim().toLowerCase();
    merged.evalDefaultTier = t === "full" ? "full" : "diff";
  }

  // Handle secret inputs without ever overwriting existing secrets with empty strings
  if (typeof incomingConfig.token === "string" && incomingConfig.token.trim()) {
    merged.token = incomingConfig.token.trim();
  }
  if (typeof incomingConfig.password === "string" && incomingConfig.password.trim()) {
    merged.password = incomingConfig.password.trim();
  }
  if (typeof incomingConfig.appPassword === "string" && incomingConfig.appPassword.trim()) {
    merged.password = incomingConfig.appPassword.trim();
  }

  if (!Object.prototype.hasOwnProperty.call(incomingConfig, "provider")) {
    delete merged.provider;
  }
  if (!Object.prototype.hasOwnProperty.call(incomingConfig, "repoKind")) {
    delete merged.repoKind;
  }

  // Parse unified repoUrl / shorthand to extract canonical fields
  const parseSource: Record<string, any> = {
    ...merged,
    ...(incomingRepoUrl ? { repoUrl: incomingRepoUrl } : {}),
  };
  if (incomingRepoUrl) {
    // When user submits a brand-new repoUrl/shorthand, prioritize it over stale projectKey/repoSlug
    const parsedFromUrl = parseRepoLocationString(
      incomingRepoUrl,
      merged.baseUrl || normalizeBitbucketBaseUrl(env.BITBUCKET_BASE_URL || "")
    );
    if (parsedFromUrl) {
      merged.projectKey = parsedFromUrl.projectKey;
      merged.repoSlug = parsedFromUrl.repoSlug;
      if (parsedFromUrl.repoKind) merged.repoKind = parsedFromUrl.repoKind;
      if (parsedFromUrl.baseUrl) {
        merged.baseUrl = parsedFromUrl.baseUrl;
      }
      if (parsedFromUrl.modeHint) {
        merged.provider = parsedFromUrl.modeHint;
      }
    }
  } else {
    const target = parseBitbucketTarget(parseSource, env);
    if (target.projectKey) merged.projectKey = target.projectKey;
    if (target.repoSlug) merged.repoSlug = target.repoSlug;
    if (target.repoKind) merged.repoKind = target.repoKind;
    if (target.explicitBaseUrl) {
      merged.baseUrl = target.explicitBaseUrl;
    }
  }

  delete merged.repoUrl;
  delete merged.url;
  delete merged.repo;
  delete merged.clearToken;

  return merged;
}

/**
 * Redacts all plaintext secrets from a Bitbucket node config before sending to frontend, SSE, MCP, or LLM.
 * Appends safe boolean flags and optional server default baseUrl hostname hint.
 */
export function redactBitbucketConfig(
  rawConfig: Record<string, any> | undefined,
  env: NodeJS.ProcessEnv = process.env
): Record<string, any> {
  const cfg = rawConfig && typeof rawConfig === "object" ? rawConfig : {};
  const out: Record<string, any> = {};
  for (const [key, value] of Object.entries(cfg)) {
    if (SENSITIVE_CONFIG_KEYS.has(key)) continue;
    out[key] = value;
  }

  const authSummary = resolveBitbucketAuthSummary(cfg, env);
  out.hasToken = authSummary.hasToken;
  out.hasNodeToken = authSummary.hasNodeToken;
  out.usingServerToken = authSummary.usingServerToken;
  out.authKind = authSummary.authKind;
  out.hasServerDefaultBaseUrl = authSummary.hasServerDefaultBaseUrl;
  if (authSummary.serverDefaultBaseUrlHint) {
    out.serverDefaultBaseUrlHint = authSummary.serverDefaultBaseUrlHint;
  }
  return out;
}

export function redactNodeForClient(
  node: SpatialFlowNode,
  env: NodeJS.ProcessEnv = process.env
): SpatialFlowNode {
  if (node.type !== "bitbucket") {
    if (!node.config) return node;
    const cleaned: Record<string, any> = {};
    for (const [k, v] of Object.entries(node.config)) {
      if (SENSITIVE_CONFIG_KEYS.has(k)) continue;
      cleaned[k] = v;
    }
    return { ...node, config: cleaned };
  }
  return {
    ...node,
    config: redactBitbucketConfig(node.config, env),
  };
}

// ======================== Task Cross-Linking ========================

function extractDistinctiveTokens(text: string): string[] {
  const tokens = new Set<string>();
  if (!text) return [];

  // 1. External issue/work-item IDs like g-10000001, REQ-902, BUG-314, JIRA-123
  const issueIds = text.match(/\b(?:g-\d{6,}|[A-Z]{2,8}-\d{2,})\b/gi);
  if (issueIds) {
    for (const id of issueIds) {
      if (!/^T-\d+$/i.test(id)) tokens.add(id.toLowerCase());
    }
  }

  // 2. Technical identifiers (CamelCase / kebab / English words >= 4 chars)
  const enMatches = text.match(/[A-Za-z][A-Za-z0-9_-]{3,}/g);
  if (enMatches) {
    for (const word of enMatches) {
      const lower = word.toLowerCase();
      if (!GENERIC_LINK_STOPWORDS.has(lower) && !/^\d+$/.test(lower)) {
        tokens.add(lower);
      }
      // Also split kebab/snake parts
      for (const part of lower.split(/[-_]/)) {
        if (part.length >= 4 && !GENERIC_LINK_STOPWORDS.has(part) && !/^\d+$/.test(part)) {
          tokens.add(part);
        }
      }
    }
  }

  // 3. Distinctive Chinese 2-4 char terms (split on punctuation/whitespace/connectors)
  const cjkSegments = text.match(/[\u4e00-\u9fa5]{2,}/g) || [];
  for (const seg of cjkSegments) {
    const subParts = seg.split(/[与及和的了在把将被对为向到从由按中上下前后内外并或而等]/).filter((s) => s.length >= 2);
    for (const p of subParts) {
      if (p.length >= 2 && p.length <= 6 && !GENERIC_LINK_STOPWORDS.has(p)) {
        tokens.add(p);
      } else if (p.length > 6) {
        // Take 2-char and 4-char anchors at boundaries
        const head = p.slice(0, 4);
        const tail = p.slice(-4);
        if (!GENERIC_LINK_STOPWORDS.has(head)) tokens.add(head);
        if (!GENERIC_LINK_STOPWORDS.has(tail)) tokens.add(tail);
      }
    }
  }

  return Array.from(tokens);
}

interface TaskMatcherIndex {
  id: string;
  issueIds: Set<string>;
  uniqueSymbols: Set<string>;
  tokens: Set<string>;
}

function extractUniqueTechSymbols(text: string): string[] {
  const out = new Set<string>();
  if (!text) return [];
  // ALL-CAPS acronyms >= 4 chars (e.g., HITL, HMAC, OIDC) or CamelCase identifiers (e.g., RunDriver, PiAgentLoop, GritQL, MobX)
  const matches = text.match(/\b(?:[A-Z]{4,}|[A-Z][a-z0-9]+[A-Z][A-Za-z0-9]*)\b/g) || [];
  for (const m of matches) {
    const lower = m.toLowerCase();
    if (!GENERIC_LINK_STOPWORDS.has(lower)) out.add(lower);
  }
  return Array.from(out);
}

function buildTaskMatcherIndex(
  tasks?: BitbucketSyncOptions["tasks"]
): { items: TaskMatcherIndex[]; tokenDocFreq: Map<string, number>; symbolDocFreq: Map<string, number> } {
  if (!tasks || tasks.length === 0) {
    return { items: [], tokenDocFreq: new Map(), symbolDocFreq: new Map() };
  }
  const tokenDocFreq = new Map<string, number>();
  const symbolDocFreq = new Map<string, number>();
  const items: TaskMatcherIndex[] = tasks.map((task) => {
    const combined = [
      task.handwritten_summary || "",
      (task.owned_paths || []).join(" "),
      (task.prd_refs || []).join(" "),
      (task.body || "").slice(0, 600),
    ].join(" ");
    const issueIds = new Set<string>();
    const rawIssues = combined.match(/\b(?:g-\d{6,}|[A-Z]{2,8}-\d{2,})\b/gi) || [];
    for (const id of rawIssues) {
      if (!/^T-\d+$/i.test(id)) issueIds.add(id.toLowerCase());
    }
    const summaryText = `${task.handwritten_summary || ""} ${(task.owned_paths || []).join(" ")}`;
    const uniqueSymbols = new Set<string>(extractUniqueTechSymbols(summaryText));
    for (const sym of uniqueSymbols) {
      symbolDocFreq.set(sym, (symbolDocFreq.get(sym) || 0) + 1);
    }
    const summaryTokens = new Set<string>(extractDistinctiveTokens(summaryText));
    for (const tok of summaryTokens) {
      tokenDocFreq.set(tok, (tokenDocFreq.get(tok) || 0) + 1);
    }
    return { id: task.id, issueIds, uniqueSymbols, tokens: summaryTokens };
  });
  return { items, tokenDocFreq, symbolDocFreq };
}

export function extractLinkedTaskIds(
  texts: Array<string | undefined>,
  taskIndex?: { items: TaskMatcherIndex[]; tokenDocFreq: Map<string, number>; symbolDocFreq: Map<string, number> }
): string[] {
  const found = new Set<string>();
  const joined = texts.filter(Boolean).join("\n");
  if (!joined) return [];

  // 1. Direct explicit Moot task IDs (T-001, T-14, etc.)
  const directMatches = joined.match(/\bT-\d+\b/gi);
  if (directMatches) {
    for (const m of directMatches) found.add(m.toUpperCase());
  }

  if (!taskIndex || taskIndex.items.length === 0) {
    return Array.from(found);
  }

  const lowerJoined = joined.toLowerCase();
  const scored: Array<{ id: string; score: number }> = [];

  for (const item of taskIndex.items) {
    if (found.has(item.id)) continue;

    // 2. Exact external issue/work-item ID match
    let matchedIssue = false;
    for (const issue of item.issueIds) {
      if (lowerJoined.includes(issue)) {
        found.add(item.id);
        matchedIssue = true;
        break;
      }
    }
    if (matchedIssue) continue;

    // 3. Unique acronym / CamelCase technical symbol appearing in exactly 1 task
    let uniqueSymbolHit = false;
    for (const sym of item.uniqueSymbols) {
      if ((taskIndex.symbolDocFreq.get(sym) || 0) !== 1) continue;
      const re = new RegExp(`(?:^|[^a-z0-9])${sym.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}(?:$|[^a-z0-9])`, "i");
      if (re.test(joined)) {
        uniqueSymbolHit = true;
        break;
      }
    }

    // 4. Conservative keyword/branch overlap (require strong rare-token evidence)
    let score = uniqueSymbolHit ? 4 : 0;
    let matchCount = uniqueSymbolHit ? 2 : 0;
    for (const tok of item.tokens) {
      if (tok.length < 2) continue;
      const freq = taskIndex.tokenDocFreq.get(tok) || 1;
      if (freq > 3) continue; // ignore tokens appearing across too many tasks
      const isAscii = /^[a-z0-9_-]+$/.test(tok);
      const hit = isAscii
        ? new RegExp(`(?:^|[^a-z0-9])${tok.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}(?:$|[^a-z0-9])`, "i").test(joined)
        : joined.includes(tok);
      if (hit) {
        matchCount += 1;
        const weight = (freq === 1 ? 2 : 1) * (tok.length >= 4 ? 1.5 : 1);
        score += weight;
      }
    }

    if (matchCount >= 2 && score >= 4) {
      scored.push({ id: item.id, score });
    }
  }

  scored.sort((a, b) => b.score - a.score);
  for (const s of scored.slice(0, 2)) {
    found.add(s.id);
  }

  return Array.from(found);
}

// ======================== HTTP Fetch & Friendly Error Diagnostics ========================

class BitbucketFetchError extends Error {
  status?: number;
  host: string;
  isHtml: boolean;
  ssoRedirect: boolean;
  apiMessage?: string;
  networkError: boolean;
  isTimeout: boolean;

  constructor(opts: {
    message: string;
    status?: number;
    host: string;
    isHtml?: boolean;
    ssoRedirect?: boolean;
    apiMessage?: string;
    networkError?: boolean;
    isTimeout?: boolean;
  }) {
    super(opts.message);
    this.name = "BitbucketFetchError";
    this.status = opts.status;
    this.host = opts.host;
    this.isHtml = Boolean(opts.isHtml);
    this.ssoRedirect = Boolean(opts.ssoRedirect);
    this.apiMessage = opts.apiMessage;
    this.networkError = Boolean(opts.networkError);
    this.isTimeout = Boolean(opts.isTimeout);
  }
}

function looksLikeHtml(contentType: string, body: string): boolean {
  const ct = contentType.toLowerCase();
  if (ct.includes("text/html") || ct.includes("application/xhtml")) return true;
  const trimmed = body.trimStart().slice(0, 200).toLowerCase();
  return trimmed.startsWith("<!doctype html") || trimmed.startsWith("<html") || trimmed.includes("<head>");
}

function sanitizeApiMessage(raw?: string): string {
  if (!raw) return "";
  const noHtml = raw.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim();
  return noHtml.slice(0, 160);
}

async function fetchJsonWithTimeout(
  url: string,
  headers: Record<string, string>,
  timeoutMs = 15000,
  fetchImpl: typeof fetch = fetch
): Promise<any> {
  let host = url;
  try {
    host = new URL(url).host;
  } catch {
    // keep fallback
  }

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    let res: Response;
    try {
      res = await fetchImpl(url, { headers, signal: controller.signal });
    } catch (err: any) {
      const isTimeout = err?.name === "AbortError" || /abort|timeout/i.test(String(err?.message || ""));
      throw new BitbucketFetchError({
        message: isTimeout ? "request timeout" : "network error",
        host,
        networkError: true,
        isTimeout,
      });
    }

    const contentType = res.headers?.get?.("content-type") || "";
    const text = await res.text().catch(() => "");
    const html = looksLikeHtml(contentType, text);

    if (!res.ok) {
      let apiMessage = "";
      if (!html && text.trim()) {
        try {
          const parsed = JSON.parse(text);
          apiMessage =
            parsed?.errors?.[0]?.message ||
            parsed?.error?.message ||
            parsed?.message ||
            "";
        } catch {
          apiMessage = "";
        }
      }
      throw new BitbucketFetchError({
        message: `HTTP ${res.status}`,
        status: res.status,
        host,
        isHtml: html,
        apiMessage: sanitizeApiMessage(apiMessage),
      });
    }

    if (html) {
      throw new BitbucketFetchError({
        message: "Received HTML instead of JSON",
        status: 401,
        host,
        isHtml: true,
        ssoRedirect: true,
      });
    }

    if (!text.trim()) return {};
    try {
      return JSON.parse(text);
    } catch {
      throw new BitbucketFetchError({
        message: "Invalid JSON response",
        status: res.status,
        host,
        isHtml: false,
      });
    }
  } finally {
    clearTimeout(timer);
  }
}

export function diagnoseBitbucketError(
  err: unknown,
  target: ParsedBitbucketTarget,
  authSummary: BitbucketAuthSummary
): string {
  const host =
    err instanceof BitbucketFetchError
      ? err.host
      : extractHostHint(target.baseUrl) || (target.mode === "cloud" ? "bitbucket.org" : "Bitbucket");

  if (err instanceof BitbucketFetchError) {
    if (err.networkError) {
      if (err.isTimeout) {
        return `服务端连接 ${host} 超时，请检查网络连通性或防火墙策略`;
      }
      return `服务端无法连接 ${host}，请检查网络连通性`;
    }

    if (err.status === 401 || err.status === 403 || err.ssoRedirect) {
      const hint = authSummary.hasToken ? "" : "（当前未配置 Token）";
      return `Bitbucket Token 认证失败或无该仓库读取权限，请检查个人 Access Token（Bearer）${hint}`;
    }

    if (err.status === 404) {
      if (target.mode === "cloud" || isBitbucketCloudHost(host)) {
        return `未找到仓库：当前请求了 bitbucket.org，若使用自建 Bitbucket Server 请填写服务地址（如 https://your-bitbucket-host）或在服务端配置 BITBUCKET_BASE_URL`;
      }
      return `仓库 ${target.repoDisplay} 不存在或当前 Token 无权访问（请核对项目 Key 大小写及仓库 slug）`;
    }

    if (err.status) {
      const detail = err.apiMessage && !err.isHtml ? `：${err.apiMessage}` : "";
      return `Bitbucket 服务返回 HTTP ${err.status}${detail}`;
    }
  }

  const rawMsg = sanitizeApiMessage(err instanceof Error ? err.message : String(err || ""));
  if (/fetch failed|ENOTFOUND|EAI_AGAIN|ECONNREFUSED|EHOSTUNREACH|ETIMEDOUT|abort/i.test(rawMsg)) {
    return `服务端无法连接 ${host}，请检查网络连通性`;
  }
  return `连接 ${target.repoDisplay} 失败${rawMsg ? `：${rawMsg}` : ""}`;
}

// ======================== Main Sync Orchestrator ========================

function toIsoDate(value: any): string | undefined {
  if (typeof value === "number" && Number.isFinite(value)) {
    return new Date(value).toISOString();
  }
  if (typeof value === "string" && value.trim()) {
    const d = new Date(value);
    if (!Number.isNaN(d.getTime())) return d.toISOString();
  }
  return undefined;
}

function summarizeCounts(
  branches: BitbucketBranch[],
  pullRequests: BitbucketPullRequest[],
  commits: BitbucketCommit[]
): BitbucketSyncCounts {
  let openPrs = 0;
  let mergedPrs = 0;
  let declinedPrs = 0;
  for (const pr of pullRequests) {
    const st = String(pr.state || "").toUpperCase();
    if (st === "OPEN") openPrs += 1;
    else if (st === "MERGED") mergedPrs += 1;
    else if (st === "DECLINED" || st === "SUPERSEDED") declinedPrs += 1;
  }
  return {
    branches: branches.length,
    pullRequestsTotal: pullRequests.length,
    openPrs,
    mergedPrs,
    declinedPrs,
    commits: commits.length,
  };
}

function attachBranchPrLinks(
  branches: BitbucketBranch[],
  pullRequests: BitbucketPullRequest[]
): BitbucketBranch[] {
  const bySource = new Map<string, BitbucketPullRequest>();
  for (const pr of pullRequests) {
    if (!pr.sourceBranch || pr.sourceBranch === pr.targetBranch) continue;
    const existing = bySource.get(pr.sourceBranch);
    if (!existing) {
      bySource.set(pr.sourceBranch, pr);
    } else if (existing.state !== "OPEN" && pr.state === "OPEN") {
      bySource.set(pr.sourceBranch, pr);
    }
  }
  return branches.map((b) => {
    if (b.isDefault || b.associatedPrState) return b;
    const pr = bySource.get(b.name);
    if (!pr) return b;
    return {
      ...b,
      associatedPrId: pr.id,
      associatedPrState: pr.state,
      linkedTaskIds: Array.from(new Set([...b.linkedTaskIds, ...pr.linkedTaskIds])),
    };
  });
}

function attachCommitBranchHints(
  commits: BitbucketCommit[],
  branches: BitbucketBranch[]
): BitbucketCommit[] {
  const hashToBranches = new Map<string, string[]>();
  for (const b of branches) {
    if (!b.latestCommit) continue;
    const shortHash = b.latestCommit.slice(0, 7).toLowerCase();
    const list = hashToBranches.get(shortHash) || [];
    list.push(b.name);
    hashToBranches.set(shortHash, list);
  }
  return commits.map((c) => {
    const hints = new Set<string>(hashToBranches.get(c.hash.slice(0, 7).toLowerCase()) || []);
    const mergeMatch = c.message.match(/from\s+(?:[^\s:]+:)?([^\s]+)\s+to\s+([^\s]+)/i);
    if (mergeMatch) {
      if (mergeMatch[1]) hints.add(mergeMatch[1]);
      if (mergeMatch[2]) hints.add(mergeMatch[2]);
    }
    return hints.size > 0 ? { ...c, branchHints: Array.from(hints) } : c;
  });
}

export async function syncBitbucketConnector(
  config: Record<string, any> = {},
  options: BitbucketSyncOptions = {}
): Promise<BitbucketSyncResult> {
  const now = new Date().toISOString();
  const env = options.env || process.env;
  const fetchImpl = options.fetchImpl || fetch;
  const timeoutMs = options.timeoutMs ?? 15000;

  const target = parseBitbucketTarget(config, env);
  const { headers, authSummary } = buildAuthHeaders(config, env);
  const taskIndex = buildTaskMatcherIndex(options.tasks);

  if (!target.valid) {
    return {
      status: "awaiting_config",
      mode: target.mode,
      syncedAt: now,
      repoDisplay: target.repoDisplay,
      defaultBranch: target.defaultBranch,
      baseUrl: target.baseUrl || undefined,
      browseUrl: target.browseUrl || undefined,
      auth: authSummary,
      message:
        target.reason ||
        "请绑定 Bitbucket 仓库（支持完整仓库 URL、SSH 地址或 PROJECT/repo 简写）。",
      pullRequests: [],
      branches: [],
      commits: [],
    };
  }

  try {
    if (target.mode === "cloud") {
      const apiBase = `https://api.bitbucket.org/2.0/repositories/${encodeURIComponent(
        target.ownerSlug
      )}/${encodeURIComponent(target.repoSlug)}`;

      const [repoData, prData, branchData, commitData] = await Promise.all([
        fetchJsonWithTimeout(apiBase, headers, timeoutMs, fetchImpl),
        fetchJsonWithTimeout(
          `${apiBase}/pullrequests?state=OPEN&state=MERGED&state=DECLINED&pagelen=30`,
          headers,
          timeoutMs,
          fetchImpl
        ),
        fetchJsonWithTimeout(
          `${apiBase}/refs/branches?pagelen=50&sort=-target.date`,
          headers,
          timeoutMs,
          fetchImpl
        ),
        fetchJsonWithTimeout(`${apiBase}/commits?pagelen=25`, headers, timeoutMs, fetchImpl),
      ]);

      const resolvedDefaultBranch =
        String(repoData?.mainbranch?.name || target.defaultBranch || "main").trim();
      const browseUrl =
        String(repoData?.links?.html?.href || target.browseUrl || "").trim() || undefined;
      const repoInfo: BitbucketRepoInfo = {
        name: String(repoData?.name || target.repoSlug),
        projectKey: String(repoData?.workspace?.slug || target.projectKey),
        slug: String(repoData?.slug || target.repoSlug),
        repoKind: "cloud",
        defaultBranch: resolvedDefaultBranch,
        browseUrl,
        description: repoData?.description ? String(repoData.description) : undefined,
      };
      const repoDisplay = `${repoInfo.projectKey}/${repoInfo.slug}`;

      const pullRequests: BitbucketPullRequest[] = (prData?.values || []).map((pr: any) => {
        const sourceBranch = String(pr.source?.branch?.name || "");
        const targetBranch = String(pr.destination?.branch?.name || resolvedDefaultBranch);
        const participants = Array.isArray(pr.participants) ? pr.participants : [];
        const reviewers: BitbucketReviewer[] = participants
          .filter((p: any) => p?.role === "REVIEWER")
          .map((p: any) => ({
            name: String(p.user?.display_name || p.user?.nickname || "reviewer"),
            slug: p.user?.nickname ? String(p.user.nickname) : undefined,
            approved: Boolean(p.approved),
            status:
              p.state === "changes_requested"
                ? "NEEDS_WORK"
                : p.approved
                ? "APPROVED"
                : "UNAPPROVED",
          }));

        return {
          id: String(pr.id),
          title: String(pr.title || ""),
          state: String(pr.state || "OPEN").toUpperCase(),
          author: String(pr.author?.display_name || pr.author?.nickname || "unknown"),
          sourceBranch,
          targetBranch,
          url: pr.links?.html?.href || undefined,
          createdAt: toIsoDate(pr.created_on),
          updatedAt: toIsoDate(pr.updated_on),
          commentCount: typeof pr.comment_count === "number" ? pr.comment_count : undefined,
          reviewers,
          linkedTaskIds: extractLinkedTaskIds(
            [pr.title, sourceBranch, pr.description],
            taskIndex
          ),
        };
      });

      const rawBranches: BitbucketBranch[] = (branchData?.values || []).map((b: any) => {
        const name = String(b.name || "");
        const msg = String(b.target?.message || "").split("\n")[0];
        return {
          name,
          isDefault: name === resolvedDefaultBranch,
          latestCommit: String(b.target?.hash || "").slice(0, 7) || undefined,
          latestCommitMessage: msg || undefined,
          latestCommitAuthor:
            String(b.target?.author?.user?.display_name || b.target?.author?.raw || "").trim() ||
            undefined,
          latestCommitAt: toIsoDate(b.target?.date),
          linkedTaskIds: extractLinkedTaskIds([name, msg], taskIndex),
        };
      });
      const branches = attachBranchPrLinks(rawBranches, pullRequests);

      const rawCommits: BitbucketCommit[] = (commitData?.values || []).map((c: any) => {
        const message = String(c.message || "").split("\n")[0];
        return {
          hash: String(c.hash || "").slice(0, 7),
          message,
          author: String(c.author?.user?.display_name || c.author?.raw || "unknown"),
          date: toIsoDate(c.date),
          linkedTaskIds: extractLinkedTaskIds([message], taskIndex),
        };
      });
      const commits = attachCommitBranchHints(rawCommits, branches);
      const counts = summarizeCounts(branches, pullRequests, commits);

      return {
        status: "connected",
        mode: "cloud",
        syncedAt: now,
        repoDisplay,
        defaultBranch: resolvedDefaultBranch,
        baseUrl: "https://bitbucket.org",
        browseUrl,
        repo: repoInfo,
        counts,
        auth: authSummary,
        message: `已同步 Bitbucket Cloud · ${counts.branches} 条分支 · ${counts.openPrs} 开放 / ${counts.mergedPrs} 已合并 PR · ${counts.commits} 条提交`,
        pullRequests,
        branches,
        commits,
      };
    }

    // Bitbucket Server / Data Center REST API 1.0
    const repoPathSegment =
      target.repoKind === "user"
        ? `users/${encodeURIComponent(target.ownerSlug)}/repos/${encodeURIComponent(target.repoSlug)}`
        : `projects/${encodeURIComponent(target.ownerSlug)}/repos/${encodeURIComponent(target.repoSlug)}`;
    const apiBase = `${target.baseUrl}/rest/api/1.0/${repoPathSegment}`;

    const [repoData, defaultBranchData, branchData, prData, commitData] = await Promise.all([
      fetchJsonWithTimeout(apiBase, headers, timeoutMs, fetchImpl),
      fetchJsonWithTimeout(`${apiBase}/branches/default`, headers, timeoutMs, fetchImpl).catch(
        () => null
      ),
      fetchJsonWithTimeout(
        `${apiBase}/branches?details=true&orderBy=MODIFICATION&limit=50`,
        headers,
        timeoutMs,
        fetchImpl
      ),
      fetchJsonWithTimeout(
        `${apiBase}/pull-requests?state=ALL&order=NEWEST&limit=30`,
        headers,
        timeoutMs,
        fetchImpl
      ),
      fetchJsonWithTimeout(`${apiBase}/commits?limit=25`, headers, timeoutMs, fetchImpl),
    ]);

    const rawBranchesList: any[] = Array.isArray(branchData?.values) ? branchData.values : [];
    const defaultFromList = rawBranchesList.find((b) => Boolean(b?.isDefault))?.displayId;
    const resolvedDefaultBranch = String(
      defaultBranchData?.displayId || defaultFromList || target.defaultBranch || "main"
    ).trim();

    const canonicalProjectKey =
      target.repoKind === "user"
        ? `~${target.ownerSlug}`
        : String(repoData?.project?.key || target.projectKey);
    const canonicalSlug = String(repoData?.slug || target.repoSlug);
    const browseUrl =
      String(
        repoData?.links?.self?.[0]?.href ||
          buildBitbucketBrowseUrl(
            "server",
            target.baseUrl,
            target.repoKind,
            target.repoKind === "user" ? target.ownerSlug : canonicalProjectKey,
            canonicalSlug
          )
      ).trim() || undefined;

    const repoInfo: BitbucketRepoInfo = {
      name: String(repoData?.name || canonicalSlug),
      projectKey: canonicalProjectKey,
      slug: canonicalSlug,
      repoKind: target.repoKind,
      defaultBranch: resolvedDefaultBranch,
      browseUrl,
      description: repoData?.description ? String(repoData.description) : undefined,
    };
    const repoDisplay = `${canonicalProjectKey}/${canonicalSlug}`;
    const prBaseWebUrl =
      browseUrl?.replace(/\/browse\/?$/, "") ||
      `${target.baseUrl}/${target.repoKind === "user" ? "users" : "projects"}/${encodeURIComponent(
        target.repoKind === "user" ? target.ownerSlug : canonicalProjectKey
      )}/repos/${encodeURIComponent(canonicalSlug)}`;

    const pullRequests: BitbucketPullRequest[] = (prData?.values || []).map((pr: any) => {
      const sourceBranch = String(pr.fromRef?.displayId || "");
      const targetBranch = String(pr.toRef?.displayId || resolvedDefaultBranch);
      const reviewers: BitbucketReviewer[] = (Array.isArray(pr.reviewers) ? pr.reviewers : []).map(
        (rv: any) => ({
          name: String(rv.user?.displayName || rv.user?.name || "reviewer"),
          slug: rv.user?.slug ? String(rv.user.slug) : undefined,
          approved: Boolean(rv.approved),
          status: String(
            rv.status || (rv.approved ? "APPROVED" : "UNAPPROVED")
          ).toUpperCase(),
        })
      );
      const commentCount =
        typeof pr.properties?.commentCount === "number" ? pr.properties.commentCount : undefined;

      return {
        id: String(pr.id),
        title: String(pr.title || ""),
        state: String(pr.state || "OPEN").toUpperCase(),
        author: String(pr.author?.user?.displayName || pr.author?.user?.name || "unknown"),
        sourceBranch,
        targetBranch,
        sourceCommit: pr.fromRef?.latestCommit ? String(pr.fromRef.latestCommit) : undefined,
        targetCommit: pr.toRef?.latestCommit ? String(pr.toRef.latestCommit) : undefined,
        mergeOutcome: pr.properties?.mergeResult?.outcome
          ? String(pr.properties.mergeResult.outcome).toUpperCase()
          : undefined,
        url: pr.links?.self?.[0]?.href || `${prBaseWebUrl}/pull-requests/${pr.id}`,
        createdAt: toIsoDate(pr.createdDate),
        updatedAt: toIsoDate(pr.updatedDate),
        commentCount,
        reviewers,
        linkedTaskIds: extractLinkedTaskIds(
          [pr.title, sourceBranch, pr.description],
          taskIndex
        ),
      };
    });

    const rawBranches: BitbucketBranch[] = rawBranchesList.map((b: any) => {
      const name = String(b.displayId || "");
      const meta = b.metadata && typeof b.metadata === "object" ? b.metadata : {};
      const commitMeta =
        meta["com.atlassian.bitbucket.server.bitbucket-branch:latest-commit-metadata"] || null;
      const prMeta =
        meta["com.atlassian.bitbucket.server.bitbucket-ref-metadata:outgoing-pull-request-metadata"]
          ?.pullRequest || null;

      const latestCommitMessage = commitMeta?.message
        ? String(commitMeta.message).split("\n")[0]
        : undefined;
      const latestCommitAuthor = commitMeta?.author
        ? String(commitMeta.author.displayName || commitMeta.author.name || "").trim() || undefined
        : undefined;
      const latestCommitAt = toIsoDate(
        commitMeta?.authorTimestamp ?? commitMeta?.committerTimestamp
      );

      return {
        name,
        isDefault: Boolean(b.isDefault || name === resolvedDefaultBranch),
        latestCommit: String(commitMeta?.displayId || b.latestCommit || "").slice(0, 7) || undefined,
        latestCommitMessage,
        latestCommitAuthor,
        latestCommitAt,
        associatedPrId: prMeta?.id !== undefined ? String(prMeta.id) : undefined,
        associatedPrState: prMeta?.state ? String(prMeta.state).toUpperCase() : undefined,
        linkedTaskIds: extractLinkedTaskIds([name, latestCommitMessage], taskIndex),
      };
    });
    const branches = attachBranchPrLinks(rawBranches, pullRequests);

    const rawCommits: BitbucketCommit[] = (commitData?.values || []).map((c: any) => {
      const fullMessage = String(c.message || "");
      const message = fullMessage.split("\n")[0];
      return {
        hash: String(c.displayId || c.id || "").slice(0, 7),
        message,
        author: String(c.author?.displayName || c.author?.name || "unknown"),
        date: toIsoDate(c.authorTimestamp ?? c.committerTimestamp),
        linkedTaskIds: extractLinkedTaskIds([fullMessage], taskIndex),
      };
    });
    const commits = attachCommitBranchHints(rawCommits, branches);
    const counts = summarizeCounts(branches, pullRequests, commits);

    return {
      status: "connected",
      mode: "server",
      syncedAt: now,
      repoDisplay,
      defaultBranch: resolvedDefaultBranch,
      baseUrl: target.baseUrl,
      browseUrl,
      repo: repoInfo,
      counts,
      auth: authSummary,
      message: `已同步 Bitbucket Server · ${counts.branches} 条分支 · ${counts.openPrs} 开放 / ${counts.mergedPrs} 已合并 PR · ${counts.commits} 条提交`,
      pullRequests,
      branches,
      commits,
    };
  } catch (err: unknown) {
    return {
      status: "error",
      mode: target.mode,
      syncedAt: now,
      repoDisplay: target.repoDisplay,
      defaultBranch: target.defaultBranch,
      baseUrl: target.baseUrl || undefined,
      browseUrl: target.browseUrl || undefined,
      auth: authSummary,
      message: diagnoseBitbucketError(err, target, authSummary),
      pullRequests: [],
      branches: [],
      commits: [],
    };
  }
}

// ======================== PR Eval Gate Helpers (Diff, Merge Check, Clone & Build Status) ========================

export interface BitbucketPrEvalContext {
  prId: string;
  title: string;
  state: string;
  sourceBranch: string;
  targetBranch: string;
  sourceCommit: string;
  targetCommit: string;
  mergeOutcome: string;
  conflicted: boolean;
  changedFiles: string[];
  prUrl?: string;
}

export interface BitbucketGitCloneConfig {
  mode: "cloud" | "server";
  cloneUrl: string;
  authHeader?: string;
  projectKey: string;
  repoSlug: string;
  defaultBranch: string;
  baseUrl: string;
}

export function resolveBitbucketGitCloneConfig(
  nodeConfig: Record<string, any> | undefined,
  env: NodeJS.ProcessEnv = process.env
): BitbucketGitCloneConfig | null {
  const cfg = nodeConfig || {};
  const target = parseBitbucketTarget(cfg, env);
  if (!target.valid) return null;
  const { headers } = buildAuthHeaders(cfg, env);

  if (target.mode === "cloud") {
    return {
      mode: "cloud",
      cloneUrl: `https://bitbucket.org/${encodeURIComponent(target.projectKey)}/${encodeURIComponent(
        target.repoSlug
      )}.git`,
      authHeader: headers.Authorization,
      projectKey: target.projectKey,
      repoSlug: target.repoSlug,
      defaultBranch: target.defaultBranch,
      baseUrl: target.baseUrl,
    };
  }

  const scmOwner =
    target.repoKind === "user"
      ? `~${encodeURIComponent(target.ownerSlug.replace(/^~/, ""))}`
      : encodeURIComponent(target.projectKey.toLowerCase());

  return {
    mode: "server",
    cloneUrl: `${target.baseUrl}/scm/${scmOwner}/${encodeURIComponent(target.repoSlug)}.git`,
    authHeader: headers.Authorization,
    projectKey: target.projectKey,
    repoSlug: target.repoSlug,
    defaultBranch: target.defaultBranch,
    baseUrl: target.baseUrl,
  };
}

export async function fetchBitbucketPrEvalContext(
  nodeConfig: Record<string, any> | undefined,
  prId: string,
  options: { env?: NodeJS.ProcessEnv; fetchImpl?: typeof fetch; timeoutMs?: number } = {}
): Promise<BitbucketPrEvalContext> {
  const cfg = nodeConfig || {};
  const env = options.env || process.env;
  const fetchImpl = options.fetchImpl || fetch;
  const timeoutMs = options.timeoutMs ?? 15_000;
  const target = parseBitbucketTarget(cfg, env);
  if (!target.valid) {
    throw new Error(target.reason || "Bitbucket 仓库未正确配置");
  }
  const { headers } = buildAuthHeaders(cfg, env);

  if (target.mode === "cloud") {
    const apiBase = `https://api.bitbucket.org/2.0/repositories/${encodeURIComponent(
      target.projectKey
    )}/${encodeURIComponent(target.repoSlug)}`;
    const [pr, diffstat] = await Promise.all([
      fetchJsonWithTimeout(`${apiBase}/pullrequests/${encodeURIComponent(prId)}`, headers, timeoutMs, fetchImpl),
      fetchJsonWithTimeout(
        `${apiBase}/pullrequests/${encodeURIComponent(prId)}/diffstat?pagelen=200`,
        headers,
        timeoutMs,
        fetchImpl
      ).catch(() => ({ values: [] })),
    ]);
    const changedFiles: string[] = Array.from(
      new Set(
        (diffstat?.values || [])
          .map((d: any) => String(d?.new?.path || d?.old?.path || "").trim())
          .filter(Boolean)
      )
    );
    return {
      prId: String(pr?.id || prId),
      title: String(pr?.title || `PR #${prId}`),
      state: String(pr?.state || "OPEN").toUpperCase(),
      sourceBranch: String(pr?.source?.branch?.name || ""),
      targetBranch: String(pr?.destination?.branch?.name || target.defaultBranch),
      sourceCommit: String(pr?.source?.commit?.hash || ""),
      targetCommit: String(pr?.destination?.commit?.hash || ""),
      mergeOutcome: "CLEAN",
      conflicted: false,
      changedFiles,
      prUrl: pr?.links?.html?.href,
    };
  }

  const ownerPath =
    target.repoKind === "user"
      ? `users/${encodeURIComponent(target.ownerSlug)}`
      : `projects/${encodeURIComponent(target.projectKey)}`;
  const apiBase = `${target.baseUrl}/rest/api/1.0/${ownerPath}/repos/${encodeURIComponent(
    target.repoSlug
  )}`;

  const [pr, changesRes, mergeRes] = await Promise.all([
    fetchJsonWithTimeout(
      `${apiBase}/pull-requests/${encodeURIComponent(prId)}`,
      headers,
      timeoutMs,
      fetchImpl
    ),
    fetchJsonWithTimeout(
      `${apiBase}/pull-requests/${encodeURIComponent(prId)}/changes?limit=250`,
      headers,
      timeoutMs,
      fetchImpl
    ).catch(() => ({ values: [] })),
    fetchJsonWithTimeout(
      `${apiBase}/pull-requests/${encodeURIComponent(prId)}/merge`,
      headers,
      timeoutMs,
      fetchImpl
    ).catch(() => null),
  ]);

  const changedFiles: string[] = Array.from(
    new Set(
      (changesRes?.values || [])
        .map((c: any) => String(c?.path?.toString || c?.srcPath?.toString || "").trim())
        .filter(Boolean)
    )
  );
  const outcome = String(
    mergeRes?.outcome || pr?.properties?.mergeResult?.outcome || "CLEAN"
  ).toUpperCase();
  const conflicted = Boolean(mergeRes?.conflicted || outcome === "CONFLICTED");

  return {
    prId: String(pr?.id || prId),
    title: String(pr?.title || `PR #${prId}`),
    state: String(pr?.state || "OPEN").toUpperCase(),
    sourceBranch: String(pr?.fromRef?.displayId || ""),
    targetBranch: String(pr?.toRef?.displayId || target.defaultBranch),
    sourceCommit: String(pr?.fromRef?.latestCommit || ""),
    targetCommit: String(pr?.toRef?.latestCommit || ""),
    mergeOutcome: outcome,
    conflicted,
    changedFiles,
    prUrl: pr?.links?.self?.[0]?.href,
  };
}

export async function postBitbucketBuildStatus(
  nodeConfig: Record<string, any> | undefined,
  commitSha: string,
  payload: {
    state: "INPROGRESS" | "SUCCESSFUL" | "FAILED";
    key: string;
    name: string;
    url: string;
    description: string;
  },
  options: { env?: NodeJS.ProcessEnv; fetchImpl?: typeof fetch; timeoutMs?: number } = {}
): Promise<{ ok: boolean; error?: string }> {
  if (!commitSha) return { ok: false, error: "missing commitSha" };
  const cfg = nodeConfig || {};
  const env = options.env || process.env;
  const fetchImpl = options.fetchImpl || fetch;
  const timeoutMs = options.timeoutMs ?? 10_000;
  const target = parseBitbucketTarget(cfg, env);
  if (!target.valid) return { ok: false, error: target.reason || "invalid target" };
  const { headers } = buildAuthHeaders(cfg, env);

  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
      const endpoint =
        target.mode === "cloud"
          ? `https://api.bitbucket.org/2.0/repositories/${encodeURIComponent(
              target.projectKey
            )}/${encodeURIComponent(target.repoSlug)}/commit/${encodeURIComponent(
              commitSha
            )}/statuses/build`
          : `${target.baseUrl}/rest/build-status/1.0/commits/${encodeURIComponent(commitSha)}`;

      const res = await fetchImpl(endpoint, {
        method: "POST",
        headers: {
          ...headers,
          "Content-Type": "application/json",
        },
        body: JSON.stringify(payload),
        signal: controller.signal,
      });
      if (!res.ok) {
        const text = await res.text().catch(() => "");
        return { ok: false, error: `HTTP ${res.status}: ${text.slice(0, 160)}` };
      }
      return { ok: true };
    } finally {
      clearTimeout(timer);
    }
  } catch (err: any) {
    return { ok: false, error: err?.message || "build status request failed" };
  }
}
