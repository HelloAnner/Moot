import fs from "node:fs/promises";
import path from "node:path";
import crypto from "node:crypto";

const projectLocks = new Map<string, Promise<void>>();

export async function withProjectLock<T>(slug: string, fn: () => Promise<T>): Promise<T> {
  const prev = projectLocks.get(slug) ?? Promise.resolve();
  let release!: () => void;
  const next = new Promise<void>((resolve) => {
    release = resolve;
  });
  const chained = prev.then(() => next);
  projectLocks.set(slug, chained);

  await prev;
  try {
    return await fn();
  } finally {
    release();
    if (projectLocks.get(slug) === chained) {
      projectLocks.delete(slug);
    }
  }
}

export async function ensureDir(dirPath: string): Promise<void> {
  await fs.mkdir(dirPath, { recursive: true });
}

export async function exists(filePath: string): Promise<boolean> {
  try {
    await fs.access(filePath);
    return true;
  } catch {
    return false;
  }
}

export async function readTextOrNull(filePath: string): Promise<string | null> {
  try {
    return await fs.readFile(filePath, "utf-8");
  } catch (err: any) {
    if (err?.code === "ENOENT") return null;
    throw err;
  }
}

export async function writeTextAtomic(filePath: string, content: string): Promise<void> {
  await ensureDir(path.dirname(filePath));
  const tmpPath = `${filePath}.${crypto.randomBytes(6).toString("hex")}.tmp`;
  await fs.writeFile(tmpPath, content, "utf-8");
  await fs.rename(tmpPath, filePath);
}

export async function writeJsonAtomic(filePath: string, data: unknown): Promise<void> {
  await writeTextAtomic(filePath, JSON.stringify(data, null, 2) + "\n");
}

export async function readJsonOrNull<T>(filePath: string): Promise<T | null> {
  const raw = await readTextOrNull(filePath);
  if (!raw) return null;
  return JSON.parse(raw) as T;
}

export async function appendJsonl(filePath: string, record: unknown): Promise<void> {
  await ensureDir(path.dirname(filePath));
  await fs.appendFile(filePath, JSON.stringify(record) + "\n", "utf-8");
}

export async function readJsonl<T>(filePath: string): Promise<T[]> {
  const raw = await readTextOrNull(filePath);
  if (!raw) return [];
  const results: T[] = [];
  for (const line of raw.split("\n")) {
    const trimmed = line.trim();
    if (!trimmed) continue;
    try {
      results.push(JSON.parse(trimmed) as T);
    } catch {
      // Skip malformed line gracefully
    }
  }
  return results;
}

export function sanitizeSlug(input: string): string {
  const normalized = input
    .trim()
    .toLowerCase()
    .replace(/[\s_]+/g, "-")
    .replace(/[^a-z0-9\u4e00-\u9fa5-]/g, "")
    .replace(/-+/g, "-")
    .replace(/^-|-$/g, "");
  if (!normalized) {
    return `project-${crypto.randomBytes(3).toString("hex")}`;
  }
  return normalized.slice(0, 60);
}

export function assertSafeSlug(slug: string): string {
  if (!slug || slug.includes("/") || slug.includes("\\") || slug.includes("..")) {
    throw new Error(`Invalid project slug: ${slug}`);
  }
  return slug;
}

export function assertInsideDir(baseDir: string, targetPath: string): string {
  const resolvedBase = path.resolve(baseDir);
  const resolvedTarget = path.resolve(targetPath);
  if (resolvedTarget !== resolvedBase && !resolvedTarget.startsWith(resolvedBase + path.sep)) {
    throw new Error(`Path escapes allowed workspace directory: ${targetPath}`);
  }
  return resolvedTarget;
}
