'use client';

import React, { useMemo } from 'react';
import { motion, AnimatePresence } from 'motion/react';
import {
  AlertTriangle,
  Download,
  Layers,
  Sparkles,
} from 'lucide-react';
import type {
  ArchitectureDomain,
  ArrangeMode,
  ScopeConflict,
  TaskMemo,
  TaskStatus,
} from '@/lib/moot-studio-types';
import { studioApi } from '@/lib/moot-studio-api';
import { PLANE_STATUS_META, PlaneStatusIcon } from './PlaneStatusIcon';

interface TaskWhiteboardProps {
  slug: string;
  tasks: TaskMemo[];
  domains: ArchitectureDomain[];
  conflicts: ScopeConflict[];
  arrangeMode: ArrangeMode;
  layoutMode: 'kanban' | 'list';
  currentUserName: string;
  spotlightMe: boolean;
  onSelectTask: (task: TaskMemo) => void;
  onOpenMoot: (promptHint?: string) => void;
}

const STATUS_ORDER: TaskStatus[] = [
  'backlog',
  'ready',
  'in_progress',
  'review_or_blocked',
  'done',
];

function initialsBg(name: string): string {
  const colors = ['#3f76ff', '#059669', '#d97706', '#7c3aed', '#e11d48', '#0284c7'];
  let hash = 0;
  for (let i = 0; i < name.length; i++) hash = (hash * 31 + name.charCodeAt(i)) % 997;
  return colors[hash % colors.length];
}

export function TaskWhiteboard({
  slug,
  tasks,
  domains,
  conflicts,
  arrangeMode,
  layoutMode,
  currentUserName,
  spotlightMe,
  onSelectTask,
  onOpenMoot,
}: TaskWhiteboardProps) {
  const domainMap = useMemo(
    () => new Map(domains.map((d) => [d.id, d])),
    [domains]
  );

  const conflictTaskIds = useMemo(() => {
    const map = new Map<string, ScopeConflict[]>();
    for (const c of conflicts) {
      map.set(c.taskA, [...(map.get(c.taskA) || []), c]);
      map.set(c.taskB, [...(map.get(c.taskB) || []), c]);
    }
    return map;
  }, [conflicts]);

  const groups = useMemo(() => {
    if (arrangeMode === 'status') {
      return STATUS_ORDER.map((status) => ({
        key: status,
        statusIcon: status as TaskStatus | undefined,
        title: PLANE_STATUS_META[status].label,
        items: tasks.filter((t) => t.status === status),
      }));
    }

    if (arrangeMode === 'domain') {
      const grouped = new Map<string, TaskMemo[]>();
      for (const d of domains) grouped.set(d.id, []);
      for (const t of tasks) {
        grouped.set(t.domain_id, [...(grouped.get(t.domain_id) || []), t]);
      }
      return Array.from(grouped.entries()).map(([domainId, items]) => {
        const d = domainMap.get(domainId);
        return {
          key: domainId,
          statusIcon: undefined,
          title: d ? `${d.name} · ${d.owner}` : domainId,
          items,
        };
      });
    }

    if (arrangeMode === 'assignee') {
      const names = Array.from(new Set(tasks.map((t) => t.assignee || '待认领')));
      names.sort((a, b) => {
        if (a === currentUserName) return -1;
        if (b === currentUserName) return 1;
        if (a === '待认领') return 1;
        if (b === '待认领') return -1;
        return a.localeCompare(b, 'zh-CN');
      });
      return names.map((name) => ({
        key: name,
        statusIcon: undefined,
        title: name === currentUserName ? `${name}（我）` : name,
        items: tasks.filter((t) => (t.assignee || '待认领') === name),
      }));
    }

    const waves = [1, 2, 3];
    const waveNames: Record<number, string> = {
      1: 'Wave 1 · 基础契约与底座',
      2: 'Wave 2 · 多人并行核心实现',
      3: 'Wave 3 · 联调收口与验收',
    };
    const extraWaves = Array.from(new Set(tasks.map((t) => t.wave))).filter((w) => !waves.includes(w));
    return [...waves, ...extraWaves.sort((a, b) => a - b)].map((w) => ({
      key: `wave-${w}`,
      statusIcon: undefined,
      title: waveNames[w] || `Wave ${w}`,
      items: tasks.filter((t) => t.wave === w),
    }));
  }, [arrangeMode, tasks, domains, domainMap, currentUserName]);

  if (tasks.length === 0) {
    return (
      <div className="flex h-full flex-col items-center justify-center bg-[#f7f8fa] px-6 text-center">
        <div className="max-w-md rounded-xl border border-[#e4e4e7] bg-white px-8 py-9 shadow-xs">
          <div className="mx-auto flex h-10 w-10 items-center justify-center rounded-lg bg-[#eff4ff] text-[#3f76ff]">
            <Sparkles className="h-5 w-5" />
          </div>
          <h3 className="mt-4 text-base font-semibold text-[#18181b]">当前项目还没有工作项</h3>
          <p className="mt-2 text-xs leading-relaxed text-[#71717a]">
            点击左侧本项目下的 <strong>Moot 对话</strong> 导入外部 PRD 与架构想法，Moot 会自动划分领域并拆解首批无冲突任务卡片。
          </p>
          <button
            type="button"
            onClick={() => onOpenMoot('请根据当前的 PRD 与架构思路，帮我拆解首批无冲突的任务工作项。')}
            className="mt-5 inline-flex items-center gap-1.5 rounded-md bg-[#3f76ff] px-4 py-2 text-xs font-medium text-white transition hover:bg-[#2d63eb]"
          >
            <Sparkles className="h-3.5 w-3.5" />
            找 Moot 生成任务工作项
          </button>
        </div>
      </div>
    );
  }

  // Plane List View
  if (layoutMode === 'list') {
    return (
      <div className="moot-scroll h-full w-full overflow-y-auto bg-white">
        {groups.map((grp) => (
          <div key={grp.key} className="border-b border-[#e4e4e7]">
            <div className="sticky top-0 z-10 flex items-center justify-between bg-[#f7f8fa] px-5 py-2 border-b border-[#e4e4e7]">
              <div className="flex items-center gap-2 text-xs font-semibold text-[#27272a]">
                {grp.statusIcon ? (
                  <PlaneStatusIcon status={grp.statusIcon} />
                ) : (
                  <Layers className="h-3.5 w-3.5 text-[#71717a]" />
                )}
                <span>{grp.title}</span>
                <span className="font-studio-mono rounded bg-[#e4e4e7]/75 px-1.5 py-0.5 text-[10.5px] font-medium text-[#52525b]">
                  {grp.items.length}
                </span>
              </div>
            </div>

            <div className="divide-y divide-[#f0f1f4]">
              {grp.items.map((task) => {
                const domain = domainMap.get(task.domain_id);
                const taskConflicts = conflictTaskIds.get(task.id) || [];
                const isMine = task.assignee.toLowerCase() === currentUserName.toLowerCase();
                const dimmed = spotlightMe && !isMine;

                return (
                  <div
                    key={task.id}
                    onClick={() => onSelectTask(task)}
                    className={`group flex cursor-pointer items-center justify-between gap-4 px-5 py-2.5 transition hover:bg-[#f7f8fa] ${
                      dimmed ? 'opacity-35' : ''
                    }`}
                  >
                    <div className="flex min-w-0 flex-1 items-center gap-3">
                      <PlaneStatusIcon status={task.status} />
                      <span className="font-studio-mono w-14 shrink-0 text-[11.5px] font-medium text-[#71717a]">
                        {task.id}
                      </span>
                      <span
                        className={`truncate text-[13.5px] font-medium text-[#18181b] ${
                          task.status === 'done' ? 'line-through text-[#71717a]' : ''
                        }`}
                      >
                        {task.handwritten_summary}
                      </span>
                      {taskConflicts.length > 0 && (
                        <span
                          title={taskConflicts[0].reason}
                          className="inline-flex shrink-0 items-center gap-1 rounded bg-[#fef2f2] px-1.5 py-0.5 text-[10.5px] font-medium text-[#dc2626] ring-1 ring-inset ring-[#fecaca]"
                        >
                          <AlertTriangle className="h-3 w-3" />
                          边界预警
                        </span>
                      )}
                    </div>

                    <div className="flex shrink-0 items-center gap-2.5">
                      {domain && (
                        <span className="hidden rounded border border-[#e4e4e7] bg-[#fafafa] px-2 py-0.5 text-[11px] text-[#52525b] md:inline-block">
                          {domain.name}
                        </span>
                      )}
                      <span className="font-studio-mono rounded border border-[#e4e4e7] bg-white px-1.5 py-0.5 text-[10.5px] text-[#71717a]">
                        W{task.wave}
                      </span>
                      <span className="inline-flex items-center gap-1.5 rounded-full border border-[#e4e4e7] bg-white py-0.5 pl-1 pr-2 text-[11px] font-medium text-[#3f3f46]">
                        <span
                          className="flex h-4 w-4 items-center justify-center rounded-full text-[9px] font-semibold text-white"
                          style={{ backgroundColor: initialsBg(task.assignee) }}
                        >
                          {task.assignee.slice(0, 1)}
                        </span>
                        {task.assignee}
                      </span>
                      <a
                        href={studioApi.taskDownloadUrl(slug, task.id)}
                        download
                        onClick={(e) => e.stopPropagation()}
                        title="下载任务文件 (.md)"
                        className="rounded p-1 text-[#a1a1aa] opacity-0 transition hover:bg-[#e4e4e7]/60 hover:text-[#18181b] group-hover:opacity-100"
                      >
                        <Download className="h-3.5 w-3.5" />
                      </a>
                    </div>
                  </div>
                );
              })}

              {grp.items.length === 0 && (
                <div className="px-5 py-4 text-xs text-[#a1a1aa]">暂无工作项</div>
              )}
            </div>
          </div>
        ))}
      </div>
    );
  }

  // Plane Kanban Board View
  return (
    <div className="moot-scroll h-full w-full overflow-x-auto overflow-y-hidden bg-[#f7f8fa] px-5 pb-20 pt-4">
      <div className="flex h-full min-w-max gap-3.5">
        {groups.map((grp) => (
          <section
            key={grp.key}
            className="flex h-full w-[312px] shrink-0 flex-col rounded-lg border border-[#e4e4e7]/90 bg-[#f4f5f7]"
          >
            {/* Plane column header */}
            <header className="flex items-center justify-between px-3.5 py-3">
              <div className="flex min-w-0 items-center gap-2">
                {grp.statusIcon ? (
                  <PlaneStatusIcon status={grp.statusIcon} />
                ) : (
                  <Layers className="h-3.5 w-3.5 shrink-0 text-[#71717a]" />
                )}
                <h2 className="truncate text-[13px] font-semibold text-[#18181b]">{grp.title}</h2>
                <span className="font-studio-mono rounded-full bg-[#e4e4e7]/80 px-1.5 py-0.5 text-[10.5px] font-medium text-[#52525b]">
                  {grp.items.length}
                </span>
              </div>
            </header>

            {/* Plane cards stack */}
            <div className="moot-scroll flex-1 space-y-2.5 overflow-y-auto px-2.5 pb-4">
              <AnimatePresence mode="popLayout">
                {grp.items.map((task) => {
                  const domain = domainMap.get(task.domain_id);
                  const taskConflicts = conflictTaskIds.get(task.id) || [];
                  const isMine =
                    task.assignee.toLowerCase() === currentUserName.toLowerCase();
                  const dimmed = spotlightMe && !isMine;

                  return (
                    <motion.div
                      key={task.id}
                      layout
                      initial={{ opacity: 0, y: 6 }}
                      animate={{ opacity: dimmed ? 0.32 : 1, y: 0 }}
                      exit={{ opacity: 0, scale: 0.96 }}
                      transition={{ duration: 0.16 }}
                      onClick={() => onSelectTask(task)}
                      className="plane-card group cursor-pointer p-3.5 text-left"
                    >
                      {/* Row 1: Issue Key + Conflict / Download */}
                      <div className="flex items-center justify-between gap-2">
                        <div className="flex items-center gap-1.5">
                          <span className="font-studio-mono text-[11px] font-medium text-[#71717a]">
                            {task.id}
                          </span>
                          {taskConflicts.length > 0 && (
                            <span
                              title={taskConflicts[0].reason}
                              className="inline-flex items-center gap-0.5 rounded bg-[#fef2f2] px-1.5 py-0.5 text-[10px] font-medium text-[#dc2626] ring-1 ring-inset ring-[#fecaca]"
                            >
                              <AlertTriangle className="h-2.5 w-2.5" />
                              边界预警
                            </span>
                          )}
                        </div>
                        <a
                          href={studioApi.taskDownloadUrl(slug, task.id)}
                          download
                          onClick={(e) => e.stopPropagation()}
                          title="直接下载此任务文件 (.md)"
                          className="rounded p-1 text-[#a1a1aa] opacity-0 transition hover:bg-[#f4f4f5] hover:text-[#3f76ff] group-hover:opacity-100"
                        >
                          <Download className="h-3.5 w-3.5" />
                        </a>
                      </div>

                      {/* Row 2: Crisp Plane Issue Title */}
                      <p
                        className={`mt-1.5 text-[13.5px] font-medium leading-[1.45] text-[#18181b] ${
                          task.status === 'done' ? 'line-through text-[#71717a]' : ''
                        }`}
                      >
                        {task.handwritten_summary}
                      </p>

                      {/* Row 3: Plane Compact Property Pills */}
                      <div className="mt-3 flex flex-wrap items-center justify-between gap-2">
                        <div className="flex flex-wrap items-center gap-1.5">
                          <span className="inline-flex items-center gap-1 rounded border border-[#e4e4e7] bg-[#fafafa] px-1.5 py-0.5 text-[10.5px] text-[#52525b]">
                            <PlaneStatusIcon status={task.status} className="h-3 w-3" />
                            {PLANE_STATUS_META[task.status].shortLabel}
                          </span>
                          {domain && (
                            <span className="max-w-[116px] truncate rounded border border-[#e4e4e7] bg-white px-1.5 py-0.5 text-[10.5px] text-[#52525b]">
                              {domain.name}
                            </span>
                          )}
                          <span className="font-studio-mono rounded border border-[#e4e4e7] bg-white px-1.5 py-0.5 text-[10px] text-[#71717a]">
                            W{task.wave}
                          </span>
                        </div>

                        {/* Assignee chip */}
                        <span
                          className={`inline-flex items-center gap-1 rounded-full border py-0.5 pl-0.5 pr-2 text-[11px] font-medium ${
                            isMine
                              ? 'border-[#3f76ff]/30 bg-[#eff4ff] text-[#2557d6]'
                              : 'border-[#e4e4e7] bg-[#fafafa] text-[#3f3f46]'
                          }`}
                        >
                          <span
                            className="flex h-4 w-4 items-center justify-center rounded-full text-[9px] font-semibold text-white"
                            style={{ backgroundColor: initialsBg(task.assignee) }}
                          >
                            {task.assignee.slice(0, 1)}
                          </span>
                          {task.assignee}
                        </span>
                      </div>
                    </motion.div>
                  );
                })}
              </AnimatePresence>

              {grp.items.length === 0 && (
                <div className="rounded-lg border border-dashed border-[#d4d4d8] px-3 py-8 text-center text-xs text-[#a1a1aa]">
                  暂无工作项
                </div>
              )}
            </div>
          </section>
        ))}
      </div>
    </div>
  );
}
