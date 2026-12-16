'use client';

import React, { useState } from 'react';
import ReactMarkdown from 'react-markdown';
import remarkGfm from 'remark-gfm';
import {
  AlertTriangle,
  ArrowRight,
  BookOpen,
  ChevronDown,
  Download,
  FileCode2,
  Layers,
} from 'lucide-react';
import type {
  ArchitectureDomain,
  ScopeConflict,
  TaskMemo,
  TaskStatus,
} from '@/lib/moot-studio-types';
import { studioApi } from '@/lib/moot-studio-api';
import { PLANE_STATUS_META, PlaneStatusIcon } from '../studio/PlaneStatusIcon';

const ALL_STATUSES: TaskStatus[] = [
  'backlog',
  'ready',
  'in_progress',
  'review_or_blocked',
  'done',
];

interface SpatialTaskFocusProps {
  slug: string;
  task: TaskMemo | null;
  allTasks: TaskMemo[];
  domains: ArchitectureDomain[];
  conflicts: ScopeConflict[];
  workingEntityIds: Set<string>;
  updatedEntityIds: Set<string>;
  onEnterTask: (taskId: string) => void;
  onEnterDomain: (domainId: string) => void;
  onEnterPrd: (anchor?: string) => void;
  onEnterContracts: () => void;
  onQuickUpdateTaskStatus?: (taskId: string, status: TaskStatus) => Promise<void>;
}

export function SpatialTaskFocus({
  slug,
  task,
  allTasks,
  domains,
  conflicts,
  workingEntityIds,
  updatedEntityIds,
  onEnterTask,
  onEnterDomain,
  onEnterPrd,
  onEnterContracts,
  onQuickUpdateTaskStatus,
}: SpatialTaskFocusProps) {
  const [statusMenuOpen, setStatusMenuOpen] = useState(false);
  const [savingStatus, setSavingStatus] = useState(false);

  if (!task) {
    return (
      <div className="spatial-universe flex h-full items-center justify-center text-sm text-[#64748b]">
        未找到该任务卡，点击左上角返回箭头退回上一层。
      </div>
    );
  }

  const working = workingEntityIds.has(task.id);
  const recentlyUpdated = updatedEntityIds.has(task.id);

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
    <div className="spatial-universe moot-scroll relative h-full w-full overflow-y-auto px-6 pb-36 pt-20">
      <div className="mx-auto flex max-w-[1220px] flex-col items-center justify-center gap-6 xl:flex-row xl:items-start">
        {/* Left Floating Spatial Neighbors: Upstream Dependencies */}
        <div className="w-full shrink-0 xl:w-[232px] xl:pt-10">
          {upstream.length > 0 && (
            <div className="space-y-2.5">
              <div className="flex items-center justify-between px-1 text-[11px] font-semibold text-[#64748b]">
                <span>上游前置 ({upstream.length})</span>
                <ArrowRight className="hidden h-3.5 w-3.5 text-[#3f76ff] xl:block" />
              </div>
              {upstream.map((u) => (
                <button
                  key={u.id}
                  type="button"
                  onDoubleClick={() => onEnterTask(u.id)}
                  onClick={() => onEnterTask(u.id)}
                  className={`spatial-card relative block w-full rounded-xl p-3.5 text-left ${
                    workingEntityIds.has(u.id)
                      ? 'spatial-node-working'
                      : updatedEntityIds.has(u.id)
                      ? 'spatial-node-updated'
                      : ''
                  }`}
                >
                  <div className="flex items-center justify-between gap-2 text-[10.5px]">
                    <span className="inline-flex items-center gap-1.5 font-studio-mono whitespace-nowrap font-semibold text-[#64748b]">
                      <PlaneStatusIcon status={u.status} className="h-3 w-3" />
                      {u.id}
                    </span>
                    <span className="text-[#64748b]">{u.assignee}</span>
                  </div>
                  <div className="mt-1.5 line-clamp-2 text-xs font-medium text-[#0f172a]">
                    {u.handwritten_summary}
                  </div>
                </button>
              ))}
            </div>
          )}
        </div>

        {/* Center Spacious Floating Focus Card */}
        <article
          data-working={working ? 'true' : 'false'}
          className={`spatial-card relative w-full max-w-[680px] flex-1 rounded-2xl px-7 py-6 ${
            working
              ? 'spatial-node-working'
              : recentlyUpdated
              ? 'spatial-node-updated'
              : ''
          }`}
        >
          {/* Top Metadata + Primary Download Action */}
          <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[#f1f5f9] pb-4">
            <div className="flex flex-wrap items-center gap-2 text-xs">
              <div className="relative">
                <button
                  type="button"
                  disabled={savingStatus || !onQuickUpdateTaskStatus}
                  onClick={() => setStatusMenuOpen((v) => !v)}
                  title="点击切换任务状态"
                  className="inline-flex items-center gap-1.5 rounded-full border px-2.5 py-0.5 text-[11px] font-medium transition hover:shadow-2xs disabled:cursor-default"
                  style={{
                    backgroundColor: statusMeta.bg,
                    borderColor: statusMeta.border,
                    color: statusMeta.color,
                  }}
                >
                  <PlaneStatusIcon status={task.status} className="h-3 w-3" />
                  {statusMeta.shortLabel}
                  {onQuickUpdateTaskStatus && <ChevronDown className="h-3 w-3 opacity-70" />}
                </button>
                {statusMenuOpen && onQuickUpdateTaskStatus && (
                  <div className="absolute left-0 top-[calc(100%+6px)] z-40 w-[144px] rounded-xl border border-[#e2e8f0] bg-white p-1 shadow-xl">
                    {ALL_STATUSES.map((st) => {
                      const meta = PLANE_STATUS_META[st];
                      const active = st === task.status;
                      return (
                        <button
                          key={st}
                          type="button"
                          onClick={async () => {
                            setStatusMenuOpen(false);
                            if (st === task.status) return;
                            setSavingStatus(true);
                            try {
                              await onQuickUpdateTaskStatus(task.id, st);
                            } finally {
                              setSavingStatus(false);
                            }
                          }}
                          className={`flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-left text-[11.5px] transition ${
                            active
                              ? 'bg-[#eff4ff] font-semibold text-[#2557d6]'
                              : 'text-[#334155] hover:bg-[#f8fafc]'
                          }`}
                        >
                          <PlaneStatusIcon status={st} className="h-3 w-3 shrink-0" />
                          <span>{meta.shortLabel}</span>
                        </button>
                      );
                    })}
                  </div>
                )}
              </div>
              <span className="font-studio-mono font-semibold text-[#0f172a]">{task.id}</span>
              <span className="text-[#cbd5e1]">·</span>
              <span className="font-medium text-[#334155]">{task.assignee}</span>
              <span className="text-[#cbd5e1]">·</span>
              <span className="font-studio-mono text-[11px] text-[#64748b]">Wave {task.wave}</span>
            </div>

            <a
              href={downloadHref}
              download
              className="inline-flex items-center gap-1.5 rounded-lg bg-[#3f76ff] px-3.5 py-1.5 text-xs font-medium text-white transition hover:bg-[#2d63eb]"
            >
              <Download className="h-3.5 w-3.5" />
              下载任务文件 (.md)
            </a>
          </div>

          <h1 className="mt-5 text-[22px] font-semibold leading-snug tracking-tight text-[#0f172a]">
            {task.handwritten_summary}
          </h1>

          {/* Linked Architecture Domain & PRD / Contract Chips */}
          <div className="mt-3 flex flex-wrap items-center gap-2 text-[11px]">
            {domain && (
              <button
                type="button"
                onClick={() => onEnterDomain(domain.id)}
                className="inline-flex items-center gap-1 rounded-full border border-[#c7d8ff] bg-[#eff4ff] px-2.5 py-0.5 font-medium text-[#2557d6] transition hover:bg-[#dbe7ff]"
              >
                <Layers className="h-3 w-3" />
                {domain.name}
              </button>
            )}
            {task.prd_refs.map((ref) => (
              <button
                key={ref}
                type="button"
                onClick={() => onEnterPrd(ref)}
                className="inline-flex items-center gap-1 rounded-full border border-[#e2e8f0] bg-[#f8fafc] px-2.5 py-0.5 text-[#475569] transition hover:border-[#3f76ff] hover:text-[#3f76ff]"
              >
                <BookOpen className="h-3 w-3" />
                {ref}
              </button>
            ))}
            {task.contract_refs.map((ref) => (
              <button
                key={ref}
                type="button"
                onClick={onEnterContracts}
                className="inline-flex items-center gap-1 rounded-full border border-[#e2e8f0] bg-[#f8fafc] px-2.5 py-0.5 text-[#475569] transition hover:border-[#3f76ff] hover:text-[#3f76ff]"
              >
                <FileCode2 className="h-3 w-3" />
                {ref}
              </button>
            ))}
          </div>

          {myConflicts.length > 0 && (
            <div className="mt-4 flex items-start gap-2.5 rounded-xl border border-[#fecaca] bg-[#fef2f2] px-3.5 py-2.5 text-xs text-[#991b1b]">
              <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0 text-[#dc2626]" />
              <div className="space-y-0.5">
                {myConflicts.map((c) => (
                  <div key={c.id}>
                    {c.reason}{' '}
                    <code className="font-studio-mono text-[11px]">
                      {c.overlappingPaths.join(', ')}
                    </code>
                  </div>
                ))}
              </div>
            </div>
          )}

          {/* Crisp Markdown Task Spec */}
          <div className="moot-prose moot-prose-compact mt-5">
            <ReactMarkdown remarkPlugins={[remarkGfm]}>
              {task.body || '_暂无任务详述，可直接在下方对话让 Moot 补充验收标准与实现边界。_'}
            </ReactMarkdown>
          </div>

          {/* Clean Full-Width Single-Line File Boundaries */}
          {hasBoundaries && (
            <div className="mt-7 border-t border-[#f1f5f9] pt-5">
              <div className="text-xs font-semibold text-[#475569]">代码边界</div>
              <div className="mt-2.5 divide-y divide-[#f1f5f9] rounded-xl border border-[#e2e8f0]">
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
                          className="font-studio-mono rounded bg-[#f4f5f7] px-2 py-0.5 text-[11.5px] text-[#0f172a]"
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

          <div className="mt-5 text-right font-studio-mono text-[10.5px] text-[#94a3b8]">
            tasks/{task.fileName}
          </div>
        </article>

        {/* Right Floating Spatial Neighbors: Downstream Unlocked Tasks */}
        <div className="w-full shrink-0 xl:w-[232px] xl:pt-10">
          {downstream.length > 0 && (
            <div className="space-y-2.5">
              <div className="flex items-center justify-between px-1 text-[11px] font-semibold text-[#64748b]">
                <ArrowRight className="hidden h-3.5 w-3.5 text-[#16a34a] xl:block" />
                <span>下游解锁 ({downstream.length})</span>
              </div>
              {downstream.map((d) => (
                <button
                  key={d.id}
                  type="button"
                  onDoubleClick={() => onEnterTask(d.id)}
                  onClick={() => onEnterTask(d.id)}
                  className={`spatial-card relative block w-full rounded-xl p-3.5 text-left ${
                    workingEntityIds.has(d.id)
                      ? 'spatial-node-working'
                      : updatedEntityIds.has(d.id)
                      ? 'spatial-node-updated'
                      : ''
                  }`}
                >
                  <div className="flex items-center justify-between gap-2 text-[10.5px]">
                    <span className="inline-flex items-center gap-1.5 font-studio-mono whitespace-nowrap font-semibold text-[#64748b]">
                      <PlaneStatusIcon status={d.status} className="h-3 w-3" />
                      {d.id}
                    </span>
                    <span className="text-[#64748b]">{d.assignee}</span>
                  </div>
                  <div className="mt-1.5 line-clamp-2 text-xs font-medium text-[#0f172a]">
                    {d.handwritten_summary}
                  </div>
                </button>
              ))}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
