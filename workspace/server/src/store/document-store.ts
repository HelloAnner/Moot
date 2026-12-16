import crypto from "node:crypto";
import { dbQuery, withTransaction } from "../db/pool.js";
import type { DocumentSection, DocumentSummary, DocumentTocItem } from "../types.js";

export interface ParsedMarkdownSection {
  id: string;
  parentSectionId: string | null;
  ord: number;
  level: number;
  heading: string;
  slug: string;
  summary: string;
  contentMd: string;
  charCount: number;
}

function makeSlug(text: string, ord: number): string {
  const anchorMatch = text.match(/\{#([a-zA-Z0-9_-]+)\}\s*$/);
  if (anchorMatch) return anchorMatch[1];
  const clean = text
    .replace(/\s*\{#[a-zA-Z0-9_-]+\}\s*$/, "")
    .toLowerCase()
    .replace(/[^a-z0-9\u4e00-\u9fa5]+/g, "-")
    .replace(/^-|-$/g, "")
    .slice(0, 48);
  return clean || `sec-${ord + 1}`;
}

function cleanHeading(raw: string): string {
  return raw.replace(/\s*\{#[a-zA-Z0-9_-]+\}\s*$/, "").trim();
}

function summarizeMd(md: string): string {
  return md
    .replace(/^#{1,6}\s+.*$/gm, "")
    .replace(/!\[[^\]]*\]\([^)]+\)/g, "[图示]")
    .replace(/```[\s\S]*?```/g, "[代码块]")
    .replace(/[`*_>#]/g, "")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 180);
}

/**
 * Hierarchically split arbitrarily long Markdown into ordered parent-child sections.
 * Handles 10MB+ documents linearly in a single pass with zero backtracking.
 */
export function splitMarkdownIntoSections(
  docId: string,
  markdown: string,
  fallbackTitle = "文档总览"
): { title: string; sections: ParsedMarkdownSection[] } {
  const normalized = markdown.replace(/\r\n/g, "\n");
  const lines = normalized.split("\n");
  let docTitle = fallbackTitle;

  const rawBlocks: Array<{
    level: number;
    heading: string;
    slug: string;
    lines: string[];
  }> = [];

  let inFence = false;
  let current: { level: number; heading: string; slug: string; lines: string[] } | null = null;

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    if (/^\s*```/.test(line)) {
      inFence = !inFence;
    }
    const hm = !inFence ? line.match(/^(#{1,4})\s+(.+)$/) : null;
    if (hm) {
      const level = hm[1].length;
      const rawText = hm[2].trim();
      const heading = cleanHeading(rawText);
      if (level === 1 && docTitle === fallbackTitle && heading) {
        docTitle = heading;
      }
      if (current) {
        rawBlocks.push(current);
      }
      current = {
        level,
        heading: heading || `章节 ${rawBlocks.length + 1}`,
        slug: makeSlug(rawText, rawBlocks.length),
        lines: [line],
      };
    } else {
      if (!current) {
        current = {
          level: 0,
          heading: fallbackTitle,
          slug: "preamble",
          lines: [],
        };
      }
      current.lines.push(line);
    }
  }
  if (current) rawBlocks.push(current);

  // Filter empty preamble if real sections exist
  const meaningful =
    rawBlocks.length > 1 && rawBlocks[0].level === 0 && rawBlocks[0].lines.join("\n").trim().length === 0
      ? rawBlocks.slice(1)
      : rawBlocks;

  if (meaningful.length === 0) {
    meaningful.push({
      level: 1,
      heading: fallbackTitle,
      slug: "sec-1",
      lines: [normalized],
    });
  }

  // Build parent hierarchy stack & disambiguate duplicate slugs
  const usedSlugs = new Map<string, number>();
  const stack: Array<{ level: number; id: string }> = [];
  const sections: ParsedMarkdownSection[] = [];

  for (let ord = 0; ord < meaningful.length; ord++) {
    const b = meaningful[ord];
    const count = usedSlugs.get(b.slug) || 0;
    usedSlugs.set(b.slug, count + 1);
    const uniqueSlug = count === 0 ? b.slug : `${b.slug}-${count + 1}`;
    const id = `${docId}::${uniqueSlug}`;

    while (stack.length > 0 && stack[stack.length - 1].level >= b.level) {
      stack.pop();
    }
    const parentSectionId = stack.length > 0 ? stack[stack.length - 1].id : null;
    stack.push({ level: b.level, id });

    const contentMd = b.lines.join("\n").trim();
    sections.push({
      id,
      parentSectionId,
      ord,
      level: b.level,
      heading: b.heading,
      slug: uniqueSlug,
      summary: summarizeMd(contentMd),
      contentMd,
      charCount: contentMd.length,
    });
  }

  return { title: docTitle, sections };
}

function mapDocRow(row: any): DocumentSummary {
  return {
    id: row.id,
    projectId: row.project_id,
    nodeId: row.node_id,
    title: row.title,
    summary: row.summary || "",
    toc: Array.isArray(row.toc) ? row.toc : [],
    sectionCount: Number(row.section_count || 0),
    totalChars: Number(row.total_chars || 0),
    assetCount: Number(row.asset_count || 0),
    sourceFilename: row.source_filename || null,
    version: Number(row.version || 1),
    updatedAt: row.updated_at ? new Date(row.updated_at).toISOString() : new Date().toISOString(),
  };
}

function mapSectionRow(row: any): DocumentSection {
  return {
    id: row.id,
    documentId: row.document_id,
    parentSectionId: row.parent_section_id || null,
    ord: Number(row.ord || 0),
    level: Number(row.level || 1),
    heading: row.heading,
    slug: row.slug,
    summary: row.summary || "",
    contentMd: row.content_md || "",
    charCount: Number(row.char_count || 0),
    updatedAt: row.updated_at ? new Date(row.updated_at).toISOString() : new Date().toISOString(),
  };
}

export async function upsertChunkedDocument(input: {
  projectId: string;
  nodeId: string;
  markdown: string;
  title?: string;
  sourceFilename?: string | null;
  assets?: Array<{ relPath: string; blobKey: string; mimeType: string; byteSize: number }>;
}): Promise<DocumentSummary> {
  const existing = await dbQuery("SELECT id, version FROM documents WHERE project_id = $1 AND node_id = $2", [
    input.projectId,
    input.nodeId,
  ]);
  const docId = existing.rows[0]?.id || `doc-${crypto.randomBytes(6).toString("hex")}`;
  const nextVersion = Number(existing.rows[0]?.version || 0) + 1;

  const parsed = splitMarkdownIntoSections(docId, input.markdown, input.title || "产品需求文档");
  const title = input.title?.trim() || parsed.title;
  const totalChars = parsed.sections.reduce((acc, s) => acc + s.charCount, 0);
  const toc: DocumentTocItem[] = parsed.sections.map((s) => ({
    id: s.id,
    parentSectionId: s.parentSectionId,
    heading: s.heading,
    level: s.level,
    ord: s.ord,
    slug: s.slug,
    summary: s.summary,
    charCount: s.charCount,
  }));
  const docSummary =
    parsed.sections.find((s) => s.summary)?.summary || summarizeMd(input.markdown);

  return withTransaction(async (client) => {
    const assetCount = input.assets ? input.assets.length : undefined;
    const upserted = await client.query(
      `INSERT INTO documents
        (id, project_id, node_id, title, summary, toc, section_count, total_chars, asset_count, source_filename, version, updated_at)
       VALUES ($1,$2,$3,$4,$5,$6::jsonb,$7,$8,$9,$10,$11,NOW())
       ON CONFLICT (project_id, node_id) DO UPDATE SET
         title = EXCLUDED.title,
         summary = EXCLUDED.summary,
         toc = EXCLUDED.toc,
         section_count = EXCLUDED.section_count,
         total_chars = EXCLUDED.total_chars,
         asset_count = COALESCE($12, documents.asset_count),
         source_filename = COALESCE(EXCLUDED.source_filename, documents.source_filename),
         version = EXCLUDED.version,
         updated_at = NOW()
       RETURNING *`,
      [
        docId,
        input.projectId,
        input.nodeId,
        title,
        docSummary,
        JSON.stringify(toc),
        parsed.sections.length,
        totalChars,
        assetCount ?? 0,
        input.sourceFilename ?? null,
        nextVersion,
        assetCount ?? null,
      ]
    );

    await client.query("DELETE FROM document_sections WHERE document_id = $1", [docId]);

    for (const s of parsed.sections) {
      await client.query(
        `INSERT INTO document_sections
          (id, document_id, parent_section_id, ord, level, heading, slug, summary, content_md, char_count, updated_at)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,NOW())`,
        [
          s.id,
          docId,
          s.parentSectionId,
          s.ord,
          s.level,
          s.heading,
          s.slug,
          s.summary,
          s.contentMd,
          s.charCount,
        ]
      );
    }

    if (input.assets && input.assets.length > 0) {
      await client.query("DELETE FROM document_assets WHERE document_id = $1", [docId]);
      for (const a of input.assets) {
        await client.query(
          `INSERT INTO document_assets (id, project_id, document_id, rel_path, blob_key, mime_type, byte_size)
           VALUES ($1,$2,$3,$4,$5,$6,$7)`,
          [
            `ast-${crypto.randomBytes(5).toString("hex")}`,
            input.projectId,
            docId,
            a.relPath,
            a.blobKey,
            a.mimeType,
            a.byteSize,
          ]
        );
      }
    }

    return mapDocRow(upserted.rows[0]);
  });
}

export async function getDocumentSummary(
  projectId: string,
  nodeId: string
): Promise<DocumentSummary | null> {
  const res = await dbQuery(
    "SELECT * FROM documents WHERE project_id = $1 AND node_id = $2 LIMIT 1",
    [projectId, nodeId]
  );
  return res.rows[0] ? mapDocRow(res.rows[0]) : null;
}

export async function listProjectDocumentSummaries(
  projectId: string
): Promise<Record<string, DocumentSummary>> {
  const res = await dbQuery("SELECT * FROM documents WHERE project_id = $1", [projectId]);
  const out: Record<string, DocumentSummary> = {};
  for (const row of res.rows) {
    const mapped = mapDocRow(row);
    out[mapped.nodeId] = mapped;
  }
  return out;
}

export async function listDocumentSections(
  projectId: string,
  nodeId: string,
  opts?: { offset?: number; limit?: number }
): Promise<{ document: DocumentSummary | null; sections: DocumentSection[]; total: number }> {
  const doc = await getDocumentSummary(projectId, nodeId);
  if (!doc) return { document: null, sections: [], total: 0 };
  const offset = Math.max(0, Number(opts?.offset || 0));
  const limit = Math.min(100, Math.max(1, Number(opts?.limit || 25)));
  const res = await dbQuery(
    `SELECT * FROM document_sections
     WHERE document_id = $1
     ORDER BY ord ASC
     LIMIT $2 OFFSET $3`,
    [doc.id, limit, offset]
  );
  return {
    document: doc,
    sections: res.rows.map(mapSectionRow),
    total: doc.sectionCount,
  };
}

export async function getDocumentSectionByIdOrSlug(
  projectId: string,
  nodeId: string,
  idOrSlug: string
): Promise<DocumentSection | null> {
  const doc = await getDocumentSummary(projectId, nodeId);
  if (!doc) return null;
  const clean = idOrSlug.trim();
  const res = await dbQuery(
    `SELECT * FROM document_sections
     WHERE document_id = $1 AND (id = $2 OR slug = $2 OR LOWER(heading) = LOWER($2))
     ORDER BY ord ASC LIMIT 1`,
    [doc.id, clean]
  );
  return res.rows[0] ? mapSectionRow(res.rows[0]) : null;
}

export async function searchDocumentSections(
  projectId: string,
  nodeId: string,
  queryText: string,
  limit = 15
): Promise<Array<{ section: DocumentSection; snippet: string }>> {
  const doc = await getDocumentSummary(projectId, nodeId);
  if (!doc || !queryText.trim()) return [];
  const q = queryText.trim();
  const res = await dbQuery(
    `SELECT * FROM document_sections
     WHERE document_id = $1
       AND (
         tsv @@ plainto_tsquery('simple', $2)
         OR heading ILIKE $3
         OR content_md ILIKE $3
       )
     ORDER BY ord ASC
     LIMIT $4`,
    [doc.id, q, `%${q}%`, limit]
  );
  return res.rows.map((row) => {
    const sec = mapSectionRow(row);
    const idx = sec.contentMd.toLowerCase().indexOf(q.toLowerCase());
    let snippet = sec.summary;
    if (idx >= 0) {
      const start = Math.max(0, idx - 60);
      const end = Math.min(sec.contentMd.length, idx + q.length + 110);
      snippet = (start > 0 ? "…" : "") + sec.contentMd.slice(start, end).replace(/\s+/g, " ") + (end < sec.contentMd.length ? "…" : "");
    }
    return { section: sec, snippet };
  });
}

export async function upsertSingleDocumentSection(input: {
  projectId: string;
  nodeId: string;
  sectionIdOrSlug?: string;
  heading: string;
  level?: number;
  contentMd: string;
}): Promise<{ document: DocumentSummary; section: DocumentSection }> {
  let doc = await getDocumentSummary(input.projectId, input.nodeId);
  if (!doc) {
    const headingPrefix = "#".repeat(Math.min(4, Math.max(1, input.level || 2)));
    const initial = `${headingPrefix} ${input.heading}\n\n${input.contentMd}`;
    doc = await upsertChunkedDocument({
      projectId: input.projectId,
      nodeId: input.nodeId,
      markdown: initial,
    });
    const first = (await listDocumentSections(input.projectId, input.nodeId, { limit: 1 })).sections[0];
    return { document: doc, section: first };
  }

  return withTransaction(async (client) => {
    const existingRes = input.sectionIdOrSlug
      ? await client.query(
          `SELECT * FROM document_sections
           WHERE document_id = $1 AND (id = $2 OR slug = $2)
           LIMIT 1`,
          [doc!.id, input.sectionIdOrSlug.trim()]
        )
      : { rows: [] };

    const level = Math.min(4, Math.max(1, input.level || existingRes.rows[0]?.level || 2));
    const cleanHead = cleanHeading(input.heading);
    const hasHeadingLine = /^#{1,6}\s+/.test(input.contentMd.trim());
    const fullContent = hasHeadingLine
      ? input.contentMd.trim()
      : `${"#".repeat(level)} ${cleanHead}\n\n${input.contentMd.trim()}`;
    const summary = summarizeMd(fullContent);

    let savedRow: any;
    if (existingRes.rows[0]) {
      const upd = await client.query(
        `UPDATE document_sections
         SET heading = $2, level = $3, summary = $4, content_md = $5, char_count = $6, updated_at = NOW()
         WHERE id = $1
         RETURNING *`,
        [existingRes.rows[0].id, cleanHead, level, summary, fullContent, fullContent.length]
      );
      savedRow = upd.rows[0];
    } else {
      const ordRes = await client.query(
        "SELECT COALESCE(MAX(ord), -1) + 1 AS next_ord FROM document_sections WHERE document_id = $1",
        [doc!.id]
      );
      const ord = Number(ordRes.rows[0]?.next_ord || 0);
      const slug = makeSlug(input.sectionIdOrSlug || cleanHead, ord);
      const id = `${doc!.id}::${slug}-${crypto.randomBytes(2).toString("hex")}`;
      const ins = await client.query(
        `INSERT INTO document_sections
          (id, document_id, parent_section_id, ord, level, heading, slug, summary, content_md, char_count, updated_at)
         VALUES ($1,$2,NULL,$3,$4,$5,$6,$7,$8,$9,NOW())
         RETURNING *`,
        [id, doc!.id, ord, level, cleanHead, slug, summary, fullContent, fullContent.length]
      );
      savedRow = ins.rows[0];
    }

    // Recompute lightweight TOC & stats
    const allRes = await client.query(
      "SELECT id, parent_section_id, heading, level, ord, slug, summary, char_count FROM document_sections WHERE document_id = $1 ORDER BY ord ASC",
      [doc!.id]
    );
    const toc: DocumentTocItem[] = allRes.rows.map((r) => ({
      id: r.id,
      parentSectionId: r.parent_section_id || null,
      heading: r.heading,
      level: Number(r.level || 1),
      ord: Number(r.ord || 0),
      slug: r.slug,
      summary: r.summary || "",
      charCount: Number(r.char_count || 0),
    }));
    const totalChars = toc.reduce((acc, s) => acc + s.charCount, 0);

    const docUpd = await client.query(
      `UPDATE documents
       SET toc = $2::jsonb, section_count = $3, total_chars = $4, version = version + 1, updated_at = NOW()
       WHERE id = $1
       RETURNING *`,
      [doc!.id, JSON.stringify(toc), toc.length, totalChars]
    );

    return {
      document: mapDocRow(docUpd.rows[0]),
      section: mapSectionRow(savedRow),
    };
  });
}

export async function assembleFullDocumentMarkdown(
  projectId: string,
  nodeId: string,
  maxChars = 250_000
): Promise<string> {
  const doc = await getDocumentSummary(projectId, nodeId);
  if (!doc) return "";
  const res = await dbQuery(
    "SELECT content_md FROM document_sections WHERE document_id = $1 ORDER BY ord ASC",
    [doc.id]
  );
  let acc = "";
  for (const row of res.rows) {
    const chunk = String(row.content_md || "");
    if (acc.length + chunk.length > maxChars) {
      acc += (acc ? "\n\n" : "") + chunk.slice(0, Math.max(0, maxChars - acc.length));
      break;
    }
    acc += (acc ? "\n\n" : "") + chunk;
  }
  return acc;
}

export async function updateDocumentMetadata(
  projectId: string,
  nodeId: string,
  patch: { title?: string; summary?: string }
): Promise<DocumentSummary | null> {
  const existing = await getDocumentSummary(projectId, nodeId);
  if (!existing) return null;
  const nextTitle = patch.title?.trim() || existing.title;
  const nextSummary = patch.summary?.trim() || existing.summary;
  const res = await dbQuery(
    `UPDATE documents
     SET title = $3, summary = $4, updated_at = NOW()
     WHERE project_id = $1 AND node_id = $2
     RETURNING *`,
    [projectId, nodeId, nextTitle, nextSummary]
  );
  return res.rows[0] ? mapDocRow(res.rows[0]) : null;
}

export async function resolveDocumentAssetBlobKey(
  projectId: string,
  relPath: string
): Promise<string | null> {
  const clean = decodeURIComponent(relPath).replace(/^\/+/, "");
  const res = await dbQuery(
    `SELECT blob_key FROM document_assets
     WHERE project_id = $1 AND (rel_path = $2 OR blob_key = $2)
     ORDER BY created_at DESC LIMIT 1`,
    [projectId, clean]
  );
  return res.rows[0]?.blob_key || null;
}
