'use client';

import React from 'react';
import ReactMarkdown from 'react-markdown';
import remarkGfm from 'remark-gfm';
import {
  AlertTriangle,
  ArrowRight,
  BookOpen,
  Download,
  FileCode2,
  Layers,
  X,
} from 'lucide-react';
import type {
  ArchitectureDomain,
  ScopeConflict,
  TaskMemo,
} from '@/lib/moot-studio-types';
import { studioApi } from '@/lib/moot-studio-api';
import { PLANE_STATUS_META, PlaneStatusIcon } from './PlaneStatusIcon';

interface TaskMemoModalProps {
  slug: string;
  task: TaskMemo | null;
  allTasks: TaskMemo[];
  domains: ArchitectureDomain[];
  conflicts: ScopeConflict[];
  currentUserName: string;
  onClose: () => void;
  onSelectTask: (task: TaskMemo) => void;
  onJumpToDomain: (domainId: string) => void;
  onJumpToPrd: (anchor?: string) => void;
  onJumpToContracts: () => void;
  onAskMoot: (prompt: string, focusedTaskId: string) => void;
}

export function TaskMemoModal({
  slug,
  task,
  allTasks,
  domains,
  conflicts,
  onClose,
  onSelectTask,
  onJumpToDomain,
  onJumpToPrd,
  onJumpToContracts,
  onAskMoot,
}: TaskMemoModalProps) {
  if (!task) return null;

  const statusMeta = PLANE_STATUS_META[task.status];
  const domain = domains.find((d) => d.id === task.domain_id);
  const taskMap = new Map(allTasks.map((t) => [t.id, t]));
  const upstream = task.depends_on.map((id) => taskMap.get(id)).filter(Boolean) as TaskMemo[];
  const downstream = task.blocks.map((id) => taskMap.get(id)).filter(Boolean) as TaskMemo[];
  const myConflicts = conflicts.filter((c) => c.taskA === task.id || c.taskB === task.id);
  const downloadHref = studioApi.taskDownloadUrl(slug, task.id);

  const hasBoundaries =
    task.owned_paths.length > 0 ||
    task.shared_touchpoints.length > 0 ||
    task.out_of_scope.length > 0;

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-[#09090b]/45 p-4 backdrop-blur-[2px]"
      onClick={onClose}
    >
      <div
        className="relative flex max-h-[88vh] w-full max-w-[920px] flex-col overflow-hidden rounded-xl border border-[#e4e4e7] bg-white shadow-[0_24px_64px_-16px_rgba(9,9,11,0.28)]"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Minimal Plane Header */}
        <header className="flex shrink-0 items-center justify-between border-b border-[#e4e4e7] px-6 py-3.5">
          <div className="flex items-center gap-2 text-xs text-[#71717a]">
            <PlaneStatusIcon status={task.status} />
            <span className="font-studio-mono font-semibold text-[#18181b]">{task.id}</span>
            <span className="text-[#d4d4d8]">/</span>
            <span className="font-studio-mono text-[11px]">tasks/{task.fileName}</span>
          </div>

          <div className="flex items-center gap-2">
            <a
              href={downloadHref}
              download
              className="inline-flex items-center gap-1.5 rounded-md bg-[#3f76ff] px-3.5 py-1.5 text-xs font-medium text-white transition hover:bg-[#2d63eb]"
            >
              <Download className="h-3.5 w-3.5" />
              下载任务文件 (.md)
            </a>
            <button
              type="button"
              onClick={onClose}
              aria-label="关闭"
              className="rounded-md p-1.5 text-[#71717a] transition hover:bg-[#f4f4f5] hover:text-[#18181b]"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
        </header>

        {/* Clean Two-Column Plane Layout (Zero Box-in-Box Clutter) */}
        <div className="grid min-h-0 flex-1 grid-cols-1 overflow-hidden lg:grid-cols-[1fr_272px]">
          {/* Left Content Column */}
          <div className="moot-scroll flex-1 overflow-y-auto px-7 py-6">
            <h2 className="text-[21px] font-semibold leading-snug tracking-tight text-[#09090b]">
              {task.handwritten_summary}
            </h2>

            {myConflicts.length > 0 && (
              <div className="mt-4 flex items-start gap-2.5 rounded-lg border border-[#fecaca] bg-[#fef2f2] px-3.5 py-2.5 text-xs text-[#991b1b]">
                <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0 text-[#dc2626]" />
                <div className="space-y-0.5">
                  {myConflicts.map((c) => (
                    <div key={c.id}>
                      {c.reason}{' '}
                      <code className="font-studio-mono text-[11px]">{c.overlappingPaths.join(', ')}</code>
                    </div>
                  ))}
                </div>
              </div>
            )}

            {/* Flat Crisp Markdown Description directly on white canvas */}
            <div className="moot-prose moot-prose-compact mt-5">
              <ReactMarkdown remarkPlugins={[remarkGfm]}>{task.body || '_暂无详述_'}</ReactMarkdown>
            </div>

            {/* Clean Full-Width File Boundaries Table (never wraps paths mid-word) */}
            {hasBoundaries && (
              <div className="mt-7 border-t border-[#f0f1f4] pt-5">
                <h3 className="text-xs font-semibold text-[#52525b]">代码边界</h3>
                <div className="mt-2.5 divide-y divide-[#f0f1f4] rounded-lg border border-[#e4e4e7]">
                  {task.owned_paths.length > 0 && (
                    <div className="flex flex-col gap-1.5 px-3.5 py-2.5 sm:flex-row sm:items-start">
                      <span className="flex w-24 shrink-0 items-center gap-1.5 text-xs font-medium text-[#15803d]">
                        <span className="h-1.5 w-1.5 rounded-full bg-[#16a34a]" />
                        独占修改
                      </span>
                      <div className="flex min-w-0 flex-1 flex-wrap gap-1.5">
                        {task.owned_paths.map((p) => (
                          <code
                            key={p}
                            className="font-studio-mono rounded bg-[#f4f5f7] px-2 py-0.5 text-[11.5px] text-[#18181b]"
                          >
                            {p}
                          </code>
                        ))}
                      </div>
                    </div>
                  )}

                  {task.shared_touchpoints.length > 0 && (
                    <div className="flex flex-col gap-1.5 px-3.5 py-2.5 sm:flex-row sm:items-start">
                      <span className="flex w-24 shrink-0 items-center gap-1.5 text-xs font-medium text-[#b45309]">
                        <span className="h-1.5 w-1.5 rounded-full bg-[#d97706]" />
                        共享热点
                      </span>
                      <div className="flex min-w-0 flex-1 flex-wrap gap-1.5">
                        {task.shared_touchpoints.map((p) => (
                          <code
                            key={p}
                            className="font-studio-mono rounded bg-[#fffbeb] px-2 py-0.5 text-[11.5px] text-[#92400e]"
                          >
                            {p}
                          </code>
                        ))}
                      </div>
                    </div>
                  )}

                  {task.out_of_scope.length > 0 && (
                    <div className="flex flex-col gap-1.5 px-3.5 py-2.5 sm:flex-row sm:items-start">
                      <span className="flex w-24 shrink-0 items-center gap-1.5 text-xs font-medium text-[#b91c1c]">
                        <span className="h-1.5 w-1.5 rounded-full bg-[#dc2626]" />
                        禁止触碰
                      </span>
                      <div className="flex min-w-0 flex-1 flex-wrap gap-1.5">
                        {task.out_of_scope.map((p) => (
                          <code
                            key={p}
                            className="font-studio-mono rounded bg-[#fef2f2] px-2 py-0.5 text-[11.5px] text-[#991b1b]"
                          >
                            {p}
                          </code>
                        ))}
                      </div>
                    </div>
                  )}
                </div>
              </div>
            )}

            {/* Single quiet link into Moot Chat */}
            <div className="mt-6 flex items-center justify-between border-t border-[#f0f1f4] pt-4 text-xs">
              <span className="text-[#a1a1aa]">状态流转与边界调整统一通过 Moot 对话完成</span>
              <button
                type="button"
                onClick={() => {
                  onClose();
                  onAskMoot(`关于 ${task.id}「${task.handwritten_summary}」，我想更新状态或调整内容：`, task.id);
                }}
                className="inline-flex items-center gap-1 font-medium text-[#3f76ff] hover:underline"
              >
                去 Moot 对话中跟进
                <ArrowRight className="h-3.5 w-3.5" />
              </button>
            </div>
          </div>

          {/* Right Quiet Properties Column */}
          <aside className="moot-scroll space-y-5 overflow-y-auto border-t border-[#e4e4e7] bg-[#fafafa] px-5 py-6 text-xs lg:border-l lg:border-t-0">
            <dl className="space-y-3">
              <div className="flex items-center justify-between">
                <dt className="text-[#71717a]">状态</dt>
                <dd>
                  <span
                    className="inline-flex items-center gap-1.5 rounded-md border px-2 py-0.5 text-[11px] font-medium"
                    style={{
                      backgroundColor: statusMeta.bg,
                      borderColor: statusMeta.border,
                      color: statusMeta.color,
                    }}
                  >
                    <PlaneStatusIcon status={task.status} className="h-3 w-3" />
                    {statusMeta.shortLabel}
                  </span>
                </dd>
              </div>

              <div className="flex items-center justify-between">
                <dt className="text-[#71717a]">负责人</dt>
                <dd className="font-medium text-[#18181b]">{task.assignee}</dd>
              </div>

              <div className="flex items-center justify-between">
                <dt className="text-[#71717a]">依赖波次</dt>
                <dd className="font-studio-mono text-[11px] text-[#3f3f46]">Wave {task.wave}</dd>
              </div>

              <div className="flex items-center justify-between gap-2">
                <dt className="shrink-0 text-[#71717a]">架构领域</dt>
                <dd className="min-w-0">
                  {domain ? (
                    <button
                      type="button"
                      onClick={() => {
                        onClose();
                        onJumpToDomain(domain.id);
                      }}
                      className="inline-flex max-w-full items-center gap-1 truncate rounded border border-[#c7d8ff] bg-[#eff4ff] px-2 py-0.5 text-[11px] font-medium text-[#2557d6] hover:bg-[#dbe7ff]"
                    >
                      <Layers className="h-3 w-3 shrink-0" />
                      <span className="truncate">{domain.name}</span>
                    </button>
                  ) : (
                    <span className="text-[#71717a]">{task.domain_id}</span>
                  )}
                </dd>
              </div>
            </dl>

            {(upstream.length > 0 || downstream.length > 0) && (
              <div className="space-y-3 border-t border-[#e4e4e7] pt-4">
                {upstream.length > 0 && (
                  <div>
                    <div className="mb-1.5 text-[11px] font-medium text-[#71717a]">上游依赖</div>
                    <div className="space-y-1">
                      {upstream.map((u) => (
                        <button
                          key={u.id}
                          type="button"
                          onClick={() => onSelectTask(u)}
                          className="flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-left text-[11.5px] text-[#27272a] transition hover:bg-white hover:ring-1 hover:ring-[#e4e4e7]"
                        >
                          <PlaneStatusIcon status={u.status} className="h-3 w-3 shrink-0" />
                          <span className="font-studio-mono shrink-0 whitespace-nowrap text-[11px] text-[#71717a]">
                            {u.id}
                          </span>
                          <span className="truncate">{u.handwritten_summary}</span>
                        </button>
                      ))}
                    </div>
                  </div>
                )}

                {downstream.length > 0 && (
                  <div>
                    <div className="mb-1.5 text-[11px] font-medium text-[#71717a]">下游解锁</div>
                    <div className="space-y-1">
                      {downstream.map((d) => (
                        <button
                          key={d.id}
                          type="button"
                          onClick={() => onSelectTask(d)}
                          className="flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-left text-[11.5px] text-[#27272a] transition hover:bg-white hover:ring-1 hover:ring-[#e4e4e7]"
                        >
                          <PlaneStatusIcon status={d.status} className="h-3 w-3 shrink-0" />
                          <span className="font-studio-mono shrink-0 whitespace-nowrap text-[11px] text-[#71717a]">
                            {d.id}
                          </span>
                          <span className="truncate">{d.handwritten_summary}</span>
                        </button>
                      ))}
                    </div>
                  </div>
                )}
              </div>
            )}

            {(task.prd_refs.length > 0 || task.contract_refs.length > 0) && (
              <div className="border-t border-[#e4e4e7] pt-4">
                <div className="mb-2 text-[11px] font-medium text-[#71717a]">关联文档与契约</div>
                <div className="flex flex-wrap gap-1.5">
                  {task.prd_refs.map((ref) => (
                    <button
                      key={ref}
                      type="button"
                      onClick={() => {
                        onClose();
                        onJumpToPrd(ref);
                      }}
                      className="inline-flex items-center gap-1 rounded border border-[#e4e4e7] bg-white px-2 py-1 text-[11px] text-[#3f3f46] hover:border-[#3f76ff] hover:text-[#3f76ff]"
                    >
                      <BookOpen className="h-3 w-3 shrink-0" />
                      {ref}
                    </button>
                  ))}
                  {task.contract_refs.map((ref) => (
                    <button
                      key={ref}
                      type="button"
                      onClick={() => {
                        onClose();
                        onJumpToContracts();
                      }}
                      className="inline-flex items-center gap-1 rounded border border-[#e4e4e7] bg-white px-2 py-1 text-[11px] text-[#3f3f46] hover:border-[#3f76ff] hover:text-[#3f76ff]"
                    >
                      <FileCode2 className="h-3 w-3 shrink-0" />
                      {ref}
                    </button>
                  ))}
                </div>
              </div>
            )}
          </aside>
        </div>
      </div>
    </div>
  );
}
