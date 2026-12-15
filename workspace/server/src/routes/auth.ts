import { Router, type Request, type Response, type NextFunction } from "express";
import {
  authenticateUser,
  findUserById,
  listPublicUsers,
  registerUser,
  signSessionToken,
  verifySessionToken,
} from "../store/user-store.js";
import type { PublicUser } from "../types.js";

export const SESSION_COOKIE = "moot_session";

declare global {
  namespace Express {
    interface Request {
      currentUser?: PublicUser;
    }
  }
}

export async function attachCurrentUser(req: Request, _res: Response, next: NextFunction): Promise<void> {
  const token = req.cookies?.[SESSION_COOKIE] || req.header("x-moot-token");
  const uid = verifySessionToken(token);
  if (uid) {
    const user = await findUserById(uid);
    if (user) req.currentUser = user;
  }
  next();
}

export function requireAuth(req: Request, res: Response, next: NextFunction): void {
  if (!req.currentUser) {
    res.status(401).json({ error: "请先登录 Moot 工作台" });
    return;
  }
  next();
}

export function requireSuperAdmin(req: Request, res: Response, next: NextFunction): void {
  if (!req.currentUser) {
    res.status(401).json({ error: "请先登录 Moot 工作台" });
    return;
  }
  if (!req.currentUser.isSuperAdmin) {
    res.status(403).json({ error: "仅超级管理员可访问全局配置模式" });
    return;
  }
  next();
}

function setSessionCookie(res: Response, userId: string): string {
  const token = signSessionToken(userId);
  res.cookie(SESSION_COOKIE, token, {
    httpOnly: true,
    sameSite: "lax",
    path: "/",
    maxAge: 30 * 24 * 60 * 60 * 1000,
  });
  return token;
}

export const authRouter = Router();

authRouter.get("/me", (req, res) => {
  res.json({ user: req.currentUser || null });
});

authRouter.get("/members", async (_req, res) => {
  const members = await listPublicUsers();
  res.json({ members });
});

authRouter.post("/login", async (req, res) => {
  const { email, password } = req.body || {};
  if (!email || !password) {
    res.status(400).json({ error: "请输入邮箱或昵称与密码" });
    return;
  }
  const user = await authenticateUser(String(email), String(password));
  if (!user) {
    res.status(401).json({ error: "账号或密码不正确" });
    return;
  }
  const token = setSessionCookie(res, user.id);
  res.json({ user, token });
});

authRouter.post("/register", async (req, res) => {
  try {
    const { email, name, password, role } = req.body || {};
    const user = await registerUser({
      email: String(email || ""),
      name: String(name || ""),
      password: String(password || ""),
      role: role ? String(role) : undefined,
    });
    const token = setSessionCookie(res, user.id);
    res.status(201).json({ user, token });
  } catch (err: any) {
    res.status(400).json({ error: err?.message || "注册失败" });
  }
});

authRouter.post("/logout", (_req, res) => {
  res.clearCookie(SESSION_COOKIE, { path: "/" });
  res.json({ ok: true });
});
