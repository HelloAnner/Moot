'use client';

import React, { useRef, useState } from 'react';
import {
  ArrowUp,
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

interface SpatialMootDockProps {
  slug: string;
  focusContext: SpatialFocusContext;
  activeJobCount: number;
  ambientNotice?: string | null;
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
 * Pure Ambient Spatial Command Bar:
 * - Zero chat bubbles, zero conversation drawer, zero assistant reply boxes.
 * - Fire-and-forget dispatch: clears immediately, lights up the targeted component
 *   with a flowing colored border ring, and continues mutating in the background
 *   even if you navigate away or edit another component right away.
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

    // Clear input immediately so user can move to the next component without waiting!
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
        return `直接修改 ${focusContext.scopeId} 的内容、状态或边界（后台静默更新）…`;
      case 'domain':
        return `直接调整「${focusContext.scopeLabel}」的子模块、连线或任务…`;
      case 'component':
        return `直接修改子模块「${focusContext.scopeLabel}」或拆分任务…`;
      case 'prd':
        return '修订 PRD、同步下游架构，或拖入数百 MB 的图文 .zip…';
      case 'document':
        return `针对文档「${focusContext.scopeLabel}」补充章节、调整 DAG 关联或派生任务…`;
      case 'architecture':
        return '增删业务领域、重绘契约连线，或拖入个人架构/设计文档…';
      case 'tasks':
        return '新增任务卡、调整某人状态或自动排解代码路径冲突…';
      case 'mailbox':
        return '修订共享接口契约或向成员投递协调通知…';
      case 'bitbucket':
        return `绑定或同步「${focusContext.scopeLabel}」的 Bitbucket 仓库、分支与 PR…`;
      case 'molecule':
        return `直接向 Moot 下达「${focusContext.scopeLabel}」的卡片、文档或数据更新指令…`;
      case 'molecule_item':
        return `直接修改「${focusContext.scopeLabel}」的详述、字段或状态…`;
      default:
        return '输入意图或直接把文档拖进画布，Moot 将静默理解并演进全局 DAG…';
    }
  })();

  return (
    <div
      data-spatial-interactive="true"
      className="pointer-events-none fixed bottom-5 left-1/2 z-40 flex w-[min(560px,calc(100vw-28px))] -translate-x-1/2 flex-col items-center gap-2"
    >
      {/* Upload Progress Pill */}
      {uploadProgress && (
        <div className="pointer-events-auto w-full rounded-xl border border-[#c7d8ff] bg-white/96 px-3.5 py-2 text-xs shadow-sm backdrop-blur-md">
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
        <div className="pointer-events-auto flex w-full items-center justify-between rounded-xl border border-[#bbf7d0] bg-[#f0fdf4]/96 px-3.5 py-1.5 text-[11.5px] text-[#166534] shadow-xs backdrop-blur-md">
          <span className="flex items-center gap-1.5 truncate">
            <FileArchive className="h-3.5 w-3.5 shrink-0" />
            <span className="truncate">{pendingUpload.summaryText}</span>
          </span>
          <button
            type="button"
            onClick={() => setPendingUpload(null)}
            className="ml-2 text-[#15803d] hover:text-[#0f172a]"
          >
            <X className="h-3.5 w-3.5" />
          </button>
        </div>
      )}

      {/* Whisper-quiet self-dismissing ambient notice (e.g. unsupported node type guard) */}
      {ambientNotice && (
        <div
          data-ambient-notice="true"
          className="pointer-events-auto flex w-full items-center justify-between gap-2 rounded-xl border border-[#fde68a] bg-[#fffbeb]/95 px-3.5 py-2 text-[11.5px] text-[#92400e] shadow-xs backdrop-blur-md"
        >
          <span className="leading-snug">{ambientNotice}</span>
          {onDismissNotice && (
            <button
              type="button"
              onClick={onDismissNotice}
              className="shrink-0 text-[#b45309] hover:text-[#0f172a]"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          )}
        </div>
      )}

      {/* Minimal Auto-Bound Context Pill (Zero Chat History Button!) */}
      <div className="pointer-events-auto flex items-center gap-2">
        <div
          data-dock-focus={focusContext.scopeId || focusContext.scopeType}
          className="inline-flex items-center gap-1.5 rounded-full border border-[#dce2ee] bg-white/88 px-3 py-1 text-[11px] text-[#475569] shadow-2xs backdrop-blur-md"
        >
          <span className="h-1.5 w-1.5 rounded-full bg-[#3f76ff]" />
          <span className="text-[#94a3b8]">聚焦</span>
          <span className="max-w-[260px] truncate font-medium text-[#0f172a]">
            {focusContext.scopeLabel}
          </span>
        </div>

        {activeJobCount > 0 && (
          <div
            data-active-jobs={activeJobCount}
            className="inline-flex items-center gap-1.5 rounded-full border border-[#c7d8ff] bg-[#eff4ff]/92 px-2.5 py-1 text-[11px] font-medium text-[#2557d6] shadow-2xs backdrop-blur-md"
          >
            <span className="h-1.5 w-1.5 animate-ping rounded-full bg-[#3f76ff]" />
            <span>{activeJobCount} 处后台更新中</span>
          </div>
        )}
      </div>

      {/* Persistent Minimal Short Command Dock */}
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
        className="pointer-events-auto flex w-full items-end gap-2 rounded-2xl border border-[#d6dce8] bg-white/95 p-2 pl-2.5 shadow-[0_14px_40px_-10px_rgba(15,23,42,0.16)] backdrop-blur-xl transition focus-within:border-[#3f76ff] focus-within:ring-4 focus-within:ring-[#3f76ff]/12"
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
          title="上传大文件或压缩包 (.zip 最大 600MB / Markdown / JSON / PDF / 图片) 交由 Moot 统筹解析"
          className="mb-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-xl text-[#64748b] transition hover:bg-[#f1f5f9] hover:text-[#0f172a] disabled:opacity-40"
        >
          <Paperclip className="h-4 w-4" />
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
          className="mb-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-xl bg-[#3f76ff] text-white transition hover:bg-[#2d63eb] disabled:opacity-35"
        >
          {dispatching ? (
            <Loader2 className="h-4 w-4 animate-spin" />
          ) : (
            <ArrowUp className="h-4 w-4" />
          )}
        </button>
      </div>
    </div>
  );
}
