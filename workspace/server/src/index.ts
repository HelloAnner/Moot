import express from "express";
import cors from "cors";
import cookieParser from "cookie-parser";
import { config } from "./config.js";
import { checkDatabaseHealth } from "./db/pool.js";
import { attachCurrentUser, authRouter } from "./routes/auth.js";
import { projectsRouter } from "./routes/projects.js";
import { mootRouter } from "./routes/moot.js";
import { adminRouter } from "./routes/admin.js";
import { eventsRouter } from "./routes/events.js";
import { mcpRouter } from "./routes/mcp.js";
import {
  bitbucketWebhookRouter,
  evalRunnerRouter,
  projectEvalsRouter,
} from "./routes/evals.js";
import { getEvalRunnerStatus } from "./store/eval-store.js";
import { ensureDemoSeed } from "./store/seed.js";
import { listAllSkills } from "./store/skill-store.js";
import { resolveMootModel } from "./agent/model-resolver.js";

export function createApp() {
  const app = express();
  app.set("trust proxy", true);

  app.use(
    cors({
      origin: (origin, cb) => {
        if (!origin || config.corsOrigins.includes("*") || config.corsOrigins.includes(origin)) {
          cb(null, true);
          return;
        }
        if (/^https?:\/\/(localhost|127\.0\.0\.1|192\.168\.|10\.|172\.(1[6-9]|2\d|3[01])\.)/.test(origin)) {
          cb(null, true);
          return;
        }
        cb(null, false);
      },
      credentials: true,
      exposedHeaders: ["Mcp-Session-Id", "MCP-Protocol-Version"],
    })
  );
  app.use(cookieParser());
  app.use(express.json({ limit: "15mb" }));
  app.use(attachCurrentUser);

  app.get("/health", async (_req, res) => {
    const [skills, db] = await Promise.all([listAllSkills(), checkDatabaseHealth()]);
    let model = "unconfigured";
    try {
      model = (await resolveMootModel()).label;
    } catch {
      model = "unconfigured";
    }
    res.status(db.ok ? 200 : 503).json({
      status: db.ok ? "ok" : "degraded",
      storage: "postgresql+blobs",
      database: db,
      blobsDir: config.blobsDir,
      skillsLoaded: skills.length,
      model,
      evalRunner: getEvalRunnerStatus(),
    });
  });

  app.use("/v1/auth", authRouter);
  app.use("/v1/projects/:slug/evals", projectEvalsRouter);
  app.use("/v1/projects", projectsRouter);
  app.use("/v1/webhooks/bitbucket", bitbucketWebhookRouter);
  app.use("/v1/eval-runner", evalRunnerRouter);
  app.use("/v1/moot", mootRouter);
  app.use("/v1/admin", adminRouter);
  app.use("/v1/events", eventsRouter);
  app.use("/mcp", mcpRouter);

  app.use((err: any, _req: express.Request, res: express.Response, _next: express.NextFunction) => {
    console.error("[moot-server] unhandled error:", err);
    res.status(500).json({ error: err?.message || "服务器内部错误" });
  });

  return app;
}

async function start() {
  await ensureDemoSeed();
  const [skills, db] = await Promise.all([listAllSkills(), checkDatabaseHealth()]);
  let modelLabel = "unconfigured";
  try {
    modelLabel = (await resolveMootModel()).label;
  } catch (err: any) {
    modelLabel = `unconfigured (${err?.message})`;
  }

  const app = createApp();
  app.listen(config.port, config.host, () => {
    console.log(
      `[moot-server] listening on http://${config.host}:${config.port} | storage=postgresql+blobs (${db.version || "pg"}) | blobs=${config.blobsDir} | skills=${skills.length} | model=${modelLabel}`
    );
  });
}

if (import.meta.url === `file://${process.argv[1]}`) {
  void start();
}
