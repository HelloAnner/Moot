import fs from "node:fs/promises";
import { createWriteStream } from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import zlib from "node:zlib";
import { pipeline } from "node:stream/promises";
import yauzl from "yauzl";
import { config } from "../config.js";
import { dbQuery } from "../db/pool.js";
import { assertInsideDir, ensureDir, exists } from "./fs-utils.js";
import { upsertChunkedDocument } from "./document-store.js";
import type {
  DocumentCategory,
  DocumentSummary,
  ProjectUploadRecord,
  SpatialNodeAccent,
  UploadManifestEntry,
} from "../types.js";

const IMAGE_EXTS = new Set([".png", ".jpg", ".jpeg", ".gif", ".webp", ".svg", ".bmp", ".avif"]);
const DOC_EXTS = new Set([".md", ".markdown", ".txt"]);
const SPEC_EXTS = new Set([".json", ".yaml", ".yml", ".toml", ".sql", ".csv", ".tsv", ".xml", ".graphql", ".proto"]);
const TEXT_EXTS = new Set([
  ".md",
  ".markdown",
  ".txt",
  ".json",
  ".yaml",
  ".yml",
  ".csv",
  ".tsv",
  ".xml",
  ".sql",
  ".graphql",
  ".proto",
  ".ts",
  ".tsx",
  ".js",
  ".py",
  ".go",
  ".java",
  ".html",
  ".css",
  ".env",
  ".toml",
]);

export interface FileClassification {
  docCategory: DocumentCategory;
  categoryLabel: string;
  accent: SpatialNodeAccent;
}

export function classifyDroppedFile(
  originalName: string,
  ext: string,
  textSample = ""
): FileClassification {
  const lowerName = originalName.toLowerCase();
  const sample = `${lowerName}\n${textSample.slice(0, 1200)}`.toLowerCase();
  if (SPEC_EXTS.has(ext) || /(openapi|swagger|schema|contract|api[-_ ]?spec|接口|契约)/.test(sample)) {
    return { docCategory: "api_spec", categoryLabel: "接口与规格", accent: "cyan" };
  }
  if (/(prd|需求文档|product requirement|用户故事|产品方案)/.test(sample)) {
    return { docCategory: "prd", categoryLabel: "需求补充", accent: "blue" };
  }
  if (/(架构|architecture|ddd|领域|拓扑|系统设计|rfc|adr)/.test(sample)) {
    return { docCategory: "architecture", categoryLabel: "架构设计", accent: "emerald" };
  }
  if (/(会议|纪要|评审|复盘|meeting|minutes|decision|决策)/.test(sample)) {
    return { docCategory: "meeting", categoryLabel: "评审与决策", accent: "amber" };
  }
  if (/(设计|方案|design|重构|实现|开发|tech[-_ ]?spec|开发文档)/.test(sample)) {
    return { docCategory: "design", categoryLabel: "技术方案", accent: "violet" };
  }
  if (ext === ".pdf" || IMAGE_EXTS.has(ext)) {
    return { docCategory: "reference", categoryLabel: ext === ".pdf" ? "PDF 文档" : "参考资料", accent: "slate" };
  }
  return { docCategory: "dev_note", categoryLabel: "研发文档", accent: "blue" };
}

function decodePdfLiteralString(raw: string): string {
  return raw
    .replace(/\\n/g, "\n")
    .replace(/\\r/g, "\r")
    .replace(/\\t/g, "\t")
    .replace(/\\\(/g, "(")
    .replace(/\\\)/g, ")")
    .replace(/\\\\/g, "\\");
}

function extractTextOperatorsFromPdfChunk(chunk: string): string[] {
  const parts: string[] = [];
  const tjMatches = chunk.matchAll(/\(([^()\\]*(?:\\.[^()\\]*)*)\)\s*Tj/g);
  for (const m of tjMatches) {
    const t = decodePdfLiteralString(m[1]).trim();
    if (t.length >= 2) parts.push(t);
  }
  const tjArrayMatches = chunk.matchAll(/\[([\s\S]{1,1200}?)\]\s*TJ/g);
  for (const m of tjArrayMatches) {
    const inner = Array.from(m[1].matchAll(/\(([^()\\]*(?:\\.[^()\\]*)*)\)/g))
      .map((s) => decodePdfLiteralString(s[1]))
      .join("");
    if (inner.trim().length >= 2) parts.push(inner.trim());
  }
  return parts;
}

/**
 * Pure-JS zero-crash best-effort PDF metadata & text extractor.
 * Never throws on encrypted, binary, or scanned PDFs.
 */
export function extractPdfTextBestEffort(buf: Buffer): {
  pageCount: number;
  title?: string;
  extractedText: string;
} {
  try {
    const latin = buf.toString("latin1");
    const pageMatches = latin.match(/\/Type\s*\/Page\b(?!s)/g);
    const pageCount = pageMatches ? pageMatches.length : 1;
    const titleMatch = latin.match(/\/Title\s*\(([^()\\]*(?:\\.[^()\\]*)*)\)/);
    const rawTitle = titleMatch ? decodePdfLiteralString(titleMatch[1]).trim() : undefined;
    const title = rawTitle && /^[\x20-\x7e\u4e00-\u9fa5]{2,80}$/.test(rawTitle) ? rawTitle : undefined;

    const pieces: string[] = [];
    // 1. Scan uncompressed text blocks
    pieces.push(...extractTextOperatorsFromPdfChunk(latin.slice(0, 600_000)));

    // 2. Try inflating FlateDecode streams (capped for performance)
    let streamCount = 0;
    let searchPos = 0;
    while (streamCount < 40 && pieces.join(" ").length < 24_000) {
      const startIdx = latin.indexOf("stream", searchPos);
      if (startIdx < 0) break;
      const endIdx = latin.indexOf("endstream", startIdx + 6);
      if (endIdx < 0) break;
      searchPos = endIdx + 9;
      streamCount++;

      let dataStart = startIdx + 6;
      if (buf[dataStart] === 0x0d && buf[dataStart + 1] === 0x0a) dataStart += 2;
      else if (buf[dataStart] === 0x0a || buf[dataStart] === 0x0d) dataStart += 1;
      const slice = buf.subarray(dataStart, endIdx);
      if (slice.length === 0 || slice.length > 2 * 1024 * 1024) continue;
      try {
        const inflated = zlib.inflateSync(slice).toString("latin1");
        pieces.push(...extractTextOperatorsFromPdfChunk(inflated));
      } catch {
        // Ignore non-flate / image / encrypted streams
      }
    }

    const cleaned = pieces
      .map((p) => p.replace(/[^\x20-\x7e\u4e00-\u9fa5\n\r\t]/g, " ").replace(/\s+/g, " ").trim())
      .filter((p) => p.length >= 2)
      .join("\n")
      .slice(0, 24_000);

    return { pageCount, title, extractedText: cleaned };
  } catch {
    return { pageCount: 1, extractedText: "" };
  }
}

function cleanFileTitleStem(originalName: string): string {
  const base = path.basename(originalName, path.extname(originalName));
  return base.replace(/[_]+/g, " ").trim() || originalName;
}

function guessMime(filePath: string): string {
  const ext = path.extname(filePath).toLowerCase();
  const map: Record<string, string> = {
    ".md": "text/markdown",
    ".markdown": "text/markdown",
    ".txt": "text/plain",
    ".json": "application/json",
    ".yaml": "application/yaml",
    ".yml": "application/yaml",
    ".csv": "text/csv",
    ".png": "image/png",
    ".jpg": "image/jpeg",
    ".jpeg": "image/jpeg",
    ".gif": "image/gif",
    ".webp": "image/webp",
    ".svg": "image/svg+xml",
    ".pdf": "application/pdf",
    ".zip": "application/zip",
  };
  return map[ext] || "application/octet-stream";
}

function normalizePosix(p: string): string {
  return p.split(path.sep).join("/");
}

function extractZipStreaming(zipPath: string, extractRoot: string): Promise<void> {
  return new Promise((resolve, reject) => {
    yauzl.open(zipPath, { lazyEntries: true, decodeStrings: true }, (err, zipfile) => {
      if (err || !zipfile) {
        reject(err || new Error("无法打开压缩包"));
        return;
      }
      let settled = false;
      const fail = (e: Error) => {
        if (settled) return;
        settled = true;
        try {
          zipfile.close();
        } catch {
          // ignore
        }
        reject(e);
      };

      zipfile.on("error", fail);
      zipfile.on("end", () => {
        if (!settled) {
          settled = true;
          resolve();
        }
      });

      zipfile.on("entry", async (entry: yauzl.Entry) => {
        try {
          const rawName = entry.fileName.replace(/\\/g, "/");
          if (rawName.startsWith("/") || rawName.split("/").includes("..")) {
            fail(new Error(`压缩包包含不安全路径：${rawName}`));
            return;
          }
          if (rawName.startsWith("__MACOSX/") || path.posix.basename(rawName) === ".DS_Store") {
            zipfile.readEntry();
            return;
          }
          if (rawName.endsWith("/")) {
            zipfile.readEntry();
            return;
          }
          const dest = assertInsideDir(extractRoot, path.join(extractRoot, rawName));
          await ensureDir(path.dirname(dest));
          zipfile.openReadStream(entry, async (streamErr, readStream) => {
            if (streamErr || !readStream) {
              fail(streamErr || new Error(`读取压缩条目失败：${rawName}`));
              return;
            }
            try {
              await pipeline(readStream, createWriteStream(dest));
              zipfile.readEntry();
            } catch (pipeErr: any) {
              fail(pipeErr instanceof Error ? pipeErr : new Error(String(pipeErr)));
            }
          });
        } catch (entryErr: any) {
          fail(entryErr instanceof Error ? entryErr : new Error(String(entryErr)));
        }
      });

      zipfile.readEntry();
    });
  });
}

async function walkFiles(dir: string, root: string, out: string[] = []): Promise<string[]> {
  const entries = await fs.readdir(dir, { withFileTypes: true });
  for (const e of entries) {
    if (e.name === "__MACOSX" || e.name === ".DS_Store") continue;
    const full = path.join(dir, e.name);
    if (e.isDirectory()) {
      await walkFiles(full, root, out);
    } else if (e.isFile()) {
      out.push(normalizePosix(path.relative(root, full)));
    }
  }
  return out;
}

function rewriteAssetLinksToBlobApi(
  markdown: string,
  slug: string,
  mdRelDir: string,
  relToBlobKey: Map<string, string>
): string {
  const resolveUrl = (rawHref: string): string => {
    const trimmed = rawHref.trim().replace(/^<|>$/g, "");
    if (!trimmed || /^(https?:|data:|\/v1\/)/i.test(trimmed)) return rawHref;
    const cleaned = decodeURIComponent(trimmed.split("?")[0].split("#")[0]);
    const joined = normalizePosix(path.posix.normalize(path.posix.join(mdRelDir, cleaned))).replace(/^\.\//, "");
    const direct = relToBlobKey.get(joined);
    if (direct) return `/v1/projects/${slug}/blobs/${direct.split("/").map(encodeURIComponent).join("/")}`;
    const base = path.posix.basename(cleaned);
    for (const [k, v] of relToBlobKey.entries()) {
      if (path.posix.basename(k) === base) {
        return `/v1/projects/${slug}/blobs/${v.split("/").map(encodeURIComponent).join("/")}`;
      }
    }
    return rawHref;
  };

  let updated = markdown.replace(/!\[([^\]]*)\]\(([^)\s]+)(\s+"[^"]*")?\)/g, (_all, alt, src, title = "") => {
    return `![${alt}](${resolveUrl(src)}${title})`;
  });
  updated = updated.replace(/(<img\b[^>]*?\bsrc=["'])([^"']+)(["'])/gi, (_all, pre, src, post) => {
    return `${pre}${resolveUrl(src)}${post}`;
  });
  return updated;
}

function mapUploadRow(row: any): ProjectUploadRecord {
  return {
    id: row.id,
    projectId: row.project_id,
    uploadedBy: row.uploaded_by,
    scopeNodeId: row.scope_node_id || null,
    originalName: row.original_name,
    mimeType: row.mime_type,
    byteSize: Number(row.byte_size || 0),
    isArchive: Boolean(row.is_archive),
    blobRoot: row.blob_root,
    manifest: Array.isArray(row.manifest) ? row.manifest : [],
    summary: row.summary || "",
    createdAt: row.created_at ? new Date(row.created_at).toISOString() : new Date().toISOString(),
  };
}

export interface UniversalIngestResult {
  upload: ProjectUploadRecord;
  document?: DocumentSummary;
  kind: "zip" | "markdown" | "image" | "pdf" | "spec" | "file";
  fileName: string;
  fileExt: string;
  sizeBytes: number;
  prdChars?: number;
  sections?: Array<{ id: string; title: string; level: number }>;
  imageCount: number;
  imagePaths: string[];
  primaryBlobKey?: string;
  inferredTitle: string;
  classification: FileClassification;
  textPreview: string;
  summaryText: string;
}

export async function ingestProjectUpload(input: {
  projectId: string;
  slug: string;
  uploadedBy: string;
  tempFilePath: string;
  originalName: string;
  sizeBytes: number;
  scopeNodeId?: string;
  ingestAsDocumentNodeId?: string;
  createFallbackDocument?: boolean;
}): Promise<UniversalIngestResult> {
  const ext = path.extname(input.originalName).toLowerCase();
  const uploadId = `upl-${Date.now().toString(36)}-${crypto.randomBytes(3).toString("hex")}`;
  const blobRelRoot = normalizePosix(path.posix.join(input.slug, uploadId));
  const blobAbsRoot = assertInsideDir(config.blobsDir, path.join(config.blobsDir, blobRelRoot));
  await ensureDir(blobAbsRoot);

  const manifest: UploadManifestEntry[] = [];
  const relToBlobKey = new Map<string, string>();
  const docAssets: Array<{ relPath: string; blobKey: string; mimeType: string; byteSize: number }> = [];
  const mdFiles: Array<{ rel: string; abs: string; size: number }> = [];

  const isZip = ext === ".zip";

  if (isZip) {
    await extractZipStreaming(input.tempFilePath, blobAbsRoot);
    const relFiles = await walkFiles(blobAbsRoot, blobAbsRoot);

    for (const rel of relFiles) {
      const abs = path.join(blobAbsRoot, rel);
      const stat = await fs.stat(abs);
      const fext = path.extname(rel).toLowerCase();
      const mimeType = guessMime(rel);
      const isText = TEXT_EXTS.has(fext);
      const blobKey = normalizePosix(path.posix.join(blobRelRoot, rel));
      relToBlobKey.set(rel, blobKey);

      let preview: string | undefined;
      if (isText && stat.size < 2 * 1024 * 1024) {
        const fh = await fs.open(abs, "r");
        try {
          const buf = Buffer.alloc(Math.min(stat.size, 600));
          await fh.read(buf, 0, buf.length, 0);
          preview = buf.toString("utf-8").replace(/\s+/g, " ").trim().slice(0, 220);
        } finally {
          await fh.close();
        }
      }

      manifest.push({
        relPath: rel,
        byteSize: stat.size,
        mimeType,
        isText,
        preview,
      });

      if (DOC_EXTS.has(fext)) {
        mdFiles.push({ rel, abs, size: stat.size });
      } else if (IMAGE_EXTS.has(fext) || fext === ".pdf") {
        docAssets.push({ relPath: rel, blobKey, mimeType, byteSize: stat.size });
      }
    }
  } else {
    const safeName = input.originalName.replace(/[^a-zA-Z0-9\u4e00-\u9fa5._-]/g, "_");
    const dest = assertInsideDir(blobAbsRoot, path.join(blobAbsRoot, safeName));
    await fs.copyFile(input.tempFilePath, dest);
    const mimeType = guessMime(safeName);
    const isText = TEXT_EXTS.has(ext);
    const blobKey = normalizePosix(path.posix.join(blobRelRoot, safeName));
    relToBlobKey.set(safeName, blobKey);

    let preview: string | undefined;
    if (isText && input.sizeBytes < 2 * 1024 * 1024) {
      const text = await fs.readFile(dest, "utf-8");
      preview = text.replace(/\s+/g, " ").trim().slice(0, 220);
    }

    manifest.push({
      relPath: safeName,
      byteSize: input.sizeBytes,
      mimeType,
      isText,
      preview,
    });

    if (DOC_EXTS.has(ext)) {
      mdFiles.push({ rel: safeName, abs: dest, size: input.sizeBytes });
    } else if (IMAGE_EXTS.has(ext) || ext === ".pdf") {
      docAssets.push({ relPath: safeName, blobKey, mimeType, byteSize: input.sizeBytes });
    }
  }

  // Decide if we should chunk primary Markdown into PostgreSQL `documents` + `document_sections`
  const targetDocNodeId =
    input.ingestAsDocumentNodeId ||
    (input.scopeNodeId === "node-prd" || (mdFiles.length > 0 && !input.scopeNodeId) ? "node-prd" : undefined);

  let documentSummary: DocumentSummary | undefined;
  let assembledChars = 0;
  let textPreview = "";
  const stemTitle = cleanFileTitleStem(input.originalName);
  const primaryBlobKey =
    !isZip && manifest[0]
      ? relToBlobKey.get(manifest[0].relPath)
      : manifest[0]
      ? relToBlobKey.get(manifest[0].relPath)
      : undefined;
  const encodeBlobUrl = (blobKey: string) =>
    `/v1/projects/${encodeURIComponent(input.slug)}/blobs/${blobKey
      .split("/")
      .map(encodeURIComponent)
      .join("/")}`;

  if (targetDocNodeId && mdFiles.length > 0) {
    mdFiles.sort((a, b) => {
      const score = (p: string) => {
        const base = path.posix.basename(p).toLowerCase();
        if (base === "prd.md") return 1000;
        if (base === "index.md" || base === "readme.md") return 900;
        return 0;
      };
      const diff = score(b.rel) - score(a.rel);
      return diff !== 0 ? diff : b.size - a.size;
    });

    let combinedMd = "";
    if (mdFiles.length === 1) {
      const only = mdFiles[0];
      const raw = await fs.readFile(only.abs, "utf-8");
      const dir = path.posix.dirname(only.rel);
      const rewritten = rewriteAssetLinksToBlobApi(raw, input.slug, dir === "." ? "" : dir, relToBlobKey);
      combinedMd = /^#\s+/m.test(rewritten) ? rewritten : `# ${stemTitle}\n\n${rewritten}`;
    } else {
      const parts: string[] = [];
      for (const f of mdFiles) {
        const raw = await fs.readFile(f.abs, "utf-8");
        const dir = path.posix.dirname(f.rel);
        const fixed = rewriteAssetLinksToBlobApi(raw, input.slug, dir === "." ? "" : dir, relToBlobKey);
        parts.push(`<!-- source: ${f.rel} -->\n\n${fixed.trim()}`);
      }
      combinedMd = parts.join("\n\n---\n\n");
    }

    assembledChars = combinedMd.length;
    textPreview = combinedMd.slice(0, 4800);
    documentSummary = await upsertChunkedDocument({
      projectId: input.projectId,
      nodeId: targetDocNodeId,
      markdown: combinedMd,
      title: /^#\s+(.+)$/m.exec(combinedMd)?.[1]?.replace(/\s*\{#[^}]+\}\s*$/, "").trim() || stemTitle,
      sourceFilename: input.originalName,
      assets: docAssets,
    });
  } else if (targetDocNodeId && input.createFallbackDocument) {
    // Guarantee every dropped file type (.pdf / .json / .yaml / .zip without md / image / binary)
    // becomes an immediately readable, chunked document node in PostgreSQL!
    const sizeLabel =
      input.sizeBytes >= 1024 * 1024
        ? `${(input.sizeBytes / 1024 / 1024).toFixed(2)} MB`
        : `${Math.max(1, Math.round(input.sizeBytes / 1024))} KB`;
    let fallbackMd = "";
    let fallbackTitle = stemTitle;

    if (ext === ".pdf" && primaryBlobKey) {
      const pdfAbs = path.join(config.blobsDir, primaryBlobKey);
      const pdfBuf = await fs.readFile(pdfAbs).catch(() => Buffer.alloc(0));
      const pdfInfo = extractPdfTextBestEffort(pdfBuf);
      if (pdfInfo.title) fallbackTitle = pdfInfo.title;
      const downloadUrl = encodeBlobUrl(primaryBlobKey);
      fallbackMd = [
        `# ${fallbackTitle}`,
        "",
        `> **原始 PDF 文件**：\`${input.originalName}\`（${sizeLabel} · 约 ${pdfInfo.pageCount} 页）｜ [打开或下载原件](${downloadUrl})`,
        "",
        "## 文档提取内容",
        "",
        pdfInfo.extractedText
          ? pdfInfo.extractedText
          : "该 PDF 为扫描件或受压缩编码保护，暂未提取到纯文本段落；你可以直接点击上方链接在线预览或下载原始 PDF，或在底部指令栏补充说明交由 Moot 关联上下文。",
      ].join("\n");
    } else if (isZip) {
      const listLines = manifest
        .slice(0, 80)
        .map(
          (m) =>
            `- \`${m.relPath}\` (${Math.max(1, Math.round(m.byteSize / 1024))} KB · ${m.mimeType})${
              m.preview ? `\n  > ${m.preview.slice(0, 140)}` : ""
            }`
        );
      fallbackMd = [
        `# ${stemTitle}`,
        "",
        `> **压缩包资源**：\`${input.originalName}\`（${sizeLabel} · 共解压 ${manifest.length} 个文件）`,
        "",
        "## 文件清单与内容前瞻",
        "",
        ...(listLines.length ? listLines : ["- （压缩包为空）"]),
      ].join("\n");
    } else if (TEXT_EXTS.has(ext) && primaryBlobKey) {
      const txtAbs = path.join(config.blobsDir, primaryBlobKey);
      const rawText = await fs.readFile(txtAbs, "utf-8").catch(() => "");
      const lang = ext.replace(/^\./, "") || "text";
      const capped = rawText.length > 180_000 ? `${rawText.slice(0, 180_000)}\n\n// ... (文件较大，已截断预览，请点击上方链接下载原件)` : rawText;
      const downloadUrl = encodeBlobUrl(primaryBlobKey);
      fallbackMd = [
        `# ${stemTitle}`,
        "",
        `> **结构化规格 / 文本文件**：\`${input.originalName}\`（${sizeLabel}）｜ [查看原件](${downloadUrl})`,
        "",
        "## 文件内容",
        "",
        `\`\`\`${lang}`,
        capped,
        "```",
      ].join("\n");
    } else if (IMAGE_EXTS.has(ext) && primaryBlobKey) {
      const imgUrl = encodeBlobUrl(primaryBlobKey);
      fallbackMd = [
        `# ${stemTitle}`,
        "",
        `> **设计图 / 图片附件**：\`${input.originalName}\`（${sizeLabel}）`,
        "",
        `![${stemTitle}](${imgUrl})`,
      ].join("\n");
    } else {
      const downloadUrl = primaryBlobKey ? encodeBlobUrl(primaryBlobKey) : "";
      fallbackMd = [
        `# ${stemTitle}`,
        "",
        `> **项目附件**：\`${input.originalName}\`（${sizeLabel} · ${guessMime(input.originalName)}）${
          downloadUrl ? ` ｜ [下载原件](${downloadUrl})` : ""
        }`,
        "",
        "该文件已安全持久化至对象卷并与当前画布节点关联，可点击上方链接下载或由 Moot 纳入上下文跟踪。",
      ].join("\n");
    }

    assembledChars = fallbackMd.length;
    textPreview = fallbackMd.slice(0, 4800);
    documentSummary = await upsertChunkedDocument({
      projectId: input.projectId,
      nodeId: targetDocNodeId,
      markdown: fallbackMd,
      title: fallbackTitle,
      sourceFilename: input.originalName,
      assets: docAssets,
    });
  } else {
    textPreview = manifest
      .map((m) => `${m.relPath}: ${m.preview || ""}`)
      .join("\n")
      .slice(0, 2400);
  }

  const classification = classifyDroppedFile(input.originalName, ext, textPreview);
  const inferredTitle = documentSummary?.title || stemTitle;

  const sizeMb = (input.sizeBytes / 1024 / 1024).toFixed(2);
  const summaryText = isZip
    ? `已流式解压「${input.originalName}」（${sizeMb} MB，共 ${manifest.length} 个文件，含 ${mdFiles.length} 份文档与 ${docAssets.length} 份图片/附件）${
        documentSummary ? `，已分层切分为 ${documentSummary.sectionCount} 个章节入库 PostgreSQL` : ""
      }。`
    : documentSummary
    ? `已导入文档「${input.originalName}」（${assembledChars.toLocaleString()} 字符，分层切分为 ${documentSummary.sectionCount} 个章节入库 PostgreSQL）。`
    : `已上传文件「${input.originalName}」（${sizeMb} MB）至对象存储并登记供 Moot 统筹读取。`;

  const saved = await dbQuery(
    `INSERT INTO project_uploads
      (id, project_id, uploaded_by, scope_node_id, original_name, mime_type, byte_size, is_archive, blob_root, manifest, summary)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10::jsonb,$11)
     RETURNING *`,
    [
      uploadId,
      input.projectId,
      input.uploadedBy,
      input.scopeNodeId || null,
      input.originalName,
      guessMime(input.originalName),
      input.sizeBytes,
      isZip,
      blobRelRoot,
      JSON.stringify(manifest.slice(0, 500)),
      summaryText,
    ]
  );

  const kind: UniversalIngestResult["kind"] = isZip
    ? "zip"
    : DOC_EXTS.has(ext)
    ? "markdown"
    : ext === ".pdf"
    ? "pdf"
    : SPEC_EXTS.has(ext)
    ? "spec"
    : IMAGE_EXTS.has(ext)
    ? "image"
    : "file";

  return {
    upload: mapUploadRow(saved.rows[0]),
    document: documentSummary,
    kind,
    fileName: input.originalName,
    fileExt: ext || "",
    sizeBytes: input.sizeBytes,
    prdChars: assembledChars || undefined,
    sections: documentSummary?.toc.map((t) => ({ id: t.slug, title: t.heading, level: t.level })),
    imageCount: docAssets.length,
    imagePaths: docAssets.map((a) => a.blobKey).slice(0, 40),
    primaryBlobKey,
    inferredTitle,
    classification,
    textPreview,
    summaryText,
  };
}

export async function listProjectUploads(projectId: string, limit = 20): Promise<ProjectUploadRecord[]> {
  const res = await dbQuery(
    `SELECT * FROM project_uploads WHERE project_id = $1 ORDER BY created_at DESC LIMIT $2`,
    [projectId, limit]
  );
  return res.rows.map(mapUploadRow);
}

export async function readUploadFileSlice(
  projectId: string,
  uploadId: string,
  relPath: string,
  offset = 0,
  maxChars = 12000
): Promise<{ relPath: string; totalBytes: number; offset: number; content: string; truncated: boolean } | null> {
  const res = await dbQuery(
    "SELECT * FROM project_uploads WHERE project_id = $1 AND id = $2 LIMIT 1",
    [projectId, uploadId]
  );
  if (res.rows.length === 0) return null;
  const upload = mapUploadRow(res.rows[0]);
  const cleanRel = relPath.replace(/^\/+/, "");
  if (cleanRel.includes("..")) return null;
  const rootAbs = assertInsideDir(config.blobsDir, path.join(config.blobsDir, upload.blobRoot));
  const targetAbs = assertInsideDir(rootAbs, path.join(rootAbs, cleanRel));
  if (!(await exists(targetAbs))) return null;
  const stat = await fs.stat(targetAbs);
  const raw = await fs.readFile(targetAbs, "utf-8");
  const start = Math.max(0, offset);
  const end = Math.min(raw.length, start + Math.max(200, Math.min(40000, maxChars)));
  return {
    relPath: cleanRel,
    totalBytes: stat.size,
    offset: start,
    content: raw.slice(start, end),
    truncated: end < raw.length,
  };
}

export async function resolveBlobFilePath(blobKey: string): Promise<string | null> {
  const clean = decodeURIComponent(blobKey).replace(/^\/+/, "");
  if (!clean || clean.includes("..")) return null;
  const candidate = assertInsideDir(config.blobsDir, path.join(config.blobsDir, clean));
  if (await exists(candidate)) return candidate;
  return null;
}
