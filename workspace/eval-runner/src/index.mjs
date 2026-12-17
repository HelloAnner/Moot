import os from "node:os";
import { cleanupStaleWorktrees, executeEvalJob } from "./executor.mjs";

const SERVER_URL = (process.env.MOOT_SERVER_URL || "http://server:8000").replace(/\/+$/, "");
const RUNNER_SECRET = process.env.MOOT_EVAL_RUNNER_SECRET || "";
const RUNNER_ID = process.env.MOOT_EVAL_RUNNER_ID || `eval-runner-${os.hostname()}`;
const RUNNER_HOST = process.env.MOOT_EVAL_RUNNER_HOST || os.hostname();
const CONCURRENCY = Math.max(1, Number(process.env.EVAL_CONCURRENCY || 2));
const POLL_MS = Math.max(1000, Number(process.env.EVAL_POLL_MS || 2500));

if (!RUNNER_SECRET) {
  console.error("[moot-eval-runner] MOOT_EVAL_RUNNER_SECRET is required!");
  process.exit(1);
}

const activeRuns = new Set();
let stopping = false;

async function postJson(endpoint, body) {
  const res = await fetch(`${SERVER_URL}${endpoint}`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${RUNNER_SECRET}`,
    },
    body: JSON.stringify(body),
  });
  if (!res.ok) {
    const text = await res.text().catch(() => "");
    throw new Error(`HTTP ${res.status} on ${endpoint}: ${text.slice(0, 200)}`);
  }
  return res.json();
}

async function sendEvents(runId, events) {
  return postJson(`/v1/eval-runner/runs/${encodeURIComponent(runId)}/events`, { events });
}

async function sendHeartbeat() {
  try {
    await postJson("/v1/eval-runner/heartbeat", {
      runnerId: RUNNER_ID,
      host: RUNNER_HOST,
      concurrency: CONCURRENCY,
      activeRunIds: Array.from(activeRuns),
    });
  } catch (err) {
    console.warn("[moot-eval-runner] heartbeat failed:", err?.message || err);
  }
}

async function pollOnce() {
  if (stopping) return;
  if (activeRuns.size >= CONCURRENCY) return;

  try {
    const data = await postJson("/v1/eval-runner/claim", { runnerId: RUNNER_ID });
    const job = data?.job;
    if (!job) return;

    activeRuns.add(job.runId);
    console.log(
      `[moot-eval-runner] claimed run=${job.runId} repo=${job.git?.projectKey}/${job.git?.repoSlug} pr=#${job.prId} tier=${job.tierMode}`
    );
    void sendHeartbeat();

    void executeEvalJob(job, sendEvents)
      .catch((err) => {
        console.error(`[moot-eval-runner] run=${job.runId} crashed:`, err);
      })
      .finally(() => {
        activeRuns.delete(job.runId);
        console.log(`[moot-eval-runner] finished run=${job.runId}`);
        void sendHeartbeat();
      });
  } catch (err) {
    console.warn("[moot-eval-runner] claim failed:", err?.message || err);
  }
}

async function main() {
  console.log(
    `[moot-eval-runner] starting id=${RUNNER_ID} server=${SERVER_URL} concurrency=${CONCURRENCY}`
  );
  await cleanupStaleWorktrees();
  await sendHeartbeat();

  const hbTimer = setInterval(() => void sendHeartbeat(), 10_000);
  const pollTimer = setInterval(() => void pollOnce(), POLL_MS);

  const shutdown = () => {
    stopping = true;
    clearInterval(hbTimer);
    clearInterval(pollTimer);
    console.log("[moot-eval-runner] shutting down...");
    setTimeout(() => process.exit(0), 500);
  };
  process.on("SIGTERM", shutdown);
  process.on("SIGINT", shutdown);
}

void main();
