import { Router } from "express";
import { sseHub } from "../sse/hub.js";

export const eventsRouter = Router();

// Public read-only SSE stream (zero secrets; enables live Eval DAG & public board viewing without login)
eventsRouter.get("/stream", (req, res) => {
  const slug = String(req.query.slug || "*");
  sseHub.subscribe(slug, res);
});
