export interface BitbucketPullRequest {
  id: string;
  title: string;
  state: "OPEN" | "MERGED" | "DECLINED" | string;
  author: string;
  sourceBranch: string;
  targetBranch: string;
  url?: string;
  updatedAt?: string;
  linkedTaskIds: string[];
}

export interface BitbucketBranch {
  name: string;
  isDefault?: boolean;
  latestCommit?: string;
  linkedTaskIds: string[];
}

export interface BitbucketCommit {
  hash: string;
  message: string;
  author: string;
  date?: string;
  linkedTaskIds: string[];
}

export interface BitbucketSyncResult {
  status: "connected" | "awaiting_config" | "error";
  mode: "cloud" | "server";
  syncedAt: string;
  repoDisplay: string;
  defaultBranch: string;
  message?: string;
  pullRequests: BitbucketPullRequest[];
  branches: BitbucketBranch[];
  commits: BitbucketCommit[];
}

function extractTaskIds(...texts: Array<string | undefined>): string[] {
  const found = new Set<string>();
  for (const t of texts) {
    if (!t) continue;
    const matches = t.match(/\bT-\d+\b/gi);
    if (matches) {
      for (const m of matches) found.add(m.toUpperCase());
    }
  }
  return Array.from(found);
}

function buildAuthHeaders(config: Record<string, any>): Record<string, string> {
  const headers: Record<string, string> = { Accept: "application/json" };
  const tokenEnvName = typeof config.tokenEnv === "string" && config.tokenEnv.trim()
    ? config.tokenEnv.trim()
    : "BITBUCKET_TOKEN";
  const token = process.env[tokenEnvName] || process.env.BITBUCKET_TOKEN || "";
  const username = String(config.username || process.env.BITBUCKET_USERNAME || "").trim();
  const appPassword = process.env.BITBUCKET_APP_PASSWORD || "";

  if (token) {
    headers.Authorization = `Bearer ${token}`;
  } else if (username && appPassword) {
    headers.Authorization = `Basic ${Buffer.from(`${username}:${appPassword}`).toString("base64")}`;
  }
  return headers;
}

async function fetchJsonWithTimeout(url: string, headers: Record<string, string>, timeoutMs = 10000): Promise<any> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(url, { headers, signal: controller.signal });
    if (!res.ok) {
      const body = await res.text().catch(() => "");
      throw new Error(`HTTP ${res.status} ${body.slice(0, 140)}`.trim());
    }
    return await res.json();
  } finally {
    clearTimeout(timer);
  }
}

export async function syncBitbucketConnector(
  config: Record<string, any> = {}
): Promise<BitbucketSyncResult> {
  const now = new Date().toISOString();
  const rawBaseUrl = String(config.baseUrl || process.env.BITBUCKET_BASE_URL || "").trim().replace(/\/+$/, "");
  const workspaceOrProject = String(
    config.projectKey || config.workspace || process.env.BITBUCKET_PROJECT || process.env.BITBUCKET_WORKSPACE || ""
  ).trim();
  const repoSlug = String(config.repoSlug || config.repo || process.env.BITBUCKET_REPO || "").trim();
  const defaultBranch = String(config.defaultBranch || "main").trim();

  const isCloud = !rawBaseUrl || rawBaseUrl.includes("bitbucket.org");
  const mode: "cloud" | "server" = isCloud ? "cloud" : "server";
  const repoDisplay = workspaceOrProject && repoSlug
    ? `${workspaceOrProject}/${repoSlug}`
    : repoSlug || workspaceOrProject || "未绑定仓库";

  if (!workspaceOrProject || !repoSlug) {
    return {
      status: "awaiting_config",
      mode,
      syncedAt: now,
      repoDisplay,
      defaultBranch,
      message: "请配置 Bitbucket 服务地址（Cloud 或自建 Server/DC）、项目/Workspace 与仓库 Slug，或直接在底部告诉 Moot 仓库地址。",
      pullRequests: [],
      branches: [{ name: defaultBranch, isDefault: true, linkedTaskIds: [] }],
      commits: [],
    };
  }

  const headers = buildAuthHeaders(config);

  try {
    if (mode === "cloud") {
      const apiBase = `https://api.bitbucket.org/2.0/repositories/${encodeURIComponent(
        workspaceOrProject
      )}/${encodeURIComponent(repoSlug)}`;
      const [prData, branchData, commitData] = await Promise.all([
        fetchJsonWithTimeout(`${apiBase}/pullrequests?state=OPEN&pagelen=12`, headers),
        fetchJsonWithTimeout(`${apiBase}/refs/branches?pagelen=12`, headers),
        fetchJsonWithTimeout(`${apiBase}/commits?pagelen=10`, headers),
      ]);

      const pullRequests: BitbucketPullRequest[] = (prData?.values || []).map((pr: any) => ({
        id: String(pr.id),
        title: String(pr.title || ""),
        state: String(pr.state || "OPEN"),
        author: String(pr.author?.display_name || pr.author?.nickname || "unknown"),
        sourceBranch: String(pr.source?.branch?.name || ""),
        targetBranch: String(pr.destination?.branch?.name || defaultBranch),
        url: pr.links?.html?.href,
        updatedAt: pr.updated_on,
        linkedTaskIds: extractTaskIds(pr.title, pr.source?.branch?.name, pr.description),
      }));

      const branches: BitbucketBranch[] = (branchData?.values || []).map((b: any) => ({
        name: String(b.name || ""),
        isDefault: b.name === defaultBranch,
        latestCommit: String(b.target?.hash || "").slice(0, 7),
        linkedTaskIds: extractTaskIds(b.name, b.target?.message),
      }));

      const commits: BitbucketCommit[] = (commitData?.values || []).map((c: any) => ({
        hash: String(c.hash || "").slice(0, 7),
        message: String(c.message || "").split("\n")[0],
        author: String(c.author?.user?.display_name || c.author?.raw || "unknown"),
        date: c.date,
        linkedTaskIds: extractTaskIds(c.message),
      }));

      return {
        status: "connected",
        mode: "cloud",
        syncedAt: now,
        repoDisplay,
        defaultBranch,
        message: `已同步 Bitbucket Cloud · ${pullRequests.length} 个开放 PR · ${branches.length} 条分支`,
        pullRequests,
        branches,
        commits,
      };
    }

    // Bitbucket Server / Data Center REST API 1.0
    const apiBase = `${rawBaseUrl}/rest/api/1.0/projects/${encodeURIComponent(
      workspaceOrProject
    )}/repos/${encodeURIComponent(repoSlug)}`;
    const [prData, branchData, commitData] = await Promise.all([
      fetchJsonWithTimeout(`${apiBase}/pull-requests?state=OPEN&limit=12`, headers),
      fetchJsonWithTimeout(`${apiBase}/branches?limit=12`, headers),
      fetchJsonWithTimeout(`${apiBase}/commits?limit=10`, headers),
    ]);

    const pullRequests: BitbucketPullRequest[] = (prData?.values || []).map((pr: any) => ({
      id: String(pr.id),
      title: String(pr.title || ""),
      state: String(pr.state || "OPEN"),
      author: String(pr.author?.user?.displayName || pr.author?.user?.name || "unknown"),
      sourceBranch: String(pr.fromRef?.displayId || ""),
      targetBranch: String(pr.toRef?.displayId || defaultBranch),
      url: pr.links?.self?.[0]?.href,
      updatedAt: pr.updatedDate ? new Date(pr.updatedDate).toISOString() : undefined,
      linkedTaskIds: extractTaskIds(pr.title, pr.fromRef?.displayId, pr.description),
    }));

    const branches: BitbucketBranch[] = (branchData?.values || []).map((b: any) => ({
      name: String(b.displayId || ""),
      isDefault: Boolean(b.isDefault || b.displayId === defaultBranch),
      latestCommit: String(b.latestCommit || "").slice(0, 7),
      linkedTaskIds: extractTaskIds(b.displayId),
    }));

    const commits: BitbucketCommit[] = (commitData?.values || []).map((c: any) => ({
      hash: String(c.displayId || c.id || "").slice(0, 7),
      message: String(c.message || "").split("\n")[0],
      author: String(c.author?.displayName || c.author?.name || "unknown"),
      date: c.authorTimestamp ? new Date(c.authorTimestamp).toISOString() : undefined,
      linkedTaskIds: extractTaskIds(c.message),
    }));

    return {
      status: "connected",
      mode: "server",
      syncedAt: now,
      repoDisplay,
      defaultBranch,
      message: `已同步 Bitbucket Server · ${pullRequests.length} 个开放 PR · ${branches.length} 条分支`,
      pullRequests,
      branches,
      commits,
    };
  } catch (err: any) {
    return {
      status: "error",
      mode,
      syncedAt: now,
      repoDisplay,
      defaultBranch,
      message: `连接 ${repoDisplay} 失败：${err?.message || String(err)}（请检查地址、网络可达性或服务端环境变量 ${config.tokenEnv || "BITBUCKET_TOKEN"}）`,
      pullRequests: [],
      branches: [],
      commits: [],
    };
  }
}
