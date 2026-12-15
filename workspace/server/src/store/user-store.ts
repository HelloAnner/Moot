import crypto from "node:crypto";
import { config } from "../config.js";
import { dbQuery } from "../db/pool.js";
import type { PublicUser, UserRecord } from "../types.js";

const AVATAR_PALETTE = [
  "#C46A4A",
  "#4D7B62",
  "#B8823A",
  "#5D6F82",
  "#8A5E7A",
  "#7C6B53",
];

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
    isSuperAdmin: Boolean(row.is_super_admin || String(row.email).toLowerCase() === "anner@moot.studio"),
    passwordHash: row.password_hash,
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
  };
}

export async function loadUsers(): Promise<UserRecord[]> {
  const existing = await dbQuery("SELECT * FROM users ORDER BY created_at ASC");
  if (existing.rows.length > 0) {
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
    },
    {
      id: "u-levy",
      email: "levy@moot.studio",
      name: "Levy",
      role: "后端工程师",
      avatarColor: "#4D7B62",
      isSuperAdmin: false,
      passwordHash: hashPassword("moot1234"),
    },
    {
      id: "u-linxi",
      email: "linxi@moot.studio",
      name: "林溪",
      role: "前端与交互",
      avatarColor: "#B8823A",
      isSuperAdmin: false,
      passwordHash: hashPassword("moot1234"),
    },
  ];

  for (const u of seeded) {
    await dbQuery(
      `INSERT INTO users (id, email, name, role, avatar_color, is_super_admin, password_hash)
       VALUES ($1,$2,$3,$4,$5,$6,$7)
       ON CONFLICT (id) DO NOTHING`,
      [u.id, u.email, u.name, u.role, u.avatarColor, u.isSuperAdmin, u.passwordHash]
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
    `INSERT INTO users (id, email, name, role, avatar_color, is_super_admin, password_hash)
     VALUES ($1,$2,$3,$4,$5,FALSE,$6)
     RETURNING *`,
    [id, email, name, input.role?.trim() || "研发工程师", avatarColor, hashPassword(input.password)]
  );
  return toPublicUser(mapUserRow(res.rows[0]));
}

export async function findUserById(id: string): Promise<PublicUser | null> {
  const res = await dbQuery("SELECT * FROM users WHERE id = $1 LIMIT 1", [id]);
  if (res.rows.length === 0) return null;
  return toPublicUser(mapUserRow(res.rows[0]));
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
