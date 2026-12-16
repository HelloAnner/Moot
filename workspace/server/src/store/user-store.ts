import crypto from "node:crypto";
import { config } from "../config.js";
import { dbQuery } from "../db/pool.js";
import { sanitizeSlug } from "./fs-utils.js";
import type {
  ProjectMember,
  ProjectMemberInvite,
  PublicUser,
  UserRecord,
} from "../types.js";

const AVATAR_PALETTE = [
  "#C46A4A",
  "#4D7B62",
  "#B8823A",
  "#5D6F82",
  "#8A5E7A",
  "#7C6B53",
  "#3f76ff",
  "#7c3aed",
  "#0891b2",
];

export function normalizeMemberShortName(name: string): string {
  const clean = String(name || "")
    .replace(/[（(][^）)]*[）)]/g, "")
    .trim();
  return clean || String(name || "").trim();
}

export function namesMatchMember(a?: string | null, b?: string | null): boolean {
  const left = String(a || "").trim().toLowerCase();
  const right = String(b || "").trim().toLowerCase();
  if (!left || !right) return false;
  if (left === right) return true;
  const shortA = normalizeMemberShortName(left).toLowerCase();
  const shortB = normalizeMemberShortName(right).toLowerCase();
  return Boolean(shortA && shortB && shortA === shortB);
}

export function generateInviteToken(): string {
  return `moot_inv_${crypto.randomBytes(18).toString("base64url")}`;
}

export function generateMcpToken(): string {
  return `moot_mcp_${crypto.randomBytes(24).toString("base64url")}`;
}

function hashPassword(password: string, salt?: string): string {
  const useSalt = salt || crypto.randomBytes(16).toString("hex");
  const derived = crypto.scryptSync(password, useSalt, 64).toString("hex");
  return `${useSalt}:${derived}`;
}

function verifyPassword(password: string, stored: string): boolean {
  const [salt, hash] = stored.split(":");
  if (!salt || !hash) return false;
  const candidate = crypto.scryptSync(password, salt, 64).toString("hex");
  return crypto.timingSafeEqual(Buffer.from(hash, "hex"), Buffer.from(candidate, "hex"));
}

function mapUserRow(row: any): UserRecord {
  return {
    id: row.id,
    email: row.email,
    name: row.name,
    role: row.role,
    avatarColor: row.avatar_color,
    isSuperAdmin: Boolean(
      row.is_super_admin || String(row.email).toLowerCase() === "anner@moot.studio"
    ),
    passwordHash: row.password_hash,
    inviteToken: row.invite_token || null,
    mcpToken: row.mcp_token || null,
    memberKey: row.member_key || null,
    createdAt: row.created_at ? new Date(row.created_at).toISOString() : new Date().toISOString(),
  };
}

export function toPublicUser(u: UserRecord): PublicUser {
  const superAdmin = Boolean(u.isSuperAdmin || u.email.toLowerCase() === "anner@moot.studio");
  return {
    id: u.id,
    email: u.email,
    name: u.name,
    role: u.role,
    avatarColor: u.avatarColor,
    isSuperAdmin: superAdmin,
    memberKey: u.memberKey ?? null,
  };
}

export async function ensureAllUsersHaveTokens(): Promise<void> {
  const missing = await dbQuery(
    "SELECT id, invite_token, mcp_token FROM users WHERE invite_token IS NULL OR mcp_token IS NULL"
  );
  for (const row of missing.rows) {
    const inviteToken = row.invite_token || generateInviteToken();
    const mcpToken = row.mcp_token || generateMcpToken();
    await dbQuery(
      `UPDATE users
       SET invite_token = COALESCE(invite_token, $2),
           mcp_token = COALESCE(mcp_token, $3)
       WHERE id = $1`,
      [row.id, inviteToken, mcpToken]
    );
  }
}

export async function loadUsers(): Promise<UserRecord[]> {
  const existing = await dbQuery("SELECT * FROM users ORDER BY created_at ASC");
  if (existing.rows.length > 0) {
    if (existing.rows.some((r) => !r.invite_token || !r.mcp_token)) {
      await ensureAllUsersHaveTokens();
      const refreshed = await dbQuery("SELECT * FROM users ORDER BY created_at ASC");
      return refreshed.rows.map(mapUserRow);
    }
    return existing.rows.map(mapUserRow);
  }

  const seeded = [
    {
      id: "u-anner",
      email: "anner@moot.studio",
      name: "Anner",
      role: "架构与全栈",
      avatarColor: "#C46A4A",
      isSuperAdmin: true,
      passwordHash: hashPassword("moot1234"),
      inviteToken: generateInviteToken(),
      mcpToken: generateMcpToken(),
      memberKey: "u-anner",
    },
    {
      id: "u-levy",
      email: "levy@moot.studio",
      name: "Levy",
      role: "后端工程师",
      avatarColor: "#4D7B62",
      isSuperAdmin: false,
      passwordHash: hashPassword("moot1234"),
      inviteToken: generateInviteToken(),
      mcpToken: generateMcpToken(),
      memberKey: "u-levy",
    },
    {
      id: "u-linxi",
      email: "linxi@moot.studio",
      name: "林溪",
      role: "前端与交互",
      avatarColor: "#B8823A",
      isSuperAdmin: false,
      passwordHash: hashPassword("moot1234"),
      inviteToken: generateInviteToken(),
      mcpToken: generateMcpToken(),
      memberKey: "u-linxi",
    },
  ];

  for (const u of seeded) {
    await dbQuery(
      `INSERT INTO users
        (id, email, name, role, avatar_color, is_super_admin, password_hash, invite_token, mcp_token, member_key)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)
       ON CONFLICT (id) DO NOTHING`,
      [
        u.id,
        u.email,
        u.name,
        u.role,
        u.avatarColor,
        u.isSuperAdmin,
        u.passwordHash,
        u.inviteToken,
        u.mcpToken,
        u.memberKey,
      ]
    );
  }

  const res = await dbQuery("SELECT * FROM users ORDER BY created_at ASC");
  return res.rows.map(mapUserRow);
}

export async function listPublicUsers(): Promise<PublicUser[]> {
  const users = await loadUsers();
  return users.map(toPublicUser);
}

export async function authenticateUser(
  emailOrName: string,
  password: string
): Promise<PublicUser | null> {
  await loadUsers();
  const key = emailOrName.trim().toLowerCase();
  const res = await dbQuery(
    "SELECT * FROM users WHERE LOWER(email) = $1 OR LOWER(name) = $1 LIMIT 1",
    [key]
  );
  if (res.rows.length === 0) return null;
  const user = mapUserRow(res.rows[0]);
  if (!verifyPassword(password, user.passwordHash)) return null;
  return toPublicUser(user);
}

export async function registerUser(input: {
  email: string;
  name: string;
  password: string;
  role?: string;
}): Promise<PublicUser> {
  const existing = await loadUsers();
  const email = input.email.trim().toLowerCase();
  const name = input.name.trim();
  if (!email || !name || input.password.length < 4) {
    throw new Error("请填写有效的邮箱、昵称和至少 4 位密码");
  }
  const dup = await dbQuery("SELECT 1 FROM users WHERE LOWER(email) = $1", [email]);
  if (dup.rows.length > 0) {
    throw new Error("该邮箱已注册，请直接登录");
  }
  const id = `u-${crypto.randomBytes(4).toString("hex")}`;
  const avatarColor = AVATAR_PALETTE[existing.length % AVATAR_PALETTE.length];
  const res = await dbQuery(
    `INSERT INTO users
      (id, email, name, role, avatar_color, is_super_admin, password_hash, invite_token, mcp_token, member_key)
     VALUES ($1,$2,$3,$4,$5,FALSE,$6,$7,$8,$9)
     RETURNING *`,
    [
      id,
      email,
      name,
      input.role?.trim() || "研发工程师",
      avatarColor,
      hashPassword(input.password),
      generateInviteToken(),
      generateMcpToken(),
      id,
    ]
  );
  return toPublicUser(mapUserRow(res.rows[0]));
}

export async function findUserRecordById(id: string): Promise<UserRecord | null> {
  const res = await dbQuery("SELECT * FROM users WHERE id = $1 LIMIT 1", [id]);
  if (res.rows.length === 0) return null;
  const user = mapUserRow(res.rows[0]);
  if (!user.inviteToken || !user.mcpToken) {
    await ensureAllUsersHaveTokens();
    const refreshed = await dbQuery("SELECT * FROM users WHERE id = $1 LIMIT 1", [id]);
    return refreshed.rows[0] ? mapUserRow(refreshed.rows[0]) : user;
  }
  return user;
}

export async function findUserById(id: string): Promise<PublicUser | null> {
  const rec = await findUserRecordById(id);
  return rec ? toPublicUser(rec) : null;
}

export async function findUserByInviteToken(inviteToken: string): Promise<UserRecord | null> {
  const clean = inviteToken.trim();
  if (!clean) return null;
  await loadUsers();
  const res = await dbQuery("SELECT * FROM users WHERE invite_token = $1 LIMIT 1", [clean]);
  if (res.rows.length === 0) return null;
  return mapUserRow(res.rows[0]);
}

export async function findUserByMcpToken(mcpToken: string): Promise<UserRecord | null> {
  const clean = mcpToken.trim();
  if (!clean) return null;
  await loadUsers();
  const res = await dbQuery("SELECT * FROM users WHERE mcp_token = $1 LIMIT 1", [clean]);
  if (res.rows.length === 0) return null;
  return mapUserRow(res.rows[0]);
}

export async function ensureUserMcpToken(
  userId: string
): Promise<{ user: PublicUser; mcpToken: string } | null> {
  const rec = await findUserRecordById(userId);
  if (!rec) return null;
  if (rec.mcpToken) {
    return { user: toPublicUser(rec), mcpToken: rec.mcpToken };
  }
  const token = generateMcpToken();
  const upd = await dbQuery(
    "UPDATE users SET mcp_token = $2 WHERE id = $1 RETURNING *",
    [userId, token]
  );
  const mapped = mapUserRow(upd.rows[0]);
  return { user: toPublicUser(mapped), mcpToken: mapped.mcpToken! };
}

export async function rotateUserMcpToken(
  userId: string
): Promise<{ user: PublicUser; mcpToken: string } | null> {
  const nextToken = generateMcpToken();
  const res = await dbQuery(
    "UPDATE users SET mcp_token = $2 WHERE id = $1 RETURNING *",
    [userId, nextToken]
  );
  if (res.rows.length === 0) return null;
  const mapped = mapUserRow(res.rows[0]);
  return { user: toPublicUser(mapped), mcpToken: mapped.mcpToken! };
}

export async function rotateUserInviteToken(
  userId: string
): Promise<UserRecord | null> {
  const nextToken = generateInviteToken();
  const res = await dbQuery(
    "UPDATE users SET invite_token = $2 WHERE id = $1 RETURNING *",
    [userId, nextToken]
  );
  if (res.rows.length === 0) return null;
  return mapUserRow(res.rows[0]);
}

// --- Persistent Sessions (PostgreSQL `sessions` table + Legacy HMAC Fallback) ---

export async function createPersistentSession(
  userId: string,
  ttlDays = 3650
): Promise<{ token: string; expiresAt: string }> {
  const token = `moot_sess_${crypto.randomBytes(24).toString("base64url")}`;
  const safeDays = Math.max(1, Math.min(36500, Math.round(ttlDays)));
  const res = await dbQuery(
    `INSERT INTO sessions (token, user_id, expires_at)
     VALUES ($1, $2, NOW() + make_interval(days => $3))
     RETURNING token, expires_at`,
    [token, userId, safeDays]
  );
  return {
    token: res.rows[0].token,
    expiresAt: new Date(res.rows[0].expires_at).toISOString(),
  };
}

export async function revokeSessionToken(token: string | undefined): Promise<void> {
  if (!token) return;
  await dbQuery("DELETE FROM sessions WHERE token = $1", [token]).catch(() => {});
}

export function signSessionToken(userId: string): string {
  const payload = Buffer.from(JSON.stringify({ uid: userId, iat: Date.now() })).toString("base64url");
  const sig = crypto.createHmac("sha256", config.sessionSecret).update(payload).digest("base64url");
  return `${payload}.${sig}`;
}

export function verifySessionToken(token: string | undefined): string | null {
  if (!token) return null;
  const parts = token.split(".");
  if (parts.length !== 2) return null;
  const [payload, sig] = parts;
  const expected = crypto.createHmac("sha256", config.sessionSecret).update(payload).digest("base64url");
  if (sig.length !== expected.length) return null;
  if (!crypto.timingSafeEqual(Buffer.from(sig), Buffer.from(expected))) return null;
  try {
    const parsed = JSON.parse(Buffer.from(payload, "base64url").toString("utf-8")) as { uid?: string };
    return typeof parsed.uid === "string" ? parsed.uid : null;
  } catch {
    return null;
  }
}

export async function resolveUserFromSessionToken(
  token: string | undefined
): Promise<PublicUser | null> {
  if (!token || !token.trim()) return null;
  const clean = token.trim();

  // 1. Primary: lookup persistent session in PostgreSQL `sessions` table
  const sessRes = await dbQuery(
    `SELECT u.*
     FROM sessions s
     JOIN users u ON u.id = s.user_id
     WHERE s.token = $1 AND s.expires_at > NOW()
     LIMIT 1`,
    [clean]
  );
  if (sessRes.rows[0]) {
    const rec = mapUserRow(sessRes.rows[0]);
    if (!rec.inviteToken || !rec.mcpToken) {
      await ensureAllUsersHaveTokens();
    }
    return toPublicUser(rec);
  }

  // 2. Fallback: legacy stateless HMAC cookie token
  const uid = verifySessionToken(clean);
  if (uid) {
    return findUserById(uid);
  }
  return null;
}

// --- Project Members <-> Users Real Account Sync ---

function matchMemberToExistingUser(
  member: ProjectMember,
  users: UserRecord[]
): UserRecord | null {
  const memberId = String(member.id || "").trim();
  const memberName = String(member.name || "").trim();
  const shortName = normalizeMemberShortName(memberName).toLowerCase();

  // 1. Exact ID or member_key match
  if (memberId) {
    const byId = users.find((u) => u.id === memberId || u.memberKey === memberId);
    if (byId) return byId;
  }

  // 2. Exact full name match
  if (memberName) {
    const byExactName = users.find((u) => u.name.trim().toLowerCase() === memberName.toLowerCase());
    if (byExactName) return byExactName;
  }

  // 3. Normalized short-name match (e.g. "Anner（示例）" <-> "Anner", "Levy（示例）" <-> "Levy")
  if (shortName) {
    const byShort = users.find(
      (u) => normalizeMemberShortName(u.name).toLowerCase() === shortName
    );
    if (byShort) return byShort;

    // 4. Email local-part match
    const byEmailLocal = users.find(
      (u) => u.email.split("@")[0].toLowerCase() === shortName
    );
    if (byEmailLocal) return byEmailLocal;
  }

  return null;
}

function buildUniqueUserEmail(
  shortName: string,
  memberId: string,
  usedEmails: Set<string>
): string {
  const asciiSlug = shortName
    .toLowerCase()
    .replace(/[^a-z0-9._-]+/g, "")
    .replace(/^[._-]+|[._-]+$/g, "");
  const fallbackSlug = sanitizeSlug(memberId || shortName).replace(/[^a-z0-9-]/g, "");
  const base = asciiSlug || fallbackSlug || `member-${crypto.randomBytes(3).toString("hex")}`;
  let candidate = `${base}@moot.studio`;
  let idx = 2;
  while (usedEmails.has(candidate.toLowerCase())) {
    candidate = `${base}${idx++}@moot.studio`;
  }
  usedEmails.add(candidate.toLowerCase());
  return candidate;
}

function buildUniqueUserId(
  shortName: string,
  memberId: string,
  usedIds: Set<string>
): string {
  const asciiSlug = shortName
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-|-$/g, "");
  const cleanMemberId = memberId.trim();
  let candidate =
    cleanMemberId.startsWith("u-")
      ? cleanMemberId
      : asciiSlug
      ? `u-${asciiSlug}`
      : `u-${sanitizeSlug(cleanMemberId || shortName)}`;
  if (!candidate || candidate === "u-") {
    candidate = `u-${crypto.randomBytes(4).toString("hex")}`;
  }
  let idx = 2;
  let unique = candidate;
  while (usedIds.has(unique)) {
    unique = `${candidate}-${idx++}`;
  }
  usedIds.add(unique);
  return unique;
}

/**
 * Ensure every member listed in `projects.members` (for one project or all projects)
 * exists as a real system user in `users` with persistent `invite_token` & `mcp_token`,
 * without duplicating existing accounts or ever downgrading existing `is_super_admin`.
 */
export async function syncProjectMembersToUsers(
  projectSlug?: string
): Promise<Map<string, UserRecord>> {
  const users = await loadUsers();
  const usedIds = new Set(users.map((u) => u.id));
  const usedEmails = new Set(users.map((u) => u.email.toLowerCase()));
  const memberKeyToUser = new Map<string, UserRecord>();

  const projRes = projectSlug
    ? await dbQuery("SELECT id, slug, members FROM projects WHERE slug = $1", [projectSlug])
    : await dbQuery("SELECT id, slug, members FROM projects ORDER BY created_at ASC");

  for (const proj of projRes.rows) {
    const members: ProjectMember[] = Array.isArray(proj.members) ? proj.members : [];
    for (let i = 0; i < members.length; i++) {
      const m = members[i];
      if (!m || !String(m.name || "").trim()) continue;
      const memberId = String(m.id || "").trim() || `m-${sanitizeSlug(m.name)}`;
      const shortName = normalizeMemberShortName(m.name);

      let matched = matchMemberToExistingUser(m, users);
      if (matched) {
        // Fill missing member_key / tokens without mutating existing super-admin privilege or name
        const needsUpdate = !matched.inviteToken || !matched.mcpToken || !matched.memberKey;
        if (needsUpdate) {
          const inviteToken = matched.inviteToken || generateInviteToken();
          const mcpToken = matched.mcpToken || generateMcpToken();
          const nextMemberKey = matched.memberKey || memberId;
          const upd = await dbQuery(
            `UPDATE users
             SET invite_token = COALESCE(invite_token, $2),
                 mcp_token = COALESCE(mcp_token, $3),
                 member_key = COALESCE(member_key, $4)
             WHERE id = $1
             RETURNING *`,
            [matched.id, inviteToken, mcpToken, nextMemberKey]
          );
          if (upd.rows[0]) {
            const refreshed = mapUserRow(upd.rows[0]);
            const idx = users.findIndex((u) => u.id === matched!.id);
            if (idx >= 0) users[idx] = refreshed;
            matched = refreshed;
          }
        }
        memberKeyToUser.set(memberId, matched);
        continue;
      }

      // Create new real account for this project member (ordinary member: is_super_admin = false)
      const userId = buildUniqueUserId(shortName, memberId, usedIds);
      const email = buildUniqueUserEmail(shortName, memberId, usedEmails);
      const avatarColor =
        (m.avatarColor && m.avatarColor.trim()) ||
        AVATAR_PALETTE[users.length % AVATAR_PALETTE.length];
      const inviteToken = generateInviteToken();
      const mcpToken = generateMcpToken();
      const randomPassword = crypto.randomBytes(24).toString("hex");

      const inserted = await dbQuery(
        `INSERT INTO users
          (id, email, name, role, avatar_color, is_super_admin, password_hash, invite_token, mcp_token, member_key)
         VALUES ($1,$2,$3,$4,$5,FALSE,$6,$7,$8,$9)
         ON CONFLICT (id) DO UPDATE SET
           invite_token = COALESCE(users.invite_token, EXCLUDED.invite_token),
           mcp_token = COALESCE(users.mcp_token, EXCLUDED.mcp_token),
           member_key = COALESCE(users.member_key, EXCLUDED.member_key)
         RETURNING *`,
        [
          userId,
          email,
          shortName,
          String(m.role || "研发工程师").trim(),
          avatarColor,
          hashPassword(randomPassword),
          inviteToken,
          mcpToken,
          memberId,
        ]
      );
      const created = mapUserRow(inserted.rows[0]);
      users.push(created);
      memberKeyToUser.set(memberId, created);
    }
  }

  return memberKeyToUser;
}

export async function syncAllProjectMembersToUsers(): Promise<void> {
  await syncProjectMembersToUsers();
}

export function buildInvitePath(inviteToken: string, projectSlug?: string): string {
  const params = new URLSearchParams({ invite: inviteToken });
  if (projectSlug) params.set("project", projectSlug);
  return `/?${params.toString()}`;
}

export async function listProjectMemberInvites(
  projectSlug?: string
): Promise<ProjectMemberInvite[]> {
  await syncProjectMembersToUsers(projectSlug);
  const allUsers = await loadUsers();

  if (projectSlug) {
    const projRes = await dbQuery("SELECT slug, members FROM projects WHERE slug = $1 LIMIT 1", [
      projectSlug,
    ]);
    if (projRes.rows.length === 0) {
      throw new Error(`项目不存在: ${projectSlug}`);
    }
    const members: ProjectMember[] = Array.isArray(projRes.rows[0].members)
      ? projRes.rows[0].members
      : [];

    const invites: ProjectMemberInvite[] = [];
    const seenUserIds = new Set<string>();
    for (const m of members) {
      const matched = matchMemberToExistingUser(m, allUsers);
      if (!matched || seenUserIds.has(matched.id)) continue;
      seenUserIds.add(matched.id);
      invites.push({
        userId: matched.id,
        memberKey: m.id || matched.memberKey,
        name: matched.name,
        displayName: m.name || matched.name,
        email: matched.email,
        role: m.role || matched.role,
        specialty: m.specialty,
        avatarColor: m.avatarColor || matched.avatarColor,
        isSuperAdmin: Boolean(matched.isSuperAdmin),
        inviteToken: matched.inviteToken!,
        invitePath: buildInvitePath(matched.inviteToken!, projectSlug),
      });
    }
    return invites;
  }

  return allUsers.map((u) => ({
    userId: u.id,
    memberKey: u.memberKey,
    name: u.name,
    displayName: u.name,
    email: u.email,
    role: u.role,
    avatarColor: u.avatarColor,
    isSuperAdmin: Boolean(u.isSuperAdmin),
    inviteToken: u.inviteToken!,
    invitePath: buildInvitePath(u.inviteToken!),
  }));
}

export async function addMemberToProjectAndSync(
  projectSlug: string,
  input: {
    name: string;
    role?: string;
    specialty?: string;
    avatarColor?: string;
  }
): Promise<{ member: ProjectMember; invite: ProjectMemberInvite }> {
  const rawName = input.name.trim();
  if (!rawName) {
    throw new Error("请填写成员姓名");
  }
  const role = (input.role || "研发工程师").trim();
  const specialty = input.specialty?.trim() || undefined;

  const projRes = await dbQuery("SELECT id, slug, members FROM projects WHERE slug = $1 LIMIT 1", [
    projectSlug,
  ]);
  if (projRes.rows.length === 0) {
    throw new Error(`项目不存在: ${projectSlug}`);
  }
  const existingMembers: ProjectMember[] = Array.isArray(projRes.rows[0].members)
    ? projRes.rows[0].members
    : [];

  const dup = existingMembers.find((m) => namesMatchMember(m.name, rawName));
  let member: ProjectMember;
  if (dup) {
    member = dup;
  } else {
    const shortSlug = sanitizeSlug(normalizeMemberShortName(rawName)) || crypto.randomBytes(3).toString("hex");
    let memberId = `m-${shortSlug}`;
    if (existingMembers.some((m) => m.id === memberId)) {
      memberId = `m-${shortSlug}-${crypto.randomBytes(2).toString("hex")}`;
    }
    const avatarColor =
      input.avatarColor?.trim() ||
      AVATAR_PALETTE[existingMembers.length % AVATAR_PALETTE.length];
    member = {
      id: memberId,
      name: rawName,
      role,
      ...(specialty ? { specialty } : {}),
      avatarColor,
    };
    const nextMembers = [...existingMembers, member];
    await dbQuery("UPDATE projects SET members = $2::jsonb, updated_at = NOW() WHERE slug = $1", [
      projectSlug,
      JSON.stringify(nextMembers),
    ]);
  }

  const invites = await listProjectMemberInvites(projectSlug);
  const invite = invites.find(
    (inv) => inv.memberKey === member.id || namesMatchMember(inv.displayName, member.name)
  );
  if (!invite) {
    throw new Error("成员同步失败，未能生成专属邀请链接");
  }
  return { member, invite };
}
