import { Router } from "express";
import { requireAuth } from "./auth.js";
import { sseHub } from "../sse/hub.js";

export const eventsRouter = Router();

eventsRouter.get("/stream", requireAuth, (req, res) => {
  const slug = String(req.query.slug || "*");
  sseHub.subscribe(slug, res);
});
