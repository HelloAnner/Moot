'use client';

import React, { useEffect, useMemo, useRef, useState } from 'react';
import ReactMarkdown from 'react-markdown';
import remarkGfm from 'remark-gfm';
import {
  Download,
  FileArchive,
  FileText,
  Layers,
  Loader2,
  Search,
  Sparkles,
  Upload,
  X,
  ZoomIn,
} from 'lucide-react';
import { toast } from 'sonner';
import type {
  ArchitectureDomain,
  DocumentSection,
  DocumentSummary,
  SpatialFlowNode,
  TaskMemo,
} from '@/lib/moot-studio-types';
import { studioApi } from '@/lib/moot-studio-api';
import { PlaneStatusIcon } from '../studio/PlaneStatusIcon';

export interface DocumentRelatedPeerLink {
  id: string;
  peerTitle: string;
  label: string;
  direction: 'in' | 'out';
  onClick?: () => void;
}

interface SpatialPrdSpaceProps {
  slug: string;
  nodeId?: string;
  node?: SpatialFlowNode | null;
  prd: string;
  documentSummary?: DocumentSummary | null;
  domains: ArchitectureDomain[];
  tasks: TaskMemo[];
  relatedLinks?: DocumentRelatedPeerLink[];
  focusAnchor?: string | null;
  working: boolean;
  recentlyUpdated: boolean;
  onEnterTask: (taskId: string) => void;
  onEnterDomain: (domainId: string) => void;
  onUploaded: () => void;
}

interface OutlineItem {
  id: string;
  title: string;
  level: number;
  linkedDomains: ArchitectureDomain[];
  linkedTasks: TaskMemo[];
}

function stripHeadingMarkdown(raw: string): string {
  return raw
    .replace(/`([^`]+)`/g, '$1')
    .replace(/\*\*([^*]+)\*\*/g, '$1')
    .replace(/<\/?(?:b|strong|code)>/gi, '')
    .trim();
}

/**
 * Normalizes common GitHub-flavored inline HTML wrappers (<details>, <summary>, <b>, <br>)
 * outside fenced code blocks into clean Markdown so long specs render without raw tags.
 */
function normalizeMarkdownInlineHtml(markdown: string): string {
  if (!markdown || !/<(?:details|summary|b|strong|br)\b/i.test(markdown)) return markdown;
  const lines = markdown.split('\n');
  let inFence = false;
  const out: string[] = [];
  for (const line of lines) {
    if (/^\s*```/.test(line)) {
      inFence = !inFence;
      out.push(line);
      continue;
    }
    if (inFence) {
      out.push(line);
      continue;
    }
    if (/^\s*<\/?details[^>]*>\s*$/i.test(line)) {
      continue;
    }
    const summaryMatch = line.match(/^\s*<summary[^>]*>([\s\S]*?)<\/summary>\s*$/i);
    if (summaryMatch) {
      const inner = summaryMatch[1]
        .replace(/<\/?(?:b|strong)>/gi, '')
        .replace(/<\/?code>/gi, '`')
        .trim();
      if (inner) out.push(`**${inner}**\n`);
      continue;
    }
    out.push(
      line
        .replace(/<\/?(?:b|strong)>/gi, '**')
        .replace(/<br\s*\/?>/gi, '  \n')
    );
  }
  return out.join('\n');
}

function parseAnchorFromHeading(raw: string): { cleanTitle: string; anchorId: string } {
  const m = raw.match(/\{#([a-zA-Z0-9_-]+)\}\s*$/);
  if (m) {
    return {
      cleanTitle: stripHeadingMarkdown(raw.replace(/\s*\{#[a-zA-Z0-9_-]+\}\s*$/, '')),
      anchorId: m[1],
    };
  }
  const cleanTitle = stripHeadingMarkdown(raw);
  const slug = cleanTitle
    .toLowerCase()
    .replace(/[^a-z0-9\u4e00-\u9fa5]+/g, '-')
    .replace(/^-|-$/g, '');
  return { cleanTitle, anchorId: slug || 'section' };
}

function extractText(children: React.ReactNode): string {
  return React.Children.toArray(children)
    .map((child) => {
      if (typeof child === 'string' || typeof child === 'number') return String(child);
      if (React.isValidElement<{ children?: React.ReactNode }>(child)) {
        return extractText(child.props.children);
      }
      return '';
    })
    .join('');
}

function resolvePrdImageSrc(slug: string, rawSrc?: string): string {
  if (!rawSrc) return '';
  const trimmed = rawSrc.trim();
  if (/^(https?:|data:|blob:|\/v1\/)/i.test(trimmed)) return trimmed;
  const cleaned = trimmed
    .replace(/^\.\//, '')
    .replace(/^\/+/, '')
    .replace(/^assets\//, '');
  const encodedPath = cleaned
    .split('/')
    .filter(Boolean)
    .map((seg) => encodeURIComponent(seg))
    .join('/');
  return `/v1/projects/${encodeURIComponent(slug)}/prd/assets/${encodedPath}`;
}

function formatCharCount(len: number): string {
  if (len >= 10000) return `${(len / 10000).toFixed(1)} 万字`;
  if (len >= 1000) return `${(len / 1000).toFixed(1)}k 字`;
  return `${len} 字`;
}

/**
 * Swan-Song Gallery Reading Space:
 * - Zero heavy box borders, zero gray toolbar chrome, zero boxed right search card.
 * - Pure luminous floating alabaster reading sheet suspended in serene open space,
 *   paired with whisper-thin typographic margin outline.
 */
export function SpatialPrdSpace({
  slug,
  nodeId = 'node-prd',
  node = null,
  prd,
  documentSummary,
  domains,
  tasks,
  relatedLinks = [],
  focusAnchor,
  working,
  recentlyUpdated,
  onEnterTask,
  onEnterDomain,
  onUploaded,
}: SpatialPrdSpaceProps) {
  const targetNodeId = nodeId || 'node-prd';
  const isDynamicDoc = targetNodeId !== 'node-prd';
  const [activeAnchor, setActiveAnchor] = useState<string | null>(focusAnchor || null);
  const [searchOpen, setSearchOpen] = useState(false);
  const [searchQuery, setSearchQuery] = useState('');
  const [pgSearchHits, setPgSearchHits] = useState<
    Array<{ section: DocumentSection; snippet: string }> | null
  >(null);
  const [chunkedSections, setChunkedSections] = useState<DocumentSection[]>([]);
  const [loadingMore, setLoadingMore] = useState(false);
  const [lightbox, setLightbox] = useState<{ src: string; alt: string } | null>(null);
  const [uploadProgress, setUploadProgress] = useState<{ name: string; percent: number } | null>(
    null
  );
  const fileInputRef = useRef<HTMLInputElement>(null);
  const searchInputRef = useRef<HTMLInputElement>(null);
  const scrollContainerRef = useRef<HTMLDivElement>(null);

  // Lazy-load chunked sections from PostgreSQL whenever documentSummary is present & super-long
  const isChunkedMode = Boolean(documentSummary && documentSummary.sectionCount > 0);

  useEffect(() => {
    if (!isChunkedMode) {
      setChunkedSections([]);
      return;
    }
    let cancelled = false;
    void studioApi
      .listDocumentSections(slug, targetNodeId, 0, 40)
      .then((res) => {
        if (!cancelled) setChunkedSections(res.sections || []);
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [slug, targetNodeId, isChunkedMode, documentSummary?.version]);

  const jumpToSectionSlug = async (sectionSlug: string) => {
    setActiveAnchor(sectionSlug);
    const existingEl = document.getElementById(`prd-${sectionSlug}`);
    if (existingEl) {
      existingEl.scrollIntoView({ behavior: 'smooth', block: 'start' });
      return;
    }
    if (isChunkedMode) {
      try {
        const res = await studioApi.getDocumentSection(slug, targetNodeId, sectionSlug);
        if (res.section) {
          setChunkedSections((prev) => {
            if (prev.some((s) => s.id === res.section.id)) return prev;
            return [...prev, res.section].sort((a, b) => a.ord - b.ord);
          });
          setTimeout(() => {
            document
              .getElementById(`prd-${res.section.slug}`)
              ?.scrollIntoView({ behavior: 'smooth', block: 'start' });
          }, 80);
        }
      } catch {
        // ignore if not found
      }
    }
  };

  // Debounced PostgreSQL full-text search across all sections
  useEffect(() => {
    const q = searchQuery.trim();
    if (!q || !isChunkedMode) {
      setPgSearchHits(null);
      return;
    }
    const timer = setTimeout(() => {
      void studioApi
        .searchDocumentSections(slug, targetNodeId, q)
        .then((res) => setPgSearchHits(res.hits || []))
        .catch(() => setPgSearchHits(null));
    }, 220);
    return () => clearTimeout(timer);
  }, [slug, targetNodeId, searchQuery, isChunkedMode]);

  const handleLoadMoreSections = async () => {
    if (!documentSummary || loadingMore) return;
    setLoadingMore(true);
    try {
      const res = await studioApi.listDocumentSections(
        slug,
        targetNodeId,
        chunkedSections.length,
        40
      );
      setChunkedSections((prev) => {
        const seen = new Set(prev.map((s) => s.id));
        return [...prev, ...(res.sections || []).filter((s) => !seen.has(s.id))];
      });
    } finally {
      setLoadingMore(false);
    }
  };

  const renderedMarkdown = useMemo(() => {
    if (chunkedSections.length > 0) {
      return chunkedSections.map((s) => s.contentMd).join('\n\n');
    }
    return prd;
  }, [chunkedSections, prd]);

  const outline = useMemo<OutlineItem[]>(() => {
    if (documentSummary && documentSummary.toc.length > 0) {
      return documentSummary.toc
        .filter((t) => t.level >= 1 && t.level <= 3)
        .map((t) => ({
          id: t.slug,
          title: stripHeadingMarkdown(t.heading),
          level: t.level,
          linkedDomains: domains.filter((d) => d.prd_refs.includes(t.slug)),
          linkedTasks: tasks.filter((tk) => tk.prd_refs.includes(t.slug)),
        }));
    }
    const items: OutlineItem[] = [];
    for (const line of prd.split('\n')) {
      const m = line.match(/^(#{2,3})\s+(.+)$/);
      if (!m) continue;
      const level = m[1].length;
      const { cleanTitle, anchorId } = parseAnchorFromHeading(m[2]);
      items.push({
        id: anchorId,
        title: cleanTitle,
        level,
        linkedDomains: domains.filter((d) => d.prd_refs.includes(anchorId)),
        linkedTasks: tasks.filter((t) => t.prd_refs.includes(anchorId)),
      });
    }
    return items;
  }, [documentSummary, prd, domains, tasks]);

  const activeItem = useMemo(() => {
    if (!outline.length) return null;
    if (activeAnchor) {
      const found = outline.find((o) => o.id === activeAnchor);
      if (found) return found;
    }
    return outline.find((o) => o.linkedDomains.length > 0 || o.linkedTasks.length > 0) || outline[0];
  }, [outline, activeAnchor]);

  const filteredOutline = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    if (!q) return outline;
    return outline.filter((item) => item.title.toLowerCase().includes(q));
  }, [outline, searchQuery]);

  useEffect(() => {
    if (!focusAnchor) return;
    void jumpToSectionSlug(focusAnchor);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [focusAnchor]);

  // Lightweight scroll-spy to keep right margin TOC synced during smooth reading
  useEffect(() => {
    const scroller = scrollContainerRef.current;
    if (!scroller || outline.length === 0) return;
    let rafId = 0;
    const onScroll = () => {
      if (rafId) return;
      rafId = window.requestAnimationFrame(() => {
        rafId = 0;
        const containerTop = scroller.getBoundingClientRect().top + 128;
        let current: string | null = null;
        for (const item of outline) {
          const el = document.getElementById(`prd-${item.id}`);
          if (!el) continue;
          if (el.getBoundingClientRect().top <= containerTop) {
            current = item.id;
          } else {
            break;
          }
        }
        if (current) setActiveAnchor(current);
      });
    };
    scroller.addEventListener('scroll', onScroll, { passive: true });
    return () => {
      scroller.removeEventListener('scroll', onScroll);
      if (rafId) window.cancelAnimationFrame(rafId);
    };
  }, [outline, chunkedSections.length]);

  useEffect(() => {
    if (!lightbox) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setLightbox(null);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [lightbox]);

  const handleUpload = async (file: File) => {
    setUploadProgress({ name: file.name, percent: 0 });
    try {
      const res = await studioApi.uploadPrdFile(
        slug,
        file,
        (percent) => {
          setUploadProgress({ name: file.name, percent });
        },
        {
          scopeNodeId: targetNodeId,
          ingestAsDocumentNodeId: targetNodeId,
        }
      );
      onUploaded();
      toast.success(res.upload.summaryText);
    } catch (err: any) {
      toast.error(err?.message || '上传失败');
    } finally {
      setUploadProgress(null);
    }
  };

  const rawBlobUrl =
    isDynamicDoc && node?.config?.blobKey
      ? `/v1/projects/${encodeURIComponent(slug)}/blobs/${String(node.config.blobKey)
          .split('/')
          .map(encodeURIComponent)
          .join('/')}`
      : null;

  return (
    <div
      ref={scrollContainerRef}
      className="spatial-universe moot-scroll relative h-full w-full overflow-y-auto px-6 pb-44 pt-20"
    >
      <div className="mx-auto flex max-w-[1040px] items-start justify-center gap-12">
        {/* Borderless Luminous Alabaster Reading Sheet (solid bg-white avoids compositor stalls on multi-thousand-line docs) */}
        <article
          data-working={working ? 'true' : 'false'}
          className={`relative w-full max-w-[720px] rounded-[28px] bg-white px-10 py-11 shadow-[0_32px_90px_-34px_rgba(15,23,42,0.12),0_2px_10px_-2px_rgba(15,23,42,0.03)] transition-shadow sm:px-14 sm:py-13 ${
            working
              ? 'spatial-node-working'
              : recentlyUpdated
              ? 'spatial-node-updated'
              : ''
          }`}
        >
          {/* Whisper-Quiet Floating Corner Meta & Actions (Zero Heavy Toolbar!) */}
          <div className="mb-6 flex flex-wrap items-center justify-between gap-2 text-[11px] text-[#94a3b8]">
            <div className="flex flex-wrap items-center gap-2">
              {isDynamicDoc && (
                <span className="inline-flex items-center gap-1 rounded-full bg-[#eff4ff] px-2.5 py-0.5 text-[10.5px] font-medium text-[#2557d6]">
                  <FileText className="h-3 w-3" />
                  {node?.subtitle || '文档节点'}
                </span>
              )}
              {isDynamicDoc && node?.config?.domainName && (
                <button
                  type="button"
                  onClick={() => {
                    if (node.config?.domainId) onEnterDomain(String(node.config.domainId));
                  }}
                  className="inline-flex items-center gap-1 rounded-full bg-[#f0fdf4] px-2.5 py-0.5 text-[10.5px] font-medium text-[#15803d] transition hover:bg-[#dcfce7]"
                >
                  <Layers className="h-3 w-3" />
                  {String(node.config.domainName)}
                </button>
              )}
              <span className="tracking-wide">
                {documentSummary ? documentSummary.sectionCount : outline.length} 节 ·{' '}
                {formatCharCount(documentSummary ? documentSummary.totalChars : renderedMarkdown.length)}
                {documentSummary && documentSummary.assetCount > 0
                  ? ` · ${documentSummary.assetCount} 附件`
                  : ''}
              </span>
            </div>

            <div className="flex items-center gap-1.5">
              {rawBlobUrl && (
                <a
                  href={rawBlobUrl}
                  target="_blank"
                  rel="noreferrer"
                  className="inline-flex items-center gap-1 rounded-full px-2.5 py-1 text-[11px] text-[#64748b] transition hover:bg-[#f1f5f9] hover:text-[#0f172a]"
                >
                  <Download className="h-3.5 w-3.5" />
                  <span>原件</span>
                </a>
              )}
              <input
                ref={fileInputRef}
                type="file"
                accept=".zip,.md,.markdown,.txt,.png,.jpg,.jpeg,.webp,.gif,.svg"
                onChange={(e) => {
                  const f = e.target.files?.[0];
                  if (f) void handleUpload(f);
                  e.target.value = '';
                }}
                className="hidden"
              />
              <button
                type="button"
                disabled={!!uploadProgress}
                onClick={() => fileInputRef.current?.click()}
                title={isDynamicDoc ? '替换当前文档内容' : '导入 PRD 或超大图文 .zip 压缩包'}
                className="inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 text-[11px] text-[#64748b] transition hover:bg-[#f1f5f9] hover:text-[#0f172a] disabled:opacity-45"
              >
                {uploadProgress ? (
                  <>
                    <Loader2 className="h-3.5 w-3.5 animate-spin text-[#3f76ff]" />
                    <span>{uploadProgress.percent}%</span>
                  </>
                ) : (
                  <>
                    <Upload className="h-3.5 w-3.5" />
                    <span>{isDynamicDoc ? '更新' : '导入'}</span>
                  </>
                )}
              </button>
            </div>
          </div>

          {isDynamicDoc && (node?.status === 'analyzing' || node?.config?.analysisSummary || relatedLinks.length > 0) && (
            <div className="mb-7 rounded-2xl border border-[#e6ecf5] bg-[#f8fafc]/80 px-4 py-3 text-[11.5px] text-[#475569]">
              {node?.status === 'analyzing' ? (
                <div className="flex items-center gap-1.5 font-medium text-[#2557d6]">
                  <Sparkles className="h-3.5 w-3.5 animate-pulse text-[#3f76ff]" />
                  Moot 正在理解文档并与全局 DAG 建立逻辑关联…
                </div>
              ) : (
                node?.config?.analysisSummary && (
                  <div className="flex items-start gap-1.5 leading-relaxed">
                    <Sparkles className="mt-0.5 h-3.5 w-3.5 shrink-0 text-[#3f76ff]" />
                    <span>{String(node.config.analysisSummary)}</span>
                  </div>
                )
              )}
              {relatedLinks.length > 0 && (
                <div className="mt-2 flex flex-wrap gap-1.5">
                  {relatedLinks.map((lnk) => (
                    <button
                      key={lnk.id}
                      type="button"
                      onClick={lnk.onClick}
                      className="inline-flex items-center gap-1 rounded-full border border-[#dce4f2] bg-white px-2.5 py-0.5 text-[10.5px] text-[#334155] transition hover:border-[#3f76ff] hover:text-[#2557d6]"
                    >
                      <span className="text-[#94a3b8]">{lnk.direction === 'in' ? '←' : '→'}</span>
                      <span className="font-medium">{lnk.peerTitle}</span>
                      <span className="text-[#94a3b8]">· {lnk.label}</span>
                    </button>
                  ))}
                </div>
              )}
            </div>
          )}

          {renderedMarkdown.trim() ? (
            <div className="moot-prose">
              {chunkedSections.length > 0 ? (
                chunkedSections.map((sec) => (
                  <section
                    key={sec.id}
                    id={`prd-${sec.slug}`}
                    data-doc-section={sec.slug}
                    className="scroll-mt-24"
                  >
                    <ReactMarkdown
                      remarkPlugins={[remarkGfm]}
                      components={{
                        h1: ({ children }) => {
                          const { cleanTitle } = parseAnchorFromHeading(extractText(children));
                          return <h1>{cleanTitle}</h1>;
                        },
                        h2: ({ children }) => {
                          const { cleanTitle } = parseAnchorFromHeading(extractText(children));
                          return <h2 onClick={() => setActiveAnchor(sec.slug)}>{cleanTitle}</h2>;
                        },
                        h3: ({ children }) => {
                          const { cleanTitle } = parseAnchorFromHeading(extractText(children));
                          return <h3 onClick={() => setActiveAnchor(sec.slug)}>{cleanTitle}</h3>;
                        },
                        img: ({ src, alt }) => {
                          const resolved = resolvePrdImageSrc(slug, typeof src === 'string' ? src : '');
                          if (!resolved) return null;
                          const caption = alt || '';
                          return (
                            <figure className="my-7">
                              <button
                                type="button"
                                onClick={() => setLightbox({ src: resolved, alt: caption })}
                                className="group relative block w-full overflow-hidden rounded-2xl bg-[#f8fafc] text-left shadow-[0_12px_36px_-18px_rgba(15,23,42,0.14)] transition hover:shadow-[0_18px_44px_-16px_rgba(15,23,42,0.2)]"
                              >
                                {/* eslint-disable-next-line @next/next/no-img-element */}
                                <img
                                  src={resolved}
                                  alt={caption || 'PRD 配图'}
                                  loading="lazy"
                                  className="mx-auto max-h-[540px] w-auto object-contain"
                                />
                                <span className="pointer-events-none absolute bottom-3 right-3 inline-flex items-center gap-1 rounded-full bg-[#0f172a]/70 px-2.5 py-1 text-[10.5px] font-medium text-white opacity-0 backdrop-blur-xs transition group-hover:opacity-100">
                                  <ZoomIn className="h-3 w-3" />
                                  查看大图
                                </span>
                              </button>
                              {caption && (
                                <figcaption className="mt-2.5 text-center text-[11.5px] text-[#94a3b8]">
                                  {caption}
                                </figcaption>
                              )}
                            </figure>
                          );
                        },
                        table: ({ children }) => (
                          <div className="my-6 overflow-x-auto rounded-xl border border-[#f1f5f9]">
                            <table>{children}</table>
                          </div>
                        ),
                      }}
                    >
                      {normalizeMarkdownInlineHtml(sec.contentMd)}
                    </ReactMarkdown>
                  </section>
                ))
              ) : (
                <ReactMarkdown
                  remarkPlugins={[remarkGfm]}
                  components={{
                    h1: ({ children }) => {
                      const { cleanTitle, anchorId } = parseAnchorFromHeading(extractText(children));
                      return (
                        <h1 id={`prd-${anchorId}`} className="scroll-mt-24">
                          {cleanTitle}
                        </h1>
                      );
                    },
                    h2: ({ children }) => {
                      const { cleanTitle, anchorId } = parseAnchorFromHeading(extractText(children));
                      return (
                        <h2
                          id={`prd-${anchorId}`}
                          onClick={() => setActiveAnchor(anchorId)}
                          className="scroll-mt-24"
                        >
                          {cleanTitle}
                        </h2>
                      );
                    },
                    h3: ({ children }) => {
                      const { cleanTitle, anchorId } = parseAnchorFromHeading(extractText(children));
                      return (
                        <h3
                          id={`prd-${anchorId}`}
                          onClick={() => setActiveAnchor(anchorId)}
                          className="scroll-mt-24"
                        >
                          {cleanTitle}
                        </h3>
                      );
                    },
                    img: ({ src, alt }) => {
                      const resolved = resolvePrdImageSrc(slug, typeof src === 'string' ? src : '');
                      if (!resolved) return null;
                      const caption = alt || '';
                      return (
                        <figure className="my-7">
                          <button
                            type="button"
                            onClick={() => setLightbox({ src: resolved, alt: caption })}
                            className="group relative block w-full overflow-hidden rounded-2xl bg-[#f8fafc] text-left shadow-[0_12px_36px_-18px_rgba(15,23,42,0.14)] transition hover:shadow-[0_18px_44px_-16px_rgba(15,23,42,0.2)]"
                          >
                            {/* eslint-disable-next-line @next/next/no-img-element */}
                            <img
                              src={resolved}
                              alt={caption || 'PRD 配图'}
                              loading="lazy"
                              className="mx-auto max-h-[540px] w-auto object-contain"
                            />
                            <span className="pointer-events-none absolute bottom-3 right-3 inline-flex items-center gap-1 rounded-full bg-[#0f172a]/70 px-2.5 py-1 text-[10.5px] font-medium text-white opacity-0 backdrop-blur-xs transition group-hover:opacity-100">
                              <ZoomIn className="h-3 w-3" />
                              查看大图
                            </span>
                          </button>
                          {caption && (
                            <figcaption className="mt-2.5 text-center text-[11.5px] text-[#94a3b8]">
                              {caption}
                            </figcaption>
                          )}
                        </figure>
                      );
                    },
                    table: ({ children }) => (
                      <div className="my-6 overflow-x-auto rounded-xl border border-[#f1f5f9]">
                        <table>{children}</table>
                      </div>
                    ),
                  }}
                >
                  {normalizeMarkdownInlineHtml(renderedMarkdown)}
                </ReactMarkdown>
              )}
              {documentSummary && chunkedSections.length < documentSummary.sectionCount && (
                <div className="mt-10 flex justify-center">
                  <button
                    type="button"
                    disabled={loadingMore}
                    onClick={() => void handleLoadMoreSections()}
                    className="inline-flex items-center gap-2 rounded-full border border-slate-200 bg-slate-50/80 px-5 py-2 text-xs font-medium text-slate-600 transition hover:bg-white hover:text-slate-900 disabled:opacity-50"
                  >
                    {loadingMore && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
                    按需加载后续章节（已载入 {chunkedSections.length} / {documentSummary.sectionCount}）
                  </button>
                </div>
              )}
            </div>
          ) : (
            <div className="my-16 flex flex-col items-center py-12 text-center">
              <FileArchive className="h-7 w-7 text-[#cbd5e1]" />
              <p className="mt-3 text-sm font-medium text-[#334155]">尚未导入 PRD</p>
              <p className="mt-1 text-xs text-[#94a3b8]">
                拖入 Markdown 或图文 `.zip` 压缩包即可呈现
              </p>
            </div>
          )}
        </article>

        {/* Whisper-Thin Floating Typographic Margin Index (Zero Heavy Box Card!) */}
        <aside className="sticky top-24 hidden w-[204px] shrink-0 flex-col lg:flex">
          <div className="mb-3 flex items-center justify-between pl-3">
            {searchOpen ? (
              <div className="relative w-full">
                <input
                  ref={searchInputRef}
                  type="text"
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  onBlur={() => {
                    if (!searchQuery.trim()) setSearchOpen(false);
                  }}
                  placeholder="筛选章节…"
                  className="w-full border-b border-[#cbd5e1] bg-transparent py-0.5 pr-5 text-xs text-[#0f172a] placeholder:text-[#94a3b8] focus:border-[#3f76ff] focus:outline-none"
                />
                <button
                  type="button"
                  onClick={() => {
                    setSearchQuery('');
                    setSearchOpen(false);
                  }}
                  className="absolute right-0 top-1/2 -translate-y-1/2 text-[#94a3b8] hover:text-[#475569]"
                >
                  <X className="h-3 w-3" />
                </button>
              </div>
            ) : (
              <>
                <span className="text-[10.5px] font-medium tracking-widest text-[#94a3b8]">
                  目录
                </span>
                <button
                  type="button"
                  onClick={() => {
                    setSearchOpen(true);
                    setTimeout(() => searchInputRef.current?.focus(), 30);
                  }}
                  aria-label="筛选章节"
                  className="rounded-full p-1 text-[#94a3b8] transition hover:bg-white/70 hover:text-[#334155]"
                >
                  <Search className="h-3 w-3" />
                </button>
              </>
            )}
          </div>

          <nav className="moot-scroll max-h-[48vh] space-y-1 overflow-y-auto border-l border-[#e2e8f0]/80">
            {pgSearchHits ? (
              pgSearchHits.length > 0 ? (
                pgSearchHits.map((hit) => (
                  <button
                    key={hit.section.id}
                    type="button"
                    onClick={() => {
                      setActiveAnchor(hit.section.slug);
                      if (!chunkedSections.some((s) => s.id === hit.section.id)) {
                        setChunkedSections((prev) =>
                          [...prev, hit.section].sort((a, b) => a.ord - b.ord)
                        );
                      }
                      setTimeout(() => {
                        document
                          .getElementById(`prd-${hit.section.slug}`)
                          ?.scrollIntoView({ behavior: 'smooth', block: 'start' });
                      }, 60);
                    }}
                    className="-ml-px block w-full border-l border-transparent py-1.5 pl-3 pr-2 text-left transition hover:border-[#3f76ff]"
                  >
                    <div className="truncate text-[12px] font-medium text-[#0f172a]">
                      {hit.section.heading}
                    </div>
                    <div className="mt-0.5 line-clamp-2 text-[10.5px] leading-snug text-[#94a3b8]">
                      {hit.snippet}
                    </div>
                  </button>
                ))
              ) : (
                <div className="py-2 pl-3 text-[11px] text-[#94a3b8]">未命中相关章节</div>
              )
            ) : (
              filteredOutline.map((item) => {
                const active = activeItem?.id === item.id;
                return (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => void jumpToSectionSlug(item.id)}
                    className={`-ml-px block w-full truncate border-l py-1 pr-2 text-left text-[12px] transition ${
                      item.level === 3 ? 'pl-5' : 'pl-3'
                    } ${
                      active
                        ? 'border-[#0f172a] font-medium text-[#0f172a]'
                        : 'border-transparent text-[#94a3b8] hover:text-[#334155]'
                    }`}
                  >
                    {item.title}
                  </button>
                );
              })
            )}
          </nav>

          {/* Ultra-Quiet Downstream Traceability Links */}
          {activeItem &&
            (activeItem.linkedDomains.length > 0 || activeItem.linkedTasks.length > 0) && (
              <div className="mt-7 space-y-2 pl-3">
                <div className="text-[10px] font-medium tracking-widest text-[#94a3b8]">关联</div>
                {activeItem.linkedDomains.map((d) => (
                  <button
                    key={d.id}
                    type="button"
                    onClick={() => onEnterDomain(d.id)}
                    className="flex w-full items-center gap-1.5 text-left text-[11.5px] text-[#475569] transition hover:text-[#3f76ff]"
                  >
                    <Layers className="h-3 w-3 shrink-0 text-[#3f76ff]" />
                    <span className="truncate">{d.name}</span>
                  </button>
                ))}
                {activeItem.linkedTasks.map((t) => (
                  <button
                    key={t.id}
                    type="button"
                    onClick={() => onEnterTask(t.id)}
                    className="flex w-full items-center gap-1.5 text-left text-[11.5px] text-[#64748b] transition hover:text-[#0f172a]"
                  >
                    <PlaneStatusIcon status={t.status} className="h-3 w-3 shrink-0" />
                    <span className="font-studio-mono whitespace-nowrap text-[10.5px]">{t.id}</span>
                    <span className="truncate">{t.handwritten_summary}</span>
                  </button>
                ))}
              </div>
            )}
        </aside>
      </div>

      {/* Serene Fullscreen Gallery Lightbox */}
      {lightbox && (
        <div
          className="fixed inset-0 z-50 flex flex-col items-center justify-center bg-[#0f172a]/82 p-6 backdrop-blur-md"
          onClick={() => setLightbox(null)}
        >
          <button
            type="button"
            onClick={() => setLightbox(null)}
            className="absolute right-6 top-6 rounded-full bg-white/15 p-2 text-white transition hover:bg-white/25"
          >
            <X className="h-5 w-5" />
          </button>
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img
            src={lightbox.src}
            alt={lightbox.alt || 'PRD 大图'}
            onClick={(e) => e.stopPropagation()}
            className="max-h-[84vh] max-w-[92vw] rounded-2xl bg-white object-contain shadow-2xl"
          />
          {lightbox.alt && <p className="mt-3 text-xs text-white/80">{lightbox.alt}</p>}
        </div>
      )}
    </div>
  );
}
