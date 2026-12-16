import test from "node:test";
import assert from "node:assert/strict";
import {
  normalizeBitbucketConfigForStorage,
  parseBitbucketTarget,
  redactBitbucketConfig,
  redactNodeForClient,
  syncBitbucketConnector,
} from "../src/connectors/bitbucket.js";
import type { SpatialFlowNode } from "../src/types.js";

function mockResponse(body: unknown, init: { status?: number; contentType?: string } = {}): Response {
  const status = init.status ?? 200;
  const contentType = init.contentType ?? "application/json";
  const text = typeof body === "string" ? body : JSON.stringify(body);
  return new Response(text, {
    status,
    headers: { "content-type": contentType },
  });
}

test("parseBitbucketTarget parses self-hosted URLs, personal forks, SSH clone URLs, Cloud URLs, and shorthands", () => {
  // 1. Self-hosted project browse URL
  const projUrl = parseBitbucketTarget({
    repoUrl: "https://git.example.test/projects/PLAT/repos/order-hub/browse",
  }, {});
  assert.equal(projUrl.valid, true);
  assert.equal(projUrl.mode, "server");
  assert.equal(projUrl.repoKind, "project");
  assert.equal(projUrl.baseUrl, "https://git.example.test");
  assert.equal(projUrl.projectKey, "PLAT");
  assert.equal(projUrl.ownerSlug, "PLAT");
  assert.equal(projUrl.repoSlug, "order-hub");
  assert.equal(projUrl.browseUrl, "https://git.example.test/projects/PLAT/repos/order-hub/browse");

  // 2. Self-hosted personal repo URL
  const userUrl = parseBitbucketTarget({
    repoUrl: "https://git.example.test/users/alice/repos/order-hub",
  }, {});
  assert.equal(userUrl.valid, true);
  assert.equal(userUrl.mode, "server");
  assert.equal(userUrl.repoKind, "user");
  assert.equal(userUrl.projectKey, "~alice");
  assert.equal(userUrl.ownerSlug, "alice");
  assert.equal(userUrl.repoSlug, "order-hub");
  assert.equal(userUrl.browseUrl, "https://git.example.test/users/alice/repos/order-hub/browse");

  // 3. SSH clone URL (project)
  const sshProj = parseBitbucketTarget({
    repoUrl: "ssh://git@git.example.test:7999/plat/order-hub.git",
  }, {});
  assert.equal(sshProj.valid, true);
  assert.equal(sshProj.mode, "server");
  assert.equal(sshProj.repoKind, "project");
  assert.equal(sshProj.baseUrl, "https://git.example.test");
  assert.equal(sshProj.projectKey, "PLAT");
  assert.equal(sshProj.repoSlug, "order-hub");

  // 4. SSH clone URL (personal fork ~alice)
  const sshUser = parseBitbucketTarget({
    repoUrl: "ssh://git@git.example.test:7999/~alice/order-hub.git",
  }, {});
  assert.equal(sshUser.valid, true);
  assert.equal(sshUser.mode, "server");
  assert.equal(sshUser.repoKind, "user");
  assert.equal(sshUser.projectKey, "~alice");
  assert.equal(sshUser.ownerSlug, "alice");
  assert.equal(sshUser.repoSlug, "order-hub");

  // 5. Shorthand with server BITBUCKET_BASE_URL -> auto Server mode
  const shortServer = parseBitbucketTarget(
    { repoUrl: "PLAT/order-hub" },
    { BITBUCKET_BASE_URL: "https://git.example.test/" }
  );
  assert.equal(shortServer.valid, true);
  assert.equal(shortServer.mode, "server");
  assert.equal(shortServer.baseUrl, "https://git.example.test");
  assert.equal(shortServer.repoDisplay, "PLAT/order-hub");

  // 6. Shorthand personal fork with BITBUCKET_BASE_URL -> user repoKind
  const shortUser = parseBitbucketTarget(
    { projectKey: "~alice", repoSlug: "order-hub" },
    { BITBUCKET_BASE_URL: "https://git.example.test" }
  );
  assert.equal(shortUser.valid, true);
  assert.equal(shortUser.mode, "server");
  assert.equal(shortUser.repoKind, "user");
  assert.equal(shortUser.ownerSlug, "alice");

  // 7. Shorthand without BITBUCKET_BASE_URL -> auto Cloud mode
  const shortCloud = parseBitbucketTarget({ projectKey: "acme-team", repoSlug: "web-app" }, {});
  assert.equal(shortCloud.valid, true);
  assert.equal(shortCloud.mode, "cloud");
  assert.equal(shortCloud.repoKind, "cloud");
  assert.equal(shortCloud.baseUrl, "https://bitbucket.org");

  // 8. Explicit Cloud URL overrides BITBUCKET_BASE_URL
  const explicitCloud = parseBitbucketTarget(
    { repoUrl: "https://bitbucket.org/acme-team/web-app/src/main" },
    { BITBUCKET_BASE_URL: "https://git.example.test" }
  );
  assert.equal(explicitCloud.valid, true);
  assert.equal(explicitCloud.mode, "cloud");
  assert.equal(explicitCloud.projectKey, "acme-team");
  assert.equal(explicitCloud.repoSlug, "web-app");

  // 9. Embedded credentials in URL are stripped
  const credsUrl = parseBitbucketTarget(
    { repoUrl: "https://user:supersecret@git.example.test/scm/plat/order-hub.git" },
    {}
  );
  assert.equal(credsUrl.baseUrl, "https://git.example.test");
  assert.equal(credsUrl.browseUrl.includes("supersecret"), false);
});

test("syncBitbucketConnector routes self-hosted Bitbucket Server 1.0 (project & user repos), authenticates Bearer, and normalizes PR/branches/commits", async () => {
  const requests: Array<{ url: string; auth: string | null }> = [];
  const fakeFetch: typeof fetch = async (input, init) => {
    const url = String(input);
    const headers = new Headers(init?.headers);
    requests.push({ url, auth: headers.get("authorization") });

    if (url.endsWith("/rest/api/1.0/projects/PLAT/repos/order-hub")) {
      return mockResponse({
        slug: "order-hub",
        name: "order-hub",
        description: "Order core monorepo",
        project: { key: "PLAT" },
        links: { self: [{ href: "https://git.example.test/projects/PLAT/repos/order-hub/browse" }] },
      });
    }
    if (url.endsWith("/branches/default")) {
      return mockResponse({ displayId: "dev", isDefault: true });
    }
    if (url.includes("/branches?details=true&orderBy=MODIFICATION&limit=50")) {
      return mockResponse({
        values: [
          {
            displayId: "dev",
            isDefault: true,
            latestCommit: "cc568471d5929b5",
            metadata: {
              "com.atlassian.bitbucket.server.bitbucket-branch:latest-commit-metadata": {
                displayId: "cc56847",
                message: "Merge pull request #12 from feat/T-002-hmac-verify to dev",
                author: { displayName: "Levy" },
                authorTimestamp: 1797405247000,
              },
            },
          },
          {
            displayId: "feat/skill-loader",
            isDefault: false,
            latestCommit: "9a12bc34def5678",
            metadata: {
              "com.atlassian.bitbucket.server.bitbucket-branch:latest-commit-metadata": {
                displayId: "9a12bc3",
                message: "feat: progressive SkillLoader mount",
                author: { displayName: "Anner" },
                authorTimestamp: 1797406000000,
              },
            },
          },
        ],
      });
    }
    if (url.includes("/pull-requests?state=ALL&order=NEWEST&limit=30")) {
      return mockResponse({
        values: [
          {
            id: 15,
            title: "feat(runtime): 接入 SkillLoader 沙箱只读挂载闭环",
            state: "OPEN",
            author: { user: { displayName: "Anner" } },
            fromRef: { displayId: "feat/skill-loader" },
            toRef: { displayId: "dev" },
            createdDate: 1797405708000,
            updatedDate: 1797405709000,
            properties: { commentCount: 7 },
            reviewers: [
              { user: { displayName: "Levy", slug: "levy" }, approved: true, status: "APPROVED" },
              { user: { displayName: "Coral", slug: "coral" }, approved: false, status: "NEEDS_WORK" },
            ],
            links: { self: [{ href: "https://git.example.test/projects/PLAT/repos/order-hub/pull-requests/15" }] },
          },
          {
            id: 12,
            title: "feat(payment): HMAC 验签与防重放 [T-002]",
            state: "MERGED",
            author: { user: { displayName: "Levy" } },
            fromRef: { displayId: "feat/T-002-hmac-verify" },
            toRef: { displayId: "dev" },
            updatedDate: 1797405247000,
            properties: { commentCount: 3 },
            reviewers: [
              { user: { displayName: "Anner", slug: "anner" }, approved: true, status: "APPROVED" },
            ],
            links: { self: [{ href: "https://git.example.test/projects/PLAT/repos/order-hub/pull-requests/12" }] },
          },
        ],
      });
    }
    if (url.includes("/commits?limit=25")) {
      return mockResponse({
        values: [
          {
            id: "cc568471d5929b5",
            displayId: "cc56847",
            message: "Merge pull request #12 from feat/T-002-hmac-verify to dev\n\ndetails",
            author: { displayName: "Levy" },
            authorTimestamp: 1797405247000,
          },
        ],
      });
    }
    return mockResponse({ message: "Not found" }, { status: 404 });
  };

  const secretToken = "mock-server-pat-token-123456";
  const result = await syncBitbucketConnector(
    { projectKey: "PLAT", repoSlug: "order-hub" },
    {
      env: {
        BITBUCKET_BASE_URL: "https://git.example.test",
        BITBUCKET_TOKEN: secretToken,
      },
      fetchImpl: fakeFetch,
      tasks: [
        {
          id: "T-002",
          handwritten_summary: "实现支付回调 HMAC 验签",
          body: "",
          owned_paths: ["src/payment/hmac.ts"],
          prd_refs: [],
        },
        {
          id: "T-014",
          handwritten_summary: "接入 SkillLoader 与沙箱只读挂载闭环",
          body: "",
          owned_paths: ["src/runtime/skill-loader.ts"],
          prd_refs: [],
        },
      ],
    }
  );

  assert.equal(result.status, "connected");
  assert.equal(result.mode, "server");
  assert.equal(result.repoDisplay, "PLAT/order-hub");
  assert.equal(result.defaultBranch, "dev");
  assert.equal(result.browseUrl, "https://git.example.test/projects/PLAT/repos/order-hub/browse");
  assert.equal(result.counts?.branches, 2);
  assert.equal(result.counts?.openPrs, 1);
  assert.equal(result.counts?.mergedPrs, 1);
  assert.equal(result.counts?.commits, 1);
  assert.equal(result.auth?.hasToken, true);
  assert.equal(result.auth?.usingServerToken, true);
  assert.equal(result.auth?.serverDefaultBaseUrlHint, "git.example.test");

  // Verify Bearer auth was sent
  assert.ok(requests.length >= 4);
  for (const r of requests) {
    assert.equal(r.auth, `Bearer ${secretToken}`);
  }

  // Verify PR normalization + reviewers + task cross-linking (explicit T-002 + keyword/symbol T-014)
  assert.equal(result.pullRequests.length, 2);
  assert.deepEqual(result.pullRequests[0].linkedTaskIds, ["T-014"]);
  assert.equal(result.pullRequests[0].commentCount, 7);
  assert.equal(result.pullRequests[0].reviewers?.length, 2);
  assert.equal(result.pullRequests[0].reviewers?.[1].status, "NEEDS_WORK");
  assert.deepEqual(result.pullRequests[1].linkedTaskIds, ["T-002"]);

  // Verify branch metadata + associated PR link
  const featureBranch = result.branches.find((b) => b.name === "feat/skill-loader");
  assert.ok(featureBranch);
  assert.equal(featureBranch.associatedPrId, "15");
  assert.equal(featureBranch.associatedPrState, "OPEN");
  assert.equal(featureBranch.latestCommitAuthor, "Anner");

  // Verify zero token leakage in serialized output
  assert.equal(JSON.stringify(result).includes(secretToken), false);
});

test("syncBitbucketConnector routes personal fork (~user) to /rest/api/1.0/users/{user}/repos/{slug}", async () => {
  const seenUrls: string[] = [];
  const fakeFetch: typeof fetch = async (input) => {
    const url = String(input);
    seenUrls.push(url);
    if (url.endsWith("/rest/api/1.0/users/alice/repos/order-hub")) {
      return mockResponse({ slug: "order-hub", name: "order-hub" });
    }
    if (url.endsWith("/branches/default")) return mockResponse({ displayId: "main", isDefault: true });
    return mockResponse({ values: [] });
  };

  const result = await syncBitbucketConnector(
    { repoUrl: "ssh://git@git.example.test:7999/~alice/order-hub.git" },
    { env: { BITBUCKET_TOKEN: "tok" }, fetchImpl: fakeFetch }
  );

  assert.equal(result.status, "connected");
  assert.equal(result.repoDisplay, "~alice/order-hub");
  assert.ok(
    seenUrls.some((u) => u.includes("/rest/api/1.0/users/alice/repos/order-hub/pull-requests")),
    "must query /users/{user}/repos/{slug}"
  );
});

test("syncBitbucketConnector routes Cloud 2.0 when baseUrl is empty and BITBUCKET_BASE_URL is unset", async () => {
  const seenUrls: string[] = [];
  const fakeFetch: typeof fetch = async (input) => {
    const url = String(input);
    seenUrls.push(url);
    if (url === "https://api.bitbucket.org/2.0/repositories/acme/demo") {
      return mockResponse({
        name: "demo",
        slug: "demo",
        workspace: { slug: "acme" },
        mainbranch: { name: "main" },
        links: { html: { href: "https://bitbucket.org/acme/demo" } },
      });
    }
    return mockResponse({ values: [] });
  };

  const result = await syncBitbucketConnector(
    { projectKey: "acme", repoSlug: "demo" },
    { env: {}, fetchImpl: fakeFetch }
  );

  assert.equal(result.status, "connected");
  assert.equal(result.mode, "cloud");
  assert.equal(result.browseUrl, "https://bitbucket.org/acme/demo");
  assert.ok(seenUrls.every((u) => u.startsWith("https://api.bitbucket.org/2.0/repositories/acme/demo")));
});

test("syncBitbucketConnector turns HTML 404, 401/403, Server 404, and network failures into clean Chinese diagnostics with zero raw HTML", async () => {
  const html404 =
    '<!DOCTYPE html><html lang="en"><head><meta id="bb-bootstrap" data-current-user="{&quot;isAuthenticated&quot;:false}"></head><body>Not found</body></html>';

  // 1. 404 HTML on bitbucket.org (Cloud fallback)
  const cloud404 = await syncBitbucketConnector(
    { projectKey: "PROJ", repoSlug: "demo" },
    {
      env: {},
      fetchImpl: async () => mockResponse(html404, { status: 404, contentType: "text/html; charset=utf-8" }),
    }
  );
  assert.equal(cloud404.status, "error");
  assert.match(cloud404.message || "", /bitbucket\.org/);
  assert.match(cloud404.message || "", /BITBUCKET_BASE_URL/);
  assert.equal((cloud404.message || "").includes("<!DOCTYPE"), false);
  assert.equal((cloud404.message || "").includes("<html"), false);

  // 2. 401 on self-hosted Server
  const server401 = await syncBitbucketConnector(
    { baseUrl: "https://git.example.test", projectKey: "PROJ", repoSlug: "demo" },
    {
      env: {},
      fetchImpl: async () => mockResponse({ errors: [{ message: "Unauthorized" }] }, { status: 401 }),
    }
  );
  assert.equal(server401.status, "error");
  assert.match(server401.message || "", /Token 认证失败/);

  // 3. 200 HTML SSO login page redirect -> auth failure, zero HTML
  const ssoHtml = await syncBitbucketConnector(
    { baseUrl: "https://git.example.test", projectKey: "PROJ", repoSlug: "demo" },
    {
      env: {},
      fetchImpl: async () => mockResponse("<!DOCTYPE html><html><body>SSO Login</body></html>", { status: 200, contentType: "text/html" }),
    }
  );
  assert.equal(ssoHtml.status, "error");
  assert.match(ssoHtml.message || "", /认证失败/);
  assert.equal((ssoHtml.message || "").includes("<html"), false);

  // 4. 404 on self-hosted Server
  const server404 = await syncBitbucketConnector(
    { baseUrl: "https://git.example.test", projectKey: "PROJ", repoSlug: "missing" },
    {
      env: { BITBUCKET_TOKEN: "tok" },
      fetchImpl: async () => mockResponse(html404, { status: 404, contentType: "text/html" }),
    }
  );
  assert.equal(server404.status, "error");
  assert.match(server404.message || "", /PROJ\/missing 不存在或当前 Token 无权访问/);
  assert.equal((server404.message || "").includes("<!DOCTYPE"), false);

  // 5. Network failure
  const netErr = await syncBitbucketConnector(
    { baseUrl: "https://unreachable.example.test", projectKey: "PROJ", repoSlug: "demo" },
    {
      env: { BITBUCKET_TOKEN: "tok" },
      fetchImpl: async () => {
        throw new TypeError("fetch failed");
      },
    }
  );
  assert.equal(netErr.status, "error");
  assert.match(netErr.message || "", /服务端无法连接 unreachable\.example\.test/);
});

test("Bitbucket token zero-leakage: storage preserves/clears secrets and client redaction strips all tokens", () => {
  const secretToken = "bb-super-secret-token-xyz";
  const stored = normalizeBitbucketConfigForStorage(
    {},
    {
      repoUrl: "https://git.example.test/projects/PLAT/repos/order-hub/browse",
      token: secretToken,
    },
    { BITBUCKET_BASE_URL: "https://default.example.test" }
  );
  assert.equal(stored.token, secretToken);
  assert.equal(stored.projectKey, "PLAT");
  assert.equal(stored.repoSlug, "order-hub");

  // Updating branch without passing token preserves existing node token
  const updated = normalizeBitbucketConfigForStorage(stored, { defaultBranch: "dev", token: "" }, {});
  assert.equal(updated.token, secretToken);
  assert.equal(updated.defaultBranch, "dev");

  // Redacting config removes all secret values and exposes safe booleans + server baseUrl hint
  const redactedCfg = redactBitbucketConfig(updated, {
    BITBUCKET_BASE_URL: "https://default.example.test",
    BITBUCKET_TOKEN: "server-env-secret-999",
  });
  assert.equal("token" in redactedCfg, false);
  assert.equal("password" in redactedCfg, false);
  assert.equal(redactedCfg.hasToken, true);
  assert.equal(redactedCfg.hasNodeToken, true);
  assert.equal(redactedCfg.usingServerToken, false);
  assert.equal(redactedCfg.hasServerDefaultBaseUrl, true);
  assert.equal(redactedCfg.serverDefaultBaseUrlHint, "default.example.test");
  assert.equal(JSON.stringify(redactedCfg).includes(secretToken), false);
  assert.equal(JSON.stringify(redactedCfg).includes("server-env-secret-999"), false);

  // Clearing node token falls back to server token
  const cleared = normalizeBitbucketConfigForStorage(updated, { clearToken: true }, {});
  assert.equal("token" in cleared, false);
  const node: SpatialFlowNode = {
    id: "node-bitbucket",
    type: "bitbucket",
    title: "代码交付",
    position: { x: 0, y: 0 },
    config: cleared,
  };
  const redactedNode = redactNodeForClient(node, {
    BITBUCKET_BASE_URL: "https://default.example.test",
    BITBUCKET_TOKEN: "server-env-secret-999",
  });
  assert.equal(redactedNode.config?.hasToken, true);
  assert.equal(redactedNode.config?.hasNodeToken, false);
  assert.equal(redactedNode.config?.usingServerToken, true);
  assert.equal(JSON.stringify(redactedNode).includes("server-env-secret-999"), false);
});
