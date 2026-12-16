import { getProjectIdBySlug } from "./project-store.js";
import { resolveDocumentAssetBlobKey, splitMarkdownIntoSections } from "./document-store.js";
import { ingestProjectUpload, resolveBlobFilePath } from "./upload-store.js";

export interface PrdUploadResult {
  kind: "zip" | "markdown" | "image" | "pdf" | "spec" | "file";
  fileName: string;
  sizeBytes: number;
  prdChars?: number;
  sections?: Array<{ id: string; title: string; level: number }>;
  imageCount: number;
  imagePaths: string[];
  summaryText: string;
}

export function parsePrdOutline(
  markdown: string
): Array<{ id: string; title: string; level: number; lineStart: number; lineEnd: number }> {
  const parsed = splitMarkdownIntoSections("outline", markdown);
  return parsed.sections.map((s, idx) => ({
    id: s.slug,
    title: s.heading,
    level: s.level,
    lineStart: idx,
    lineEnd: idx + 1,
  }));
}

export async function resolvePrdAssetPath(slug: string, relPath: string): Promise<string | null> {
  const projectId = await getProjectIdBySlug(slug);
  if (!projectId) return null;
  const blobKey = await resolveDocumentAssetBlobKey(projectId, relPath);
  return blobKey ? resolveBlobFilePath(blobKey) : resolveBlobFilePath(relPath);
}

export async function ingestUploadedPrdFile(
  slug: string,
  tempFilePath: string,
  originalName: string,
  sizeBytes: number
): Promise<PrdUploadResult> {
  const projectId = await getProjectIdBySlug(slug);
  if (!projectId) throw new Error(`Project not found: ${slug}`);
  return ingestProjectUpload({
    projectId,
    slug,
    uploadedBy: "system",
    tempFilePath,
    originalName,
    sizeBytes,
    scopeNodeId: "node-prd",
    ingestAsDocumentNodeId: "node-prd",
  });
}
