import { Router, type Request, type Response, type NextFunction } from "express";
import {
  authenticateUser,
  buildInvitePath,
  createPersistentSession,
  ensureUserMcpToken,
  findUserByInviteToken,
  listProjectMemberInvites,
  listPublicUsers,
  registerUser,
  resolveUserFromSessionToken,
  revokeSessionToken,
  rotateUserInviteToken,
  rotateUserMcpToken,
  syncAllProjectMembersToUsers,
  toPublicUser,
} from "../store/user-store.js";
import type { PublicUser } from "../types.js";

export const SESSION_COOKIE = "moot_session";
// RFC 6265bis browsers clamp persistent cookies at 400 days; localStorage holds the 10-year DB session permanently.
const LONG_COOKIE_MAX_AGE_MS = 400 * 24 * 60 * 60 * 1000;

declare global {
  namespace Express {
    interface Request {
      currentUser?: PublicUser;
      sessionToken?: string;
    }
  }
}

function extractRequestToken(req: Request): string | undefined {
  const headerToken = req.header("x-moot-token")?.trim();
  if (headerToken) return headerToken;

  const authHeader = req.header("authorization")?.trim();
  if (authHeader && authHeader.toLowerCase().startsWith("bearer ")) {
    const bearer = authHeader.slice(7).trim();
    if (bearer) return bearer;
  }

  const cookieToken = req.cookies?.[SESSION_COOKIE];
  if (typeof cookieToken === "string" && cookieToken.trim()) {
    return cookieToken.trim();
  }

  const queryToken = typeof req.query?.token === "string" ? req.query.token.trim() : "";
  if (queryToken) return queryToken;

  return undefined;
}

export async function attachCurrentUser(req: Request, _res: Response, next: NextFunction): Promise<void> {
  // `/mcp` authenticates exclusively via `users.mcp_token`, not browser session tokens
  if (req.path === "/mcp" || req.path.startsWith("/mcp/")) {
    next();
    return;
  }
  const token = extractRequestToken(req);
  if (token) {
    try {
      const user = await resolveUserFromSessionToken(token);
      if (user) {
        req.currentUser = user;
        req.sessionToken = token;
      }
    } catch {
      // ignore invalid token lookups
    }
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
    res.status(403).json({ error: "仅管理员可执行此操作" });
    return;
  }
  next();
}

function writeSessionCookie(res: Response, token: string): void {
  res.cookie(SESSION_COOKIE, token, {
    httpOnly: true,
    sameSite: "lax",
    path: "/",
    maxAge: LONG_COOKIE_MAX_AGE_MS,
  });
}

export const authRouter = Router();

authRouter.get("/me", (req, res) => {
  res.json({ user: req.currentUser || null });
});

authRouter.get("/members", async (_req, res) => {
  await syncAllProjectMembersToUsers().catch(() => {});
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
  const session = await createPersistentSession(user.id, 365);
  writeSessionCookie(res, session.token);
  res.json({ user, token: session.token, expiresAt: session.expiresAt });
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
    const session = await createPersistentSession(user.id, 365);
    writeSessionCookie(res, session.token);
    res.status(201).json({ user, token: session.token, expiresAt: session.expiresAt });
  } catch (err: any) {
    res.status(400).json({ error: err?.message || "注册失败" });
  }
});

/**
 * Passwordless personal invite link redemption:
 * Validates `users.invite_token` and issues a 10-year persistent session in PostgreSQL `sessions`.
 */
authRouter.post("/invite-login", async (req, res) => {
  try {
    const inviteToken = String(req.body?.inviteToken || "").trim();
    const projectSlug = req.body?.projectSlug ? String(req.body.projectSlug).trim() : null;
    if (!inviteToken) {
      res.status(400).json({ error: "缺少专属邀请令牌" });
      return;
    }

    const userRecord = await findUserByInviteToken(inviteToken);
    if (!userRecord) {
      res.status(401).json({ error: "专属邀请链接无效或已被管理员重置" });
      return;
    }

    const session = await createPersistentSession(userRecord.id, 3650);
    writeSessionCookie(res, session.token);
    res.json({
      token: session.token,
      expiresAt: session.expiresAt,
      user: toPublicUser(userRecord),
      projectSlug,
    });
  } catch (err: any) {
    res.status(400).json({ error: err?.message || "邀请链接登录失败" });
  }
});

authRouter.post("/logout", async (req, res) => {
  const token = extractRequestToken(req);
  await revokeSessionToken(token);
  res.clearCookie(SESSION_COOKIE, { path: "/" });
  res.json({ ok: true });
});

// ======================== Admin-Only Personal Invite Management ========================

authRouter.get("/invites", requireSuperAdmin, async (req, res) => {
  try {
    const projectSlug = typeof req.query.project === "string" ? req.query.project.trim() : "";
    const invites = await listProjectMemberInvites(projectSlug || undefined);
    res.json({
      projectSlug: projectSlug || null,
      invites,
    });
  } catch (err: any) {
    res.status(400).json({ error: err?.message || "加载成员邀请链接失败" });
  }
});

authRouter.post("/invites/:userId/rotate", requireSuperAdmin, async (req, res) => {
  try {
    const userId = String(req.params.userId || "").trim();
    const projectSlug = req.body?.projectSlug ? String(req.body.projectSlug).trim() : undefined;
    const updated = await rotateUserInviteToken(userId);
    if (!updated || !updated.inviteToken) {
      res.status(404).json({ error: "未找到该成员账号" });
      return;
    }
    res.json({
      userId: updated.id,
      inviteToken: updated.inviteToken,
      invitePath: buildInvitePath(updated.inviteToken, projectSlug),
      user: toPublicUser(updated),
    });
  } catch (err: any) {
    res.status(400).json({ error: err?.message || "重置邀请链接失败" });
  }
});

// ======================== Personal MCP Config & Token (All Logged-In Members) ========================

authRouter.get("/mcp-config", requireAuth, async (req, res) => {
  try {
    const user = req.currentUser!;
    const data = await ensureUserMcpToken(user.id);
    if (!data) {
      res.status(404).json({ error: "未找到当前用户账号" });
      return;
    }
    res.json({
      user: data.user,
      mcpToken: data.mcpToken,
      mcpEndpointPath: "/mcp",
    });
  } catch (err: any) {
    res.status(400).json({ error: err?.message || "获取 MCP 配置失败" });
  }
});

authRouter.post("/mcp-token/rotate", requireAuth, async (req, res) => {
  try {
    const current = req.currentUser!;
    const requestedUserId = req.body?.userId ? String(req.body.userId).trim() : current.id;
    if (requestedUserId !== current.id && !current.isSuperAdmin) {
      res.status(403).json({ error: "仅管理员可重置他人 MCP 令牌" });
      return;
    }
    const data = await rotateUserMcpToken(requestedUserId);
    if (!data) {
      res.status(404).json({ error: "未找到该用户账号" });
      return;
    }
    res.json({
      user: data.user,
      mcpToken: data.mcpToken,
      mcpEndpointPath: "/mcp",
    });
  } catch (err: any) {
    res.status(400).json({ error: err?.message || "重置 MCP 令牌失败" });
  }
});
