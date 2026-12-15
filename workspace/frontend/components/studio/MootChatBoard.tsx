'use client';

import React, { useEffect, useRef, useState } from 'react';
import ReactMarkdown from 'react-markdown';
import remarkGfm from 'remark-gfm';
import {
  Check,
  FileArchive,
  Loader2,
  Paperclip,
  Send,
  Sparkles,
  Wrench,
  X,
  Zap,
} from 'lucide-react';
import { toast } from 'sonner';
import type {
  ChatToolTrace,
  ChatTurnRecord,
  PrdUploadResult,
  ProjectSnapshot,
} from '@/lib/moot-studio-types';
import { studioApi } from '@/lib/moot-studio-api';

interface MootChatBoardProps {
  slug: string;
  snapshot: ProjectSnapshot;
  focusedEntityId?: string | null;
  draftPrompt?: string;
  messages: ChatTurnRecord[];
  streamingText: string;
  liveTools: Array<{
    toolCallId: string;
    label: string;
    done: boolean;
    summary?: string;
    isError?: boolean;
  }>;
  busy: boolean;
  onConsumeDraft: () => void;
  onUploaded: () => void;
  onSend: (payload: {
    text: string;
    mode?: 'auto' | 'steer' | 'followUp';
  }) => Promise<void>;
}

function formatBytes(bytes: number): string {
  if (bytes >= 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
  if (bytes >= 1024) return `${(bytes / 1024).toFixed(0)} KB`;
  return `${bytes} B`;
}

export function MootChatBoard({
  slug,
  snapshot,
  draftPrompt,
  messages,
  streamingText,
  liveTools,
  busy,
  onConsumeDraft,
  onUploaded,
  onSend,
}: MootChatBoardProps) {
  const [input, setInput] = useState('');
  const [sending, setSending] = useState(false);
  const [draggingFile, setDraggingFile] = useState(false);
  const [uploadProgress, setUploadProgress] = useState<{
    name: string;
    percent: number;
    loaded: number;
    total: number;
  } | null>(null);
  const [pendingUpload, setPendingUpload] = useState<PrdUploadResult | null>(null);

  const scrollRef = useRef<HTMLDivElement>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const textareaRef = useRef<HTMLTextAreaElement>(null);

  useEffect(() => {
    if (draftPrompt) {
      setInput(draftPrompt);
      onConsumeDraft();
      setTimeout(() => textareaRef.current?.focus(), 60);
    }
  }, [draftPrompt, onConsumeDraft]);

  useEffect(() => {
    scrollRef.current?.scrollTo({
      top: scrollRef.current.scrollHeight,
      behavior: 'smooth',
    });
  }, [messages.length, streamingText, liveTools.length]);

  const handleUploadFile = async (file: File) => {
    setUploadProgress({ name: file.name, percent: 0, loaded: 0, total: file.size });
    try {
      const res = await studioApi.uploadPrdFile(slug, file, (percent, loaded, total) => {
        setUploadProgress({ name: file.name, percent, loaded, total });
      });
      setPendingUpload(res.upload);
      onUploaded();
      toast.success(res.upload.summaryText);
      if (!input.trim()) {
        setInput(
          res.upload.kind === 'zip'
            ? `我刚上传了 PRD 图文压缩包「${res.upload.fileName}」，请你先阅读 PRD 目录和核心章节，再帮我梳理或更新系统架构图、领域内部细节与开发任务。`
            : res.upload.kind === 'markdown'
            ? `我刚上传了外部 PRD「${res.upload.fileName}」，请研读后更新系统架构图与无冲突任务卡片。`
            : `我刚上传了参考图「${res.upload.fileName}」，请结合项目需求参考。`
        );
      }
      setTimeout(() => textareaRef.current?.focus(), 50);
    } catch (err: any) {
      toast.error(err?.message || '上传失败');
    } finally {
      setUploadProgress(null);
    }
  };

  const handleSubmit = async (mode: 'auto' | 'steer' | 'followUp' = 'auto') => {
    const trimmed = input.trim();
    if (!trimmed && !pendingUpload) return;
    setSending(true);
    try {
      const uploadContext = pendingUpload
        ? `\n\n[系统附带刚上传落盘的资源摘要：${pendingUpload.summaryText}${
            pendingUpload.sections?.length
              ? `；主要章节：${pendingUpload.sections
                  .slice(0, 15)
                  .map((s) => `${s.id}(${s.title})`)
                  .join('、')}`
              : ''
          }]`
        : '';
      const textToSend = (trimmed || '请解析我刚上传的 PRD 文档包并同步全局架构与任务。') + uploadContext;
      setInput('');
      setPendingUpload(null);
      await onSend({ text: textToSend, mode });
    } finally {
      setSending(false);
    }
  };

  return (
    <div
      className="relative flex h-full w-full flex-col overflow-hidden bg-white"
      onDragOver={(e) => {
        e.preventDefault();
        setDraggingFile(true);
      }}
      onDragLeave={(e) => {
        if (e.currentTarget === e.target) setDraggingFile(false);
      }}
      onDrop={(e) => {
        e.preventDefault();
        setDraggingFile(false);
        const file = e.dataTransfer.files?.[0];
        if (file) void handleUploadFile(file);
      }}
    >
      {/* Full-canvas drop overlay */}
      {draggingFile && (
        <div className="pointer-events-none absolute inset-4 z-40 flex flex-col items-center justify-center rounded-2xl border-2 border-dashed border-[#3f76ff] bg-[#eff4ff]/90 backdrop-blur-xs">
          <FileArchive className="h-9 w-9 text-[#3f76ff]" />
          <p className="mt-2 text-sm font-semibold text-[#1e40af]">
            松开即可上传 PRD 文档、图片或数百 MB 的 `.zip` 图文压缩包
          </p>
        </div>
      )}

      {/* Clean Centered Conversation Stream */}
      <div ref={scrollRef} className="moot-scroll flex-1 overflow-y-auto px-6 py-8">
        <div className="mx-auto max-w-[740px] space-y-6">
          {messages.length === 0 && !busy && (
            <div className="py-12">
              <div className="inline-flex h-10 w-10 items-center justify-center rounded-xl bg-[#eff4ff] text-[#3f76ff]">
                <Sparkles className="h-5 w-5" />
              </div>
              <h2 className="mt-4 text-xl font-semibold tracking-tight text-[#09090b]">
                {snapshot.meta.name} · 与 Moot 对话
              </h2>
              <p className="mt-1.5 max-w-xl text-sm leading-relaxed text-[#71717a]">
                直接发送需求、拖入超长 PRD 图文 `.zip` 压缩包，或让我调整领域架构、下钻细化子模块与拆分无冲突开发任务。
              </p>

              <div className="mt-6 flex flex-wrap gap-2">
                {[
                  '看看当前进度，哪张任务最该先动手？',
                  '把订单状态核心域再细化一层内部架构图',
                  '帮我检查当前有没有多人改同一文件的风险',
                ].map((sample) => (
                  <button
                    key={sample}
                    type="button"
                    onClick={() => setInput(sample)}
                    className="rounded-full border border-[#e4e4e7] bg-[#fafafa] px-3.5 py-1.5 text-xs text-[#3f3f46] transition hover:border-[#3f76ff] hover:bg-white hover:text-[#18181b]"
                  >
                    {sample}
                  </button>
                ))}
              </div>
            </div>
          )}

          {messages.map((turn) => (
            <div
              key={turn.id}
              className={`flex flex-col ${turn.role === 'user' ? 'items-end' : 'items-start'}`}
            >
              <div
                className={`max-w-[86%] ${
                  turn.role === 'user'
                    ? 'rounded-2xl rounded-br-sm bg-[#3f76ff] px-4 py-2.5 text-[14px] leading-relaxed text-white'
                    : 'w-full text-[14px] text-[#18181b]'
                }`}
              >
                {turn.role === 'assistant' && turn.toolTraces && turn.toolTraces.length > 0 && (
                  <div className="mb-3 space-y-1 rounded-lg border border-[#e4e4e7] bg-[#fafafa] px-3.5 py-2.5">
                    {turn.toolTraces.map((tr: ChatToolTrace) => (
                      <div
                        key={tr.toolCallId}
                        className="flex items-center gap-2 text-xs text-[#52525b]"
                      >
                        <Check
                          className={`h-3.5 w-3.5 shrink-0 ${
                            tr.isError ? 'text-[#dc2626]' : 'text-[#16a34a]'
                          }`}
                        />
                        <span className="font-medium text-[#18181b]">{tr.label}</span>
                        {tr.summary && (
                          <span className="truncate text-[#71717a]">{tr.summary}</span>
                        )}
                      </div>
                    ))}
                  </div>
                )}

                {turn.role === 'user' ? (
                  <p className="whitespace-pre-wrap">{turn.text}</p>
                ) : (
                  <div className="moot-prose moot-prose-compact">
                    <ReactMarkdown remarkPlugins={[remarkGfm]}>{turn.text}</ReactMarkdown>
                  </div>
                )}
              </div>
            </div>
          ))}

          {(busy || streamingText || liveTools.length > 0) && (
            <div className="w-full space-y-3">
              {liveTools.length > 0 && (
                <div className="space-y-1.5 rounded-lg border border-[#dbe7ff] bg-[#f8faff] px-3.5 py-2.5">
                  {liveTools.map((lt) => (
                    <div key={lt.toolCallId} className="flex items-center gap-2 text-xs">
                      {lt.done ? (
                        <Check
                          className={`h-3.5 w-3.5 shrink-0 ${
                            lt.isError ? 'text-[#dc2626]' : 'text-[#16a34a]'
                          }`}
                        />
                      ) : (
                        <Wrench className="h-3.5 w-3.5 shrink-0 animate-pulse text-[#3f76ff]" />
                      )}
                      <span className="font-medium text-[#18181b]">{lt.label}</span>
                      {lt.summary && <span className="truncate text-[#71717a]">{lt.summary}</span>}
                    </div>
                  ))}
                </div>
              )}

              {streamingText ? (
                <div className="moot-prose moot-prose-compact">
                  <ReactMarkdown remarkPlugins={[remarkGfm]}>{streamingText}</ReactMarkdown>
                </div>
              ) : (
                <div className="flex items-center gap-2 text-xs text-[#71717a]">
                  <Loader2 className="h-3.5 w-3.5 animate-spin text-[#3f76ff]" />
                  Moot 正在思考并同步项目文件…
                </div>
              )}
            </div>
          )}
        </div>
      </div>

      {/* Minimal Centered Bottom Composer */}
      <div className="shrink-0 bg-white px-6 pb-5 pt-2">
        <div className="mx-auto max-w-[740px]">
          {uploadProgress && (
            <div className="mb-2.5 rounded-lg border border-[#c7d8ff] bg-[#f4f7ff] px-3.5 py-2.5 text-xs">
              <div className="flex items-center justify-between text-[#1e40af]">
                <span className="flex items-center gap-2 truncate font-medium">
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  正在上传并解析 {uploadProgress.name}…
                </span>
                <span className="font-studio-mono shrink-0">
                  {uploadProgress.percent}% ({formatBytes(uploadProgress.loaded)} /{' '}
                  {formatBytes(uploadProgress.total)})
                </span>
              </div>
              <div className="mt-1.5 h-1.5 w-full overflow-hidden rounded-full bg-[#dbe7ff]">
                <div
                  className="h-full rounded-full bg-[#3f76ff] transition-all duration-150"
                  style={{ width: `${uploadProgress.percent}%` }}
                />
              </div>
            </div>
          )}

          {pendingUpload && !uploadProgress && (
            <div className="mb-2.5 flex items-center justify-between rounded-lg border border-[#bbf7d0] bg-[#f0fdf4] px-3.5 py-2 text-xs text-[#166534]">
              <span className="flex items-center gap-2 truncate">
                <FileArchive className="h-3.5 w-3.5 shrink-0" />
                <span className="truncate">{pendingUpload.summaryText}</span>
              </span>
              <button
                type="button"
                onClick={() => setPendingUpload(null)}
                className="ml-2 text-[#15803d] hover:text-[#09090b]"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            </div>
          )}

          <div className="rounded-2xl border border-[#d4d4d8] bg-[#fafafa] p-3 transition focus-within:border-[#3f76ff] focus-within:bg-white focus-within:ring-2 focus-within:ring-[#3f76ff]/12">
            <textarea
              ref={textareaRef}
              value={input}
              onChange={(e) => setInput(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter' && !e.shiftKey) {
                  e.preventDefault();
                  void handleSubmit(busy ? 'followUp' : 'auto');
                }
              }}
              rows={2}
              placeholder={
                busy
                  ? 'Moot 正在执行，可继续输入排队或点「打断纠偏」…'
                  : '发消息给 Moot，或直接拖入 .zip（支持数百 MB 图文 PRD 压缩包）/ .md / 图片…'
              }
              className="w-full resize-none bg-transparent text-[13.5px] leading-relaxed text-[#18181b] placeholder:text-[#a1a1aa] focus:outline-none"
            />

            <div className="mt-2 flex items-center justify-between">
              <div>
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
                  title="上传 PRD 压缩包 (.zip，支持最大 600MB 图文)、Markdown 或图片"
                  className="inline-flex items-center gap-1.5 rounded-lg px-2.5 py-1.5 text-xs text-[#52525b] transition hover:bg-[#eceef2] hover:text-[#18181b] disabled:opacity-40"
                >
                  <Paperclip className="h-3.5 w-3.5" />
                  <span>上传文件 / 压缩包</span>
                </button>
              </div>

              <div className="flex items-center gap-2">
                {busy && (
                  <button
                    type="button"
                    disabled={sending || !input.trim()}
                    onClick={() => void handleSubmit('steer')}
                    className="inline-flex items-center gap-1 rounded-lg border border-[#fecaca] bg-[#fef2f2] px-2.5 py-1.5 text-xs font-medium text-[#dc2626] hover:bg-[#fee2e2] disabled:opacity-45"
                  >
                    <Zap className="h-3.5 w-3.5" />
                    打断纠偏
                  </button>
                )}
                <button
                  type="button"
                  disabled={sending || !!uploadProgress || (!input.trim() && !pendingUpload)}
                  onClick={() => void handleSubmit(busy ? 'followUp' : 'auto')}
                  className="inline-flex items-center gap-1.5 rounded-lg bg-[#3f76ff] px-3.5 py-1.5 text-xs font-medium text-white transition hover:bg-[#2d63eb] disabled:opacity-40"
                >
                  <Send className="h-3.5 w-3.5" />
                  {busy ? '排队' : '发送'}
                </button>
              </div>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
