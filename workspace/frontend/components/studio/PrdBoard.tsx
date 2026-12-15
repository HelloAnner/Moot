'use client';

import React, { useEffect, useMemo, useRef, useState } from 'react';
import ReactMarkdown from 'react-markdown';
import remarkGfm from 'remark-gfm';
import {
  BookOpen,
  FileArchive,
  Layers,
  Loader2,
  Search,
  Sparkles,
  Upload,
  X,
  ZoomIn,
} from 'lucide-react';
import { toast } from 'sonner';
import type { ArchitectureDomain, TaskMemo } from '@/lib/moot-studio-types';
import { studioApi } from '@/lib/moot-studio-api';
import { PlaneStatusIcon } from './PlaneStatusIcon';

interface PrdBoardProps {
  slug: string;
  prd: string;
  domains: ArchitectureDomain[];
  tasks: TaskMemo[];
  focusAnchor?: string | null;
  onSelectTask: (task: TaskMemo) => void;
  onJumpToDomain: (domainId: string) => void;
  onOpenMootForPrd: () => void;
  onUploaded: () => void;
}

interface OutlineItem {
  id: string;
  title: string;
  level: number;
  linkedDomains: ArchitectureDomain[];
  linkedTasks: TaskMemo[];
}

interface SearchHit {
  sectionId: string;
  sectionTitle: string;
  excerpt: string;
}

function parseAnchorFromHeading(raw: string): { cleanTitle: string; anchorId: string } {
  const m = raw.match(/\{#([a-zA-Z0-9_-]+)\}\s*$/);
  if (m) {
    return {
      cleanTitle: raw.replace(/\s*\{#[a-zA-Z0-9_-]+\}\s*$/, '').trim(),
      anchorId: m[1],
    };
  }
  const slug = raw
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9\u4e00-\u9fa5]+/g, '-')
    .replace(/^-|-$/g, '');
  return { cleanTitle: raw.trim(), anchorId: slug || 'section' };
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

function formatBytes(bytes: number): string {
  if (bytes >= 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
  if (bytes >= 1024) return `${(bytes / 1024).toFixed(0)} KB`;
  return `${bytes} B`;
}

export function PrdBoard({
  slug,
  prd,
  domains,
  tasks,
  focusAnchor,
  onSelectTask,
  onJumpToDomain,
  onOpenMootForPrd,
  onUploaded,
}: PrdBoardProps) {
  const [activeAnchor, setActiveAnchor] = useState<string | null>(focusAnchor || null);
  const [searchQuery, setSearchQuery] = useState('');
  const [lightbox, setLightbox] = useState<{ src: string; alt: string } | null>(null);
  const [uploadProgress, setUploadProgress] = useState<{
    name: string;
    percent: number;
    loaded: number;
    total: number;
  } | null>(null);

  const fileInputRef = useRef<HTMLInputElement>(null);
  const scrollContainerRef = useRef<HTMLDivElement>(null);

  const outline = useMemo<OutlineItem[]>(() => {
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
  }, [prd, domains, tasks]);

  const activeOutlineItem = useMemo(() => {
    if (!outline.length) return null;
    if (activeAnchor) {
      const found = outline.find((o) => o.id === activeAnchor);
      if (found) return found;
    }
    return outline.find((o) => o.linkedDomains.length > 0 || o.linkedTasks.length > 0) || outline[0];
  }, [outline, activeAnchor]);

  const searchResults = useMemo<{ matchingOutline: OutlineItem[]; textHits: SearchHit[] }>(() => {
    const q = searchQuery.trim().toLowerCase();
    if (!q) return { matchingOutline: outline, textHits: [] };

    const matchingOutline = outline.filter((item) => item.title.toLowerCase().includes(q));
    const textHits: SearchHit[] = [];

    let currentSecId = outline[0]?.id || 'top';
    let currentSecTitle = outline[0]?.title || '文档开头';

    for (const rawLine of prd.split('\n')) {
      const hm = rawLine.match(/^(#{2,3})\s+(.+)$/);
      if (hm) {
        const parsed = parseAnchorFromHeading(hm[2]);
        currentSecId = parsed.anchorId;
        currentSecTitle = parsed.cleanTitle;
        continue;
      }
      const line = rawLine.trim();
      if (!line || line.startsWith('![')) continue;
      const idx = line.toLowerCase().indexOf(q);
      if (idx !== -1) {
        const start = Math.max(0, idx - 24);
        const end = Math.min(line.length, idx + q.length + 46);
        const excerpt =
          (start > 0 ? '…' : '') +
          line.slice(start, end).replace(/[#*`]/g, '') +
          (end < line.length ? '…' : '');
        textHits.push({
          sectionId: currentSecId,
          sectionTitle: currentSecTitle,
          excerpt,
        });
        if (textHits.length >= 16) break;
      }
    }

    return { matchingOutline, textHits };
  }, [searchQuery, outline, prd]);

  useEffect(() => {
    if (!focusAnchor) return;
    setActiveAnchor(focusAnchor);
    const el = document.getElementById(`prd-${focusAnchor}`);
    if (el) {
      el.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }
  }, [focusAnchor]);

  useEffect(() => {
    if (!lightbox) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setLightbox(null);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [lightbox]);

  const scrollToSection = (sectionId: string) => {
    setActiveAnchor(sectionId);
    const el = document.getElementById(`prd-${sectionId}`);
    if (el) {
      el.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }
  };

  const handleUploadFile = async (file: File) => {
    setUploadProgress({ name: file.name, percent: 0, loaded: 0, total: file.size });
    try {
      const res = await studioApi.uploadPrdFile(slug, file, (percent, loaded, total) => {
        setUploadProgress({ name: file.name, percent, loaded, total });
      });
      onUploaded();
      toast.success(res.upload.summaryText);
    } catch (err: any) {
      toast.error(err?.message || '上传 PRD 失败');
    } finally {
      setUploadProgress(null);
    }
  };

  const imageCount = useMemo(() => {
    const mdMatches = prd.match(/!\[[^\]]*\]\([^)]+\)/g) || [];
    const htmlMatches = prd.match(/<img\b[^>]*>/gi) || [];
    return mdMatches.length + htmlMatches.length;
  }, [prd]);

  return (
    <div className="flex h-full w-full overflow-hidden bg-white">
      {/* Main Clean Document Reading Canvas */}
      <div
        ref={scrollContainerRef}
        className="moot-scroll flex-1 overflow-y-auto px-6 pb-28 pt-6 sm:px-14"
      >
        <div className="mx-auto max-w-[760px]">
          {/* Quiet Top Document Bar */}
          <div className="mb-8 flex flex-wrap items-center justify-between gap-3 border-b border-[#eceef2] pb-3.5">
            <div className="flex flex-wrap items-center gap-2 text-xs text-[#71717a]">
              <BookOpen className="h-3.5 w-3.5 text-[#3f76ff]" />
              <code className="font-studio-mono rounded bg-[#f4f5f7] px-1.5 py-0.5 text-[11px] text-[#3f3f46]">
                prd/PRD.md
              </code>
              <span className="text-[#d4d4d8]">·</span>
              <span>{outline.length} 章节</span>
              <span className="text-[#d4d4d8]">·</span>
              <span>{formatCharCount(prd.length)}</span>
              {imageCount > 0 && (
                <>
                  <span className="text-[#d4d4d8]">·</span>
                  <span>{imageCount} 张图</span>
                </>
              )}
            </div>

            <div className="flex items-center gap-2">
              <input
                ref={fileInputRef}
                type="file"
                accept=".zip,.md,.markdown,.txt,.png,.jpg,.jpeg,.webp,.gif,.svg"
                onChange={(e) => {
                  const f = e.target.files?.[0];
                  if (f) void handleUploadFile(f);
                  e.target.value = '';
                }}
                className="hidden"
              />
              <button
                type="button"
                disabled={!!uploadProgress}
                onClick={() => fileInputRef.current?.click()}
                className="inline-flex items-center gap-1.5 rounded-md border border-[#e4e4e7] bg-white px-3 py-1.5 text-xs font-medium text-[#27272a] transition hover:bg-[#f4f4f5] disabled:opacity-45"
              >
                <Upload className="h-3.5 w-3.5 text-[#52525b]" />
                上传 PRD / 压缩包
              </button>
              <button
                type="button"
                onClick={onOpenMootForPrd}
                className="inline-flex items-center gap-1.5 rounded-md bg-[#eff4ff] px-3 py-1.5 text-xs font-medium text-[#2557d6] transition hover:bg-[#dbe7ff]"
              >
                <Sparkles className="h-3.5 w-3.5" />
                让 Moot 解析
              </button>
            </div>
          </div>

          {/* Live Upload Progress Banner */}
          {uploadProgress && (
            <div className="mb-6 rounded-xl border border-[#c7d8ff] bg-[#f4f7ff] px-4 py-3 text-xs">
              <div className="flex items-center justify-between text-[#1e40af]">
                <span className="flex items-center gap-2 truncate font-medium">
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  正在上传并解压「{uploadProgress.name}」…
                </span>
                <span className="font-studio-mono shrink-0">
                  {uploadProgress.percent}% ({formatBytes(uploadProgress.loaded)} /{' '}
                  {formatBytes(uploadProgress.total)})
                </span>
              </div>
              <div className="mt-2 h-1.5 w-full overflow-hidden rounded-full bg-[#dbe7ff]">
                <div
                  className="h-full rounded-full bg-[#3f76ff] transition-all duration-150"
                  style={{ width: `${uploadProgress.percent}%` }}
                />
              </div>
            </div>
          )}

          {/* Pure, High-Craft Long-Form Markdown Body */}
          {prd.trim() ? (
            <article className="moot-prose">
              <ReactMarkdown
                remarkPlugins={[remarkGfm]}
                components={{
                  h1: ({ children }) => {
                    const text = extractText(children);
                    const { cleanTitle, anchorId } = parseAnchorFromHeading(text);
                    return (
                      <h1 id={`prd-${anchorId}`} className="scroll-mt-8">
                        {cleanTitle}
                      </h1>
                    );
                  },
                  h2: ({ children }) => {
                    const text = extractText(children);
                    const { cleanTitle, anchorId } = parseAnchorFromHeading(text);
                    return (
                      <h2
                        id={`prd-${anchorId}`}
                        onClick={() => setActiveAnchor(anchorId)}
                        className="scroll-mt-8"
                      >
                        {cleanTitle}
                      </h2>
                    );
                  },
                  h3: ({ children }) => {
                    const text = extractText(children);
                    const { cleanTitle, anchorId } = parseAnchorFromHeading(text);
                    return (
                      <h3
                        id={`prd-${anchorId}`}
                        onClick={() => setActiveAnchor(anchorId)}
                        className="scroll-mt-8"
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
                      <figure className="my-5">
                        <button
                          type="button"
                          onClick={() => setLightbox({ src: resolved, alt: caption })}
                          className="group relative block w-full overflow-hidden rounded-xl border border-[#e4e4e7] bg-[#fafafa] text-left transition hover:border-[#3f76ff]/60"
                        >
                          {/* eslint-disable-next-line @next/next/no-img-element */}
                          <img
                            src={resolved}
                            alt={caption || 'PRD 配图'}
                            loading="lazy"
                            className="mx-auto max-h-[540px] w-auto object-contain"
                          />
                          <span className="pointer-events-none absolute bottom-2.5 right-2.5 inline-flex items-center gap-1 rounded-md bg-[#09090b]/70 px-2 py-1 text-[11px] font-medium text-white opacity-0 backdrop-blur-xs transition group-hover:opacity-100">
                            <ZoomIn className="h-3 w-3" />
                            查看大图
                          </span>
                        </button>
                        {caption && (
                          <figcaption className="mt-2 text-center text-xs text-[#71717a]">
                            {caption}
                          </figcaption>
                        )}
                      </figure>
                    );
                  },
                  table: ({ children }) => (
                    <div className="my-5 overflow-x-auto rounded-lg border border-[#e4e4e7]">
                      <table>{children}</table>
                    </div>
                  ),
                }}
              >
                {prd}
              </ReactMarkdown>
            </article>
          ) : (
            <div className="my-16 flex flex-col items-center rounded-xl border border-dashed border-[#d4d4d8] bg-[#fafafa] px-8 py-14 text-center">
              <FileArchive className="h-8 w-8 text-[#71717a]" />
              <h3 className="mt-3 text-sm font-semibold text-[#18181b]">尚未导入外部 PRD 文档</h3>
              <p className="mt-1.5 max-w-md text-xs leading-relaxed text-[#71717a]">
                支持直接上传 Markdown 文件或包含超长文档与大量配图的 `.zip` 压缩包（最大 600MB），自动解析图文并生成目录。
              </p>
              <button
                type="button"
                onClick={() => fileInputRef.current?.click()}
                className="mt-5 inline-flex items-center gap-1.5 rounded-md bg-[#3f76ff] px-4 py-2 text-xs font-medium text-white hover:bg-[#2d63eb]"
              >
                <Upload className="h-3.5 w-3.5" />
                选择 PRD 文件或 .zip 压缩包
              </button>
            </div>
          )}
        </div>
      </div>

      {/* Right Sticky TOC, Full-Text Search & Contextual Traceability Rail */}
      <aside className="hidden w-[276px] shrink-0 flex-col border-l border-[#eceef2] bg-[#fafafa] lg:flex">
        {/* Search Box */}
        <div className="shrink-0 border-b border-[#eceef2] p-3.5">
          <div className="relative">
            <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-[#a1a1aa]" />
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="搜索章节或正文…"
              className="w-full rounded-md border border-[#e4e4e7] bg-white py-1.5 pl-8 pr-7 text-xs text-[#18181b] placeholder:text-[#a1a1aa] focus:border-[#3f76ff] focus:outline-none"
            />
            {searchQuery && (
              <button
                type="button"
                onClick={() => setSearchQuery('')}
                className="absolute right-2 top-1/2 -translate-y-1/2 text-[#a1a1aa] hover:text-[#52525b]"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            )}
          </div>
        </div>

        {/* Scrollable Outline / Search Hits */}
        <div className="moot-scroll flex-1 overflow-y-auto px-3 py-4">
          {searchQuery.trim() ? (
            <div className="space-y-4">
              {searchResults.matchingOutline.length > 0 && (
                <div>
                  <div className="mb-1.5 px-2 text-[10.5px] font-semibold uppercase tracking-wide text-[#a1a1aa]">
                    匹配章节 ({searchResults.matchingOutline.length})
                  </div>
                  <div className="space-y-0.5">
                    {searchResults.matchingOutline.map((item) => (
                      <button
                        key={item.id}
                        type="button"
                        onClick={() => scrollToSection(item.id)}
                        className="block w-full truncate rounded-md px-2.5 py-1.5 text-left text-xs text-[#27272a] hover:bg-[#eff0f3]"
                      >
                        {item.title}
                      </button>
                    ))}
                  </div>
                </div>
              )}

              <div>
                <div className="mb-1.5 px-2 text-[10.5px] font-semibold uppercase tracking-wide text-[#a1a1aa]">
                  正文命中 ({searchResults.textHits.length})
                </div>
                {searchResults.textHits.length > 0 ? (
                  <div className="space-y-1.5">
                    {searchResults.textHits.map((hit, idx) => (
                      <button
                        key={`${hit.sectionId}-${idx}`}
                        type="button"
                        onClick={() => scrollToSection(hit.sectionId)}
                        className="block w-full rounded-md border border-[#e4e4e7] bg-white px-2.5 py-2 text-left transition hover:border-[#3f76ff]"
                      >
                        <div className="truncate text-[11px] font-medium text-[#2557d6]">
                          {hit.sectionTitle}
                        </div>
                        <div className="mt-0.5 line-clamp-2 text-[11px] leading-relaxed text-[#52525b]">
                          {hit.excerpt}
                        </div>
                      </button>
                    ))}
                  </div>
                ) : (
                  <p className="px-2 text-xs text-[#a1a1aa]">未找到匹配的正文内容</p>
                )}
              </div>
            </div>
          ) : (
            <>
              <div className="mb-2 flex items-center justify-between px-2 text-[11px] font-semibold text-[#71717a]">
                <span>目录</span>
                <span className="font-studio-mono text-[10.5px] font-normal text-[#a1a1aa]">
                  {outline.length}
                </span>
              </div>

              <nav className="space-y-0.5 border-l border-[#e4e4e7]">
                {outline.map((item) => {
                  const active = activeOutlineItem?.id === item.id;
                  const linkCount = item.linkedDomains.length + item.linkedTasks.length;
                  return (
                    <button
                      key={item.id}
                      type="button"
                      onClick={() => scrollToSection(item.id)}
                      className={`-ml-px flex w-full items-center justify-between gap-2 border-l-2 py-1.5 pr-2 text-left text-xs transition ${
                        item.level === 3 ? 'pl-5' : 'pl-3'
                      } ${
                        active
                          ? 'border-[#3f76ff] bg-[#eff4ff]/70 font-medium text-[#2557d6]'
                          : 'border-transparent text-[#52525b] hover:border-[#d4d4d8] hover:text-[#18181b]'
                      }`}
                    >
                      <span className="truncate">{item.title}</span>
                      {linkCount > 0 && (
                        <span className="font-studio-mono shrink-0 text-[10px] text-[#a1a1aa]">
                          {linkCount}
                        </span>
                      )}
                    </button>
                  );
                })}
                {outline.length === 0 && (
                  <p className="py-3 pl-3 text-xs text-[#a1a1aa]">导入 PRD 后自动提取目录</p>
                )}
              </nav>
            </>
          )}
        </div>

        {/* Quiet Contextual Section Traceability Footer (zero clutter inside prose) */}
        {activeOutlineItem &&
          (activeOutlineItem.linkedDomains.length > 0 ||
            activeOutlineItem.linkedTasks.length > 0) && (
            <div className="shrink-0 border-t border-[#eceef2] bg-white px-4 py-3.5">
              <div className="truncate text-[11px] font-semibold text-[#52525b]">
                本节关联 · {activeOutlineItem.title}
              </div>

              {activeOutlineItem.linkedDomains.length > 0 && (
                <div className="mt-2 flex flex-wrap gap-1.5">
                  {activeOutlineItem.linkedDomains.map((d) => (
                    <button
                      key={d.id}
                      type="button"
                      onClick={() => onJumpToDomain(d.id)}
                      className="inline-flex items-center gap-1 rounded border border-[#c7d8ff] bg-[#eff4ff] px-2 py-0.5 text-[11px] font-medium text-[#2557d6] hover:bg-[#dbe7ff]"
                    >
                      <Layers className="h-3 w-3 shrink-0" />
                      {d.name}
                    </button>
                  ))}
                </div>
              )}

              {activeOutlineItem.linkedTasks.length > 0 && (
                <div className="mt-2 space-y-1">
                  {activeOutlineItem.linkedTasks.map((t) => (
                    <button
                      key={t.id}
                      type="button"
                      onClick={() => onSelectTask(t)}
                      className="flex w-full items-center gap-1.5 rounded-md px-1.5 py-1 text-left text-[11.5px] text-[#3f3f46] hover:bg-[#f4f4f5]"
                    >
                      <PlaneStatusIcon status={t.status} className="h-3 w-3 shrink-0" />
                      <span className="font-studio-mono shrink-0 whitespace-nowrap text-[10.5px] text-[#71717a]">
                        {t.id}
                      </span>
                      <span className="truncate">{t.handwritten_summary}</span>
                    </button>
                  ))}
                </div>
              )}
            </div>
          )}
      </aside>

      {/* Fullscreen Image Lightbox */}
      {lightbox && (
        <div
          className="fixed inset-0 z-50 flex flex-col items-center justify-center bg-[#09090b]/85 p-6 backdrop-blur-xs"
          onClick={() => setLightbox(null)}
        >
          <button
            type="button"
            onClick={() => setLightbox(null)}
            aria-label="关闭大图"
            className="absolute right-5 top-5 rounded-full bg-white/15 p-2 text-white transition hover:bg-white/25"
          >
            <X className="h-5 w-5" />
          </button>
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img
            src={lightbox.src}
            alt={lightbox.alt || 'PRD 大图预览'}
            onClick={(e) => e.stopPropagation()}
            className="max-h-[84vh] max-w-[92vw] rounded-lg bg-white object-contain shadow-2xl"
          />
          {lightbox.alt && (
            <p className="mt-3 max-w-2xl text-center text-xs text-white/85">{lightbox.alt}</p>
          )}
        </div>
      )}
    </div>
  );
}
