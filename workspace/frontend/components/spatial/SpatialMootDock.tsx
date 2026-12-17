'use client';

import React, { useRef, useState } from 'react';
import {
  ArrowUp,
  ArrowUpRight,
  FileArchive,
  Loader2,
  Paperclip,
  X,
} from 'lucide-react';
import { toast } from 'sonner';
import type {
  PrdUploadResult,
  SpatialFocusContext,
} from '@/lib/moot-studio-types';
import { studioApi } from '@/lib/moot-studio-api';

export interface SpatialAmbientNotice {
  message: string;
  actionLabel?: string;
  onAction?: () => void;
}

interface SpatialMootDockProps {
  slug: string;
  focusContext: SpatialFocusContext;
  activeJobCount: number;
  ambientNotice?: SpatialAmbientNotice | string | null;
  onDismissNotice?: () => void;
  onUploaded: () => void;
  onSend: (payload: { text: string }) => Promise<void>;
}

function formatBytes(bytes: number): string {
  if (bytes >= 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
  if (bytes >= 1024) return `${(bytes / 1024).toFixed(0)} KB`;
  return `${bytes} B`;
}

/**
 * Pure Swan Song Ambient Spatial Command Bar:
 * - Zero chat bubbles, zero redundant context strip above the input bar.
 * - Fire-and-forget dispatch: clears immediately, lights up the targeted component
 *   with a flowing colored border ring, and continues mutating in the background.
 */
export function SpatialMootDock({
  slug,
  focusContext,
  activeJobCount,
  ambientNotice,
  onDismissNotice,
  onUploaded,
  onSend,
}: SpatialMootDockProps) {
  const [input, setInput] = useState('');
  const [dispatching, setDispatching] = useState(false);
  const [uploadProgress, setUploadProgress] = useState<{
    name: string;
    percent: number;
    loaded: number;
    total: number;
  } | null>(null);
  const [pendingUpload, setPendingUpload] = useState<PrdUploadResult | null>(null);

  const fileInputRef = useRef<HTMLInputElement>(null);
  const inputRef = useRef<HTMLTextAreaElement>(null);

  const normalizedNotice: SpatialAmbientNotice | null =
    typeof ambientNotice === 'string'
      ? { message: ambientNotice }
      : ambientNotice || null;

  const handleUploadFile = async (file: File) => {
    setUploadProgress({ name: file.name, percent: 0, loaded: 0, total: file.size });
    try {
      const res = await studioApi.uploadPrdFile(
        slug,
        file,
        (percent, loaded, total) => {
          setUploadProgress({ name: file.name, percent, loaded, total });
        },
        {
          scopeNodeId: focusContext.scopeId,
          ingestAsDocumentNodeId: focusContext.scopeType === 'prd' ? 'node-prd' : undefined,
        }
      );
      setPendingUpload(res.upload);
      onUploaded();
      toast.success(res.upload.summaryText);
      if (!input.trim()) {
        setInput(
          res.upload.kind === 'zip'
            ? `基于刚上传解压的压缩包「${res.upload.fileName}」，理解内容并选择合适的组件更新架构、任务与对应数据。`
            : res.upload.kind === 'markdown'
            ? `基于刚上传的文档「${res.upload.fileName}」，同步更新下游架构、任务与相关组件数据。`
            : `参考刚上传的文件「${res.upload.fileName}」分析并更新当前空间。`
        );
      }
      setTimeout(() => inputRef.current?.focus(), 40);
    } catch (err: any) {
      toast.error(err?.message || '上传失败');
    } finally {
      setUploadProgress(null);
    }
  };

  const handleSubmit = async () => {
    const trimmed = input.trim();
    if (!trimmed && !pendingUpload) return;
    const uploadIdHint = pendingUpload?.upload?.id ? `upload_id=${pendingUpload.upload.id}；` : '';
    const uploadContext = pendingUpload
      ? `\n\n[附带刚上传入库的资源摘要：${uploadIdHint}${pendingUpload.summaryText}${
          pendingUpload.sections?.length
            ? `；已切分章节：${pendingUpload.sections
                .slice(0, 12)
                .map((s) => `${s.id}(${s.title})`)
                .join('、')}`
            : ''
        } — 可调用 list_project_uploads / read_upload_file 按需读取任意文件]`
      : '';
    const textToSend =
      (trimmed || '解析刚上传的文件包并按组件数据契约同步更新 PostgreSQL 数据。') + uploadContext;

    setInput('');
    setPendingUpload(null);
    setDispatching(true);
    try {
      await onSend({ text: textToSend });
    } catch (err: any) {
      setInput(trimmed);
      toast.error(err?.message || '派发后台修改失败');
    } finally {
      setDispatching(false);
    }
  };

  const placeholder = (() => {
    switch (focusContext.scopeType) {
      case 'task':
        return `修改 ${focusContext.scopeId} 的内容、状态或边界…`;
      case 'domain':
        return `调整「${focusContext.scopeLabel}」的子模块、连线或拖入文档…`;
      case 'component':
        return `修改子模块「${focusContext.scopeLabel}」或拆分任务…`;
      case 'prd':
        return '修订 PRD、同步下游架构，或拖入图文 .zip…';
      case 'document':
        return `针对「${focusContext.scopeLabel}」补充章节、调整关联或派生任务…`;
      case 'architecture':
        return '调整业务领域、契约连线，或拖入技术方案文档…';
      case 'tasks':
        return '新增任务卡、调整状态或协调路径冲突…';
      case 'mailbox':
        return '修订共享接口契约或向成员投递通知…';
      case 'bitbucket':
        return focusContext.canvasKind === 'bitbucket_eval'
          ? `向 Moot 提问「${focusContext.scopeLabel}」的失败根因或修复方案…`
          : `绑定或同步「${focusContext.scopeLabel}」仓库的分支与 PR…`;
      case 'molecule':
        return `向 Moot 下达「${focusContext.scopeLabel}」的更新指令…`;
      case 'molecule_item':
        return `修改「${focusContext.scopeLabel}」的详述或状态…`;
      case 'graph':
        return '在关系网中询问影响面、依赖冲突，或让 Moot 调整关联…';
      default:
        return '向 Moot 下达指令（拆任务、查冲突、改架构），或拖入文档…';
    }
  })();

  return (
    <div
      data-spatial-interactive="true"
      data-dock-focus={focusContext.scopeId || focusContext.scopeType}
      className="pointer-events-none fixed bottom-6 left-1/2 z-40 flex w-[min(540px,calc(100vw-32px))] -translate-x-1/2 flex-col items-center gap-2"
    >
      {/* Upload Progress Pill */}
      {uploadProgress && (
        <div className="pointer-events-auto w-full rounded-xl border border-[#dbe7ff] bg-white/96 px-3.5 py-2 text-xs shadow-sm backdrop-blur-md">
          <div className="flex items-center justify-between text-[#1e40af]">
            <span className="flex items-center gap-1.5 truncate font-medium">
              <Loader2 className="h-3.5 w-3.5 animate-spin" />
              上传并解析 {uploadProgress.name}…
            </span>
            <span className="font-studio-mono shrink-0 text-[11px]">
              {uploadProgress.percent}% ({formatBytes(uploadProgress.loaded)} /{' '}
              {formatBytes(uploadProgress.total)})
            </span>
          </div>
          <div className="mt-1.5 h-1 w-full overflow-hidden rounded-full bg-[#dbe7ff]">
            <div
              className="h-full rounded-full bg-[#3f76ff] transition-all duration-150"
              style={{ width: `${uploadProgress.percent}%` }}
            />
          </div>
        </div>
      )}

      {/* Pending Uploaded Bundle Attachment Pill */}
      {pendingUpload && !uploadProgress && (
        <div className="pointer-events-auto flex w-full items-center justify-between rounded-xl border border-[#e2e8f0] bg-white/96 px-3.5 py-1.5 text-[11.5px] text-[#334155] shadow-xs backdrop-blur-md">
          <span className="flex items-center gap-1.5 truncate">
            <FileArchive className="h-3.5 w-3.5 shrink-0 text-[#475569]" />
            <span className="truncate">{pendingUpload.summaryText}</span>
          </span>
          <button
            type="button"
            onClick={() => setPendingUpload(null)}
            className="ml-2 text-[#94a3b8] hover:text-[#0f172a]"
          >
            <X className="h-3.5 w-3.5" />
          </button>
        </div>
      )}

      {/* Whisper-quiet self-dismissing ambient notice (clickable when routing a dropped doc) */}
      {normalizedNotice && (
        <div
          data-ambient-notice="true"
          className="pointer-events-auto flex max-w-full items-center gap-2.5 rounded-full border border-[#e2e8f0] bg-white/95 py-1.5 pl-3.5 pr-2.5 text-[11.5px] text-[#334155] shadow-[0_8px_24px_-10px_rgba(15,23,42,0.14)] backdrop-blur-xl"
        >
          <span className="h-1.5 w-1.5 shrink-0 rounded-full bg-[#10b981]" />
          <span
            onClick={() => {
              if (normalizedNotice.onAction) {
                normalizedNotice.onAction();
                onDismissNotice?.();
              }
            }}
            className={`truncate leading-snug ${
              normalizedNotice.onAction ? 'cursor-pointer hover:text-[#0f172a]' : ''
            }`}
          >
            {normalizedNotice.message}
          </span>
          {normalizedNotice.onAction && (
            <button
              type="button"
              onClick={() => {
                normalizedNotice.onAction?.();
                onDismissNotice?.();
              }}
              className="inline-flex shrink-0 items-center gap-0.5 rounded-full bg-[#f8fafc] px-2 py-0.5 text-[11px] font-medium text-[#3f76ff] ring-1 ring-[#e2e8f0] transition hover:bg-[#eff4ff]"
            >
              {normalizedNotice.actionLabel || '查看'}
              <ArrowUpRight className="h-3 w-3" />
            </button>
          )}
          {onDismissNotice && (
            <button
              type="button"
              onClick={onDismissNotice}
              aria-label="关闭提示"
              className="shrink-0 text-[#94a3b8] hover:text-[#0f172a]"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          )}
        </div>
      )}

      {/* Whisper-quiet active background job indicator (ONLY rendered while jobs are running) */}
      {activeJobCount > 0 && (
        <div
          data-active-jobs={activeJobCount}
          className="pointer-events-auto inline-flex items-center gap-1.5 rounded-full border border-[#dbe7ff] bg-white/92 px-3 py-1 text-[11px] font-medium text-[#3f76ff] shadow-2xs backdrop-blur-md"
        >
          <span className="h-1.5 w-1.5 animate-ping rounded-full bg-[#3f76ff]" />
          <span>{activeJobCount} 处静默演进中</span>
        </div>
      )}

      {/* Persistent Minimal Swan Song Command Dock */}
      <div
        onDragOver={(e) => {
          if (e.dataTransfer.types.includes('Files')) {
            e.preventDefault();
            e.stopPropagation();
          }
        }}
        onDrop={(e) => {
          const f = e.dataTransfer.files?.[0];
          if (!f) return;
          e.preventDefault();
          e.stopPropagation();
          void handleUploadFile(f);
        }}
        className="pointer-events-auto flex w-full items-end gap-2 rounded-2xl border border-[#e2e8f0]/95 bg-white/96 p-2 pl-2.5 shadow-[0_14px_38px_-14px_rgba(15,23,42,0.12),0_2px_6px_-1px_rgba(15,23,42,0.04)] backdrop-blur-xl transition focus-within:border-[#94a3b8] focus-within:shadow-[0_18px_44px_-14px_rgba(15,23,42,0.16)]"
      >
        <input
          ref={fileInputRef}
          type="file"
          accept=".zip,.md,.markdown,.txt,.json,.yaml,.yml,.csv,.pdf,.png,.jpg,.jpeg,.webp,.gif,.svg"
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
          title="上传文档或压缩包（最大 600MB）"
          className="mb-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-xl text-[#94a3b8] transition hover:bg-[#f8fafc] hover:text-[#334155] disabled:opacity-40"
        >
          <Paperclip className="h-4 w-4" strokeWidth={1.7} />
        </button>

        <textarea
          ref={inputRef}
          value={input}
          onChange={(e) => setInput(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && !e.shiftKey) {
              e.preventDefault();
              void handleSubmit();
            }
          }}
          rows={1}
          placeholder={placeholder}
          className="max-h-24 min-h-[34px] flex-1 resize-none bg-transparent py-1.5 text-[13.5px] leading-snug text-[#0f172a] placeholder:text-[#94a3b8] focus:outline-none"
        />

        <button
          type="button"
          disabled={dispatching || !!uploadProgress || (!input.trim() && !pendingUpload)}
          onClick={() => void handleSubmit()}
          aria-label="发送给 Moot"
          className="mb-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-xl bg-[#0f172a] text-white transition hover:bg-[#3f76ff] disabled:bg-[#cbd5e1] disabled:opacity-50"
        >
          {dispatching ? (
            <Loader2 className="h-4 w-4 animate-spin" />
          ) : (
            <ArrowUp className="h-4 w-4" strokeWidth={1.9} />
          )}
        </button>
      </div>
    </div>
  );
}
