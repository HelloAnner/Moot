import fs from "node:fs/promises";
import path from "node:path";
import YAML from "yaml";
import { config } from "../config.js";
import type { SkillDescriptor } from "../types.js";
import { ensureDir, exists, readTextOrNull, sanitizeSlug, writeTextAtomic } from "./fs-utils.js";

function parseSkillFile(content: string, filePath: string, source: "core" | "external" | "custom"): SkillDescriptor {
  const match = content.match(/^---\r?\n([\s\S]*?)\r?\n---\r?\n?([\s\S]*)$/);
  let meta: Record<string, any> = {};
  if (match) {
    try {
      meta = (YAML.parse(match[1]) as Record<string, any>) || {};
    } catch {
      meta = {};
    }
  }
  const fallbackName = path.basename(path.dirname(filePath));
  const name = String(meta.name || fallbackName);
  const pack = String(meta.pack || (source === "core" ? "moot-core" : source === "custom" ? "custom" : "community"));
  const purpose = String(
    meta.purpose || meta.description || content.split("\n").find((l) => l.trim() && !l.startsWith("#") && !l.startsWith("---")) || ""
  ).trim();

  return {
    id: sanitizeSlug(name),
    name,
    pack,
    source,
    purpose,
    filePath,
    content,
  };
}

async function walkSkills(dir: string, source: "core" | "external" | "custom", out: SkillDescriptor[]): Promise<void> {
  if (!(await exists(dir))) return;
  const entries = await fs.readdir(dir, { withFileTypes: true });
  for (const entry of entries) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      const nextSource = entry.name === "external" ? "external" : source;
      await walkSkills(full, nextSource, out);
    } else if (entry.isFile() && entry.name.toUpperCase() === "SKILL.MD") {
      const text = await readTextOrNull(full);
      if (text) {
        out.push(parseSkillFile(text, full, source));
      }
    }
  }
}

export async function listAllSkills(): Promise<SkillDescriptor[]> {
  const found: SkillDescriptor[] = [];
  const [repoSkillsDir, dataSkillsDir] = config.skillsDirs;
  await walkSkills(repoSkillsDir, "core", found);
  await walkSkills(dataSkillsDir, "custom", found);

  // Deduplicate by id (custom overrides core/external if same id)
  const map = new Map<string, SkillDescriptor>();
  for (const skill of found) {
    map.set(skill.id, skill);
  }
  return Array.from(map.values()).sort((a, b) => {
    if (a.source === "core" && b.source !== "core") return -1;
    if (b.source === "core" && a.source !== "core") return 1;
    return a.name.localeCompare(b.name);
  });
}

export async function getSkillById(idOrName: string): Promise<SkillDescriptor | null> {
  const all = await listAllSkills();
  const key = idOrName.trim().toLowerCase();
  return (
    all.find((s) => s.id.toLowerCase() === key || s.name.toLowerCase() === key) || null
  );
}

export async function registerCustomSkill(input: {
  name: string;
  purpose: string;
  body: string;
  pack?: string;
}): Promise<SkillDescriptor> {
  const id = sanitizeSlug(input.name);
  const customRoot = config.skillsDirs[1];
  const skillDir = path.join(customRoot, id);
  await ensureDir(skillDir);
  const filePath = path.join(skillDir, "SKILL.md");

  const hasFrontmatter = input.body.trimStart().startsWith("---");
  const fullContent = hasFrontmatter
    ? input.body
    : [
        "---",
        `name: ${JSON.stringify(input.name.trim())}`,
        `pack: ${JSON.stringify(input.pack?.trim() || "custom")}`,
        `purpose: ${JSON.stringify(input.purpose.trim())}`,
        "---",
        "",
        input.body.trim(),
        "",
      ].join("\n");

  await writeTextAtomic(filePath, fullContent);
  return parseSkillFile(fullContent, filePath, "custom");
}
