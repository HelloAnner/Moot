import test from "node:test";
import assert from "node:assert/strict";
import {
  fetchBitbucketPrEvalContext,
  postBitbucketBuildStatus,
  resolveBitbucketGitCloneConfig,
} from "../src/connectors/bitbucket.js";

test("resolveBitbucketGitCloneConfig builds Server SCM clone URL with server Bearer token", () => {
  const cfg = resolveBitbucketGitCloneConfig(
    { projectKey: "FX", repoSlug: "fx-agent" },
    {
      BITBUCKET_BASE_URL: "https://code.fineres.com",
      BITBUCKET_TOKEN: "bb-secret-token",
    }
  );
  assert.ok(cfg);
  assert.equal(cfg.mode, "server");
  assert.equal(cfg.cloneUrl, "https://code.fineres.com/scm/fx/fx-agent.git");
  assert.equal(cfg.authHeader, "Bearer bb-secret-token");
});

test("fetchBitbucketPrEvalContext fetches PR metadata, changed files and merge outcome", async () => {
  const seenUrls: string[] = [];
  const mockFetch = (async (url: string) => {
    seenUrls.push(String(url));
    if (String(url).endsWith("/pull-requests/31")) {
      return new Response(
        JSON.stringify({
          id: 31,
          title: "feat(runtime): HITL suspend & resume",
          state: "OPEN",
          fromRef: { displayId: "feat/hitl", latestCommit: "aaa11112222" },
          toRef: { displayId: "dev", latestCommit: "bbb33334444" },
          properties: { mergeResult: { outcome: "CLEAN" } },
        }),
        { status: 200, headers: { "content-type": "application/json" } }
      );
    }
    if (String(url).includes("/changes")) {
      return new Response(
        JSON.stringify({
          values: [
            { path: { toString: "packages/runtime/src/hitl.ts" } },
            { path: { toString: "packages/harness/src/loop.ts" } },
          ],
        }),
        { status: 200, headers: { "content-type": "application/json" } }
      );
    }
    if (String(url).endsWith("/merge")) {
      return new Response(
        JSON.stringify({ canMerge: false, conflicted: false, outcome: "CLEAN" }),
        { status: 200, headers: { "content-type": "application/json" } }
      );
    }
    return new Response("{}", { status: 404 });
  }) as unknown as typeof fetch;

  const ctx = await fetchBitbucketPrEvalContext(
    { projectKey: "FX", repoSlug: "fx-agent" },
    "31",
    {
      env: { BITBUCKET_BASE_URL: "https://code.fineres.com", BITBUCKET_TOKEN: "tok" },
      fetchImpl: mockFetch,
    }
  );

  assert.equal(ctx.prId, "31");
  assert.equal(ctx.sourceCommit, "aaa11112222");
  assert.equal(ctx.targetCommit, "bbb33334444");
  assert.equal(ctx.conflicted, false);
  assert.deepEqual(ctx.changedFiles, [
    "packages/runtime/src/hitl.ts",
    "packages/harness/src/loop.ts",
  ]);
  assert.equal(seenUrls.length, 3);
});

test("postBitbucketBuildStatus posts to Bitbucket Server build-status 1.0 API", async () => {
  let capturedUrl = "";
  let capturedBody: any = null;
  const mockFetch = (async (url: string, init?: RequestInit) => {
    capturedUrl = String(url);
    capturedBody = JSON.parse(String(init?.body || "{}"));
    return new Response(null, { status: 204 });
  }) as unknown as typeof fetch;

  const res = await postBitbucketBuildStatus(
    { projectKey: "FX", repoSlug: "fx-agent" },
    "aaa11112222",
    {
      state: "SUCCESSFUL",
      key: "MOOT-E2E-GATE-PR-31",
      name: "Moot E2E Gate (PR #31)",
      url: "http://47.116.219.16:8420/?project=fx-agent",
      description: "全部 6/6 条 E2E 用例通过",
    },
    {
      env: { BITBUCKET_BASE_URL: "https://code.fineres.com", BITBUCKET_TOKEN: "tok" },
      fetchImpl: mockFetch,
    }
  );

  assert.equal(res.ok, true);
  assert.equal(
    capturedUrl,
    "https://code.fineres.com/rest/build-status/1.0/commits/aaa11112222"
  );
  assert.equal(capturedBody.state, "SUCCESSFUL");
});
