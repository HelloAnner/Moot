import path from "node:path";
import crypto from "node:crypto";

const cwd = process.cwd();
const repoRoot = path.resolve(cwd, "../..");
const dataDir = path.resolve(process.env.MOOT_DATA_DIR || path.join(repoRoot, "data"));

export const config = {
  port: Number(process.env.PORT || 8000),
  host: process.env.HOST || "0.0.0.0",
  dataDir,
  blobsDir: path.resolve(process.env.MOOT_BLOBS_DIR || path.join(dataDir, "blobs")),
  databaseUrl:
    process.env.DATABASE_URL ||
    process.env.MOOT_DATABASE_URL ||
    "postgresql://moot:moot@127.0.0.1:5432/moot",
  skillsDirs: [
    path.resolve(process.env.MOOT_SKILLS_DIR || path.join(repoRoot, "skills")),
    path.resolve(dataDir, "skills"),
  ],
  sessionSecret:
    process.env.MOOT_SESSION_SECRET ||
    process.env.WORKSPACE_SESSION_SECRET ||
    crypto.createHash("sha256").update("moot-studio-pg-session-secret-v2").digest("hex"),
  evalRunnerSecret:
    process.env.MOOT_EVAL_RUNNER_SECRET ||
    crypto.createHash("sha256").update("moot-eval-runner-local-secret-v1").digest("hex"),
  publicBaseUrl: (process.env.MOOT_PUBLIC_BASE_URL || process.env.FRONTEND_BASE_URL || "").replace(/\/+$/, ""),
  corsOrigins: (process.env.CORS_ORIGINS || "http://localhost:3000,http://localhost:3001,http://127.0.0.1:3001")
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean),
  llm: {
    provider: process.env.MOOT_LLM_PROVIDER || "",
    model: process.env.MOOT_LLM_MODEL || "",
    baseUrl: process.env.MOOT_LLM_BASE_URL || process.env.LLM_BASE_URL || "",
    apiKey: process.env.MOOT_LLM_API_KEY || process.env.LLM_API_KEY || "",
    defaultModelName: process.env.LLM_MODEL_NAME || "",
  },
};
