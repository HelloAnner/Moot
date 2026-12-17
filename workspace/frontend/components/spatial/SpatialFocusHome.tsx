'use client';

import React, { useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  ArrowRight,
  ArrowUpRight,
  CheckCircle2,
  FlaskConical,
  GitBranch,
  Inbox,
  Loader2,
  Network,
  Plug,
  Sparkles,
  XCircle,
} from 'lucide-react';
import type {
  BitbucketSyncData,
  PrEvalRunSummary,
  ProjectSnapshot,
  SpatialView,
  TaskMemo,
  TaskStatus,
} from '@/lib/moot-studio-types';
import { studioApi } from '@/lib/moot-studio-api';
import { PlaneStatusIcon } from '../studio/PlaneStatusIcon';

interface SpatialFocusHomeProps {
  slug: string;
  snapshot: ProjectSnapshot;
  currentUserName: string | null;
  onEnterView: (view: SpatialView) => void;
  onQuickUpdateTaskStatus?: (taskId: string, status: TaskStatus) => Promise<void>;
  onOpenMcp?: () => void;
}

function matchPerson(a?: string, b?: string | null): boolean {
  if (!a || !b) return false;
  const na = a.trim().toLowerCase();
  const nb = b.trim().toLowerCase();
  if (!na || !nb) return false;
  return na === nb || na.includes(nb) || nb.includes(na);
}

function nextActionStatus(status: TaskStatus): { next: TaskStatus; label: string } | null {
  if (status === 'backlog' || status === 'ready') return { next: 'in_progress', label: '开始' };
  if (status === 'in_progress' || status === 'review_or_blocked') return { next: 'done', label: '完成' };
  return null;
}

export function SpatialFocusHome({
  slug,
  snapshot,
  currentUserName,
  onEnterView,
  onQuickUpdateTaskStatus,
  onOpenMcp,
}: SpatialFocusHomeProps) {
  const [evalByPr, setEvalByPr] = useState<Record<string, PrEvalRunSummary>>({});
  const [updatingTaskId, setUpdatingTaskId] = useState<string | null>(null);

  const bbNode = useMemo(
    () => (snapshot.topology?.nodes || []).find((n) => n.type === 'bitbucket') || null,
    [snapshot.topology?.nodes]
  );
  const bbSync = (bbNode ? (snapshot.connectorData?.[bbNode.id] as BitbucketSyncData) : null) || null;

  useEffect(() => {
    if (!bbNode?.id) {
      setEvalByPr({});
      return;
    }
    let cancelled = false;
    studioApi
      .listNodeEvalRuns(slug, bbNode.id)
      .then((res) => {
        if (!cancelled) setEvalByPr(res.latestByPr || {});
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [slug, bbNode?.id]);

  // 1. Me-first Tasks (prioritize my active tasks; gracefully fall back to project active tasks)
  const { isPersonalTasks, focusTasks, myTaskIds } = useMemo(() => {
    const all = snapshot.tasks || [];
    const statusRank = (s: TaskStatus) =>
      s === 'in_progress' ? 0 : s === 'review_or_blocked' ? 1 : s === 'ready' ? 2 : s === 'backlog' ? 3 : 4;

    const mine = currentUserName
      ? all.filter((t) => matchPerson(t.assignee, currentUserName))
      : [];
    const myActive = mine.filter((t) => t.status !== 'done').sort((a, b) => statusRank(a.status) - statusRank(b.status));
    const myIds = new Set(mine.map((t) => t.id));

    if (myActive.length > 0) {
      return { isPersonalTasks: true, focusTasks: myActive.slice(0, 6), myTaskIds: myIds };
    }
    const projActive = all
      .filter((t) => t.status !== 'done')
      .sort((a, b) => statusRank(a.status) - statusRank(b.status));
    return {
      isPersonalTasks: false,
      focusTasks: (projActive.length > 0 ? projActive : all).slice(0, 6),
      myTaskIds: myIds,
    };
  }, [snapshot.tasks, currentUserName]);

  // 2. Relevant Code Path Collisions (Me-first)
  const { relevantConflicts, myConflictCount } = useMemo(() => {
    const all = snapshot.conflicts || [];
    const mine = all.filter((c) => myTaskIds.has(c.taskA) || myTaskIds.has(c.taskB));
    return {
      relevantConflicts: (mine.length > 0 ? mine : all).slice(0, 4),
      myConflictCount: mine.length,
    };
  }, [snapshot.conflicts, myTaskIds]);

  // 3. Unread / Relevant Mailbox Letters
  const { unreadLetters, recentLetters } = useMemo(() => {
    const all = snapshot.mailbox || [];
    const targeted = currentUserName
      ? all.filter(
          (m) =>
            m.recipient.toLowerCase() === 'broadcast' || matchPerson(m.recipient, currentUserName)
        )
      : all;
    const unread = currentUserName
      ? targeted.filter((m) => !(m.readBy || []).some((r) => matchPerson(r, currentUserName)))
      : [];
    return {
      unreadLetters: unread,
      recentLetters: (unread.length > 0 ? unread : targeted).slice(0, 3),
    };
  }, [snapshot.mailbox, currentUserName]);

  // 4. Active PRs & Live Eval Gate Status
  const focusPrs = useMemo(() => {
    const prs = bbSync?.pullRequests || [];
    const rank = (p: any) => {
      const st = String(p.state || '').toUpperCase();
      const mine = currentUserName && matchPerson(p.author, currentUserName) ? 0 : 1;
      const open = st === 'OPEN' ? 0 : st === 'MERGED' ? 1 : 2;
      return open * 10 + mine;
    };
    return [...prs]
      .filter((p) => String(p.state || '').toUpperCase() !== 'DECLINED')
      .sort((a, b) => rank(a) - rank(b))
      .slice(0, 4);
  }, [bbSync?.pullRequests, currentUserName]);

  const domainMap = useMemo(
    () => new Map((snapshot.architecture?.domains || []).map((d) => [d.id, d])),
    [snapshot.architecture?.domains]
  );

  const doneCount = (snapshot.tasks || []).filter((t) => t.status === 'done').length;
  const totalTasks = (snapshot.tasks || []).length;

  const handleQuickAdvance = async (e: React.MouseEvent, task: TaskMemo, next: TaskStatus) => {
    e.stopPropagation();
    if (!onQuickUpdateTaskStatus) return;
    setUpdatingTaskId(task.id);
    try {
      await onQuickUpdateTaskStatus(task.id, next);
    } finally {
      setUpdatingTaskId(null);
    }
  };

  return (
    <div className="spatial-universe moot-scroll relative h-full w-full overflow-y-auto px-6 pb-36 pt-24">
      <div className="mx-auto max-w-[1060px] space-y-7">
        {/* Serene Editorial Greeting Header — Immediate Context, Zero Jargon */}
        <header className="flex flex-wrap items-end justify-between gap-4 px-1">
          <div>
            <div className="text-[11px] font-medium tracking-wide text-[#94a3b8]">
              {snapshot.meta.name} · 今日开工态势
            </div>
            <h1 className="mt-1 text-[22px] font-semibold tracking-[-0.03em] text-[#0f172a]">
              {currentUserName ? `你好，${currentUserName}` : snapshot.meta.name}
            </h1>
            <p className="mt-1.5 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-[#64748b]">
              <span>
                {isPersonalTasks
                  ? `手里 ${focusTasks.length} 项待推进`
                  : `全项目进行中 ${focusTasks.length} 项（已完成 ${doneCount}/${totalTasks}）`}
              </span>
              <span className="text-[#cbd5e1]">·</span>
              <span className={relevantConflicts.length > 0 ? 'font-medium text-[#d97706]' : 'text-[#059669]'}>
                {myConflictCount > 0
                  ? `${myConflictCount} 处路径与队友重叠`
                  : relevantConflicts.length > 0
                  ? `项目存在 ${relevantConflicts.length} 处热点重叠`
                  : '无代码路径碰撞'}
              </span>
              {unreadLetters.length > 0 && (
                <>
                  <span className="text-[#cbd5e1]">·</span>
                  <span className="font-medium text-[#3f76ff]">{unreadLetters.length} 封未读对齐信</span>
                </>
              )}
            </p>
          </div>

          <div className="flex items-center gap-2">
            {currentUserName && onOpenMcp && (
              <button
                type="button"
                onClick={onOpenMcp}
                className="inline-flex items-center gap-1.5 rounded-full border border-[#e2e8f0] bg-white/90 px-3.5 py-1.5 text-xs font-medium text-[#475569] shadow-2xs backdrop-blur transition hover:border-[#3f76ff] hover:text-[#3f76ff]"
              >
                <Plug className="h-3.5 w-3.5" />
                <span>接入本机 AI</span>
              </button>
            )}
            <button
              type="button"
              data-testid="btn-open-entity-graph"
              onClick={() => onEnterView({ kind: 'graph' })}
              className="inline-flex items-center gap-1.5 rounded-full border border-[#e2e8f0] bg-white/90 px-3.5 py-1.5 text-xs font-medium text-[#0f172a] shadow-2xs backdrop-blur transition hover:border-[#0f172a]"
            >
              <Network className="h-3.5 w-3.5 text-[#3f76ff]" />
              <span>底层关系网</span>
              <ArrowUpRight className="h-3 w-3 text-[#94a3b8]" />
            </button>
          </div>
        </header>

        {/* Airy Asymmetric Floating Sheets (Pure Swan Song, Zero Admin Tables!) */}
        <div className="grid grid-cols-1 gap-6 lg:grid-cols-[1.22fr_0.92fr]">
          {/* LEFT: My Active Floating Task Cards */}
          <section className="space-y-3">
            <div className="flex items-center justify-between px-1">
              <span className="text-xs font-semibold text-[#0f172a]">
                {isPersonalTasks ? '我手里的任务' : '当前活跃任务'}
              </span>
              <button
                type="button"
                onClick={() => onEnterView({ kind: 'tasks' })}
                className="inline-flex items-center gap-1 text-[11px] font-medium text-[#64748b] transition hover:text-[#0f172a]"
              >
                <span>全部任务 ({totalTasks})</span>
                <ArrowRight className="h-3 w-3" />
              </button>
            </div>

            <div className="space-y-3">
              {focusTasks.map((task) => {
                const domain = domainMap.get(task.domain_id);
                const action = currentUserName ? nextActionStatus(task.status) : null;
                const hasConflict = (snapshot.conflicts || []).some(
                  (c) => c.taskA === task.id || c.taskB === task.id
                );

                return (
                  <div
                    key={task.id}
                    role="button"
                    tabIndex={0}
                    data-testid={`focus-task-card-${task.id}`}
                    onClick={() => onEnterView({ kind: 'task', taskId: task.id })}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter' || e.key === ' ') {
                        e.preventDefault();
                        onEnterView({ kind: 'task', taskId: task.id });
                      }
                    }}
                    className={`spatial-card-swan group cursor-pointer rounded-2xl px-5 py-4 transition-all duration-200 hover:-translate-y-0.5 hover:border-[#cbd5e1] ${
                      hasConflict ? 'border-[#fde68a]' : ''
                    }`}
                  >
                    <div className="flex items-start justify-between gap-3">
                      <div className="flex min-w-0 items-start gap-2.5">
                        <span className="mt-0.5 shrink-0">
                          <PlaneStatusIcon status={task.status} className="h-4 w-4" />
                        </span>
                        <div className="min-w-0">
                          <div className="flex flex-wrap items-center gap-2">
                            <span className="font-studio-mono text-[11px] font-semibold text-[#64748b]">
                              {task.id}
                            </span>
                            {domain && (
                              <span className="rounded-full bg-[#f8fafc] px-2 py-0.5 text-[10px] text-[#64748b]">
                                {domain.name}
                              </span>
                            )}
                            {hasConflict && (
                              <span className="inline-flex items-center gap-1 rounded-full bg-[#fffbeb] px-2 py-0.5 text-[10px] font-medium text-[#b45309]">
                                <AlertTriangle className="h-2.5 w-2.5" />
                                路径重叠
                              </span>
                            )}
                          </div>
                          <div className="mt-1 text-[13.5px] font-semibold leading-snug text-[#0f172a]">
                            {task.handwritten_summary}
                          </div>
                        </div>
                      </div>

                      {action && onQuickUpdateTaskStatus && (
                        <button
                          type="button"
                          disabled={updatingTaskId === task.id}
                          onClick={(e) => void handleQuickAdvance(e, task, action.next)}
                          className="shrink-0 rounded-full border border-[#e2e8f0] bg-white px-3 py-1 text-[11px] font-medium text-[#334155] transition hover:border-[#0f172a] hover:bg-[#0f172a] hover:text-white disabled:opacity-45"
                        >
                          {updatingTaskId === task.id ? (
                            <Loader2 className="h-3 w-3 animate-spin" />
                          ) : (
                            action.label
                          )}
                        </button>
                      )}
                    </div>

                    <div className="mt-3 flex flex-wrap items-center justify-between gap-2 border-t border-[#f8fafc] pt-2.5 text-[11px] text-[#94a3b8]">
                      <span className="font-studio-mono truncate">
                        {task.owned_paths?.length
                          ? task.owned_paths.slice(0, 2).join(' · ')
                          : '未限定独占路径'}
                      </span>
                      <span className="shrink-0 text-[#64748b]">{task.assignee}</span>
                    </div>
                  </div>
                );
              })}

              {focusTasks.length === 0 && (
                <div className="spatial-card-swan flex flex-col items-center justify-center gap-2 rounded-2xl py-14 text-center text-xs text-[#94a3b8]">
                  <Sparkles className="h-4 w-4 text-[#cbd5e1]" />
                  <span>当前暂无待推进任务，可在底部指令框让 Moot 拆解工作项</span>
                </div>
              )}
            </div>
          </section>

          {/* RIGHT: Collisions + Mailbox + PR E2E Gate */}
          <div className="space-y-6">
            {/* 1. Nearby Collisions & Unread Mailbox */}
            <section className="spatial-card-swan rounded-2xl p-5 space-y-4">
              <div className="flex items-center justify-between">
                <span className="text-xs font-semibold text-[#0f172a]">身边的碰撞与对齐</span>
                <button
                  type="button"
                  onClick={() => onEnterView({ kind: 'mailbox' })}
                  className="inline-flex items-center gap-1 text-[11px] font-medium text-[#64748b] hover:text-[#0f172a]"
                >
                  <Inbox className="h-3 w-3" />
                  <span>信箱与契约</span>
                </button>
              </div>

              {/* Path Conflicts */}
              {relevantConflicts.length > 0 ? (
                <div className="space-y-2">
                  {relevantConflicts.map((c) => (
                    <button
                      key={c.id}
                      type="button"
                      onClick={() => onEnterView({ kind: 'task', taskId: c.taskA })}
                      className="w-full rounded-xl border border-[#fde68a]/80 bg-[#fffbeb]/55 px-3.5 py-2.5 text-left transition hover:border-[#f59e0b]"
                    >
                      <div className="flex items-center justify-between gap-2 text-[11.5px] font-medium text-[#92400e]">
                        <span className="inline-flex items-center gap-1.5">
                          <AlertTriangle className="h-3 w-3 shrink-0 text-[#d97706]" />
                          <span className="font-studio-mono">
                            {c.taskA} ({c.assigneeA}) ↔ {c.taskB} ({c.assigneeB})
                          </span>
                        </span>
                      </div>
                      <div className="mt-1 truncate font-studio-mono text-[10.5px] text-[#b45309]/90">
                        重叠路径：{c.overlappingPaths.join(', ')}
                      </div>
                    </button>
                  ))}
                </div>
              ) : (
                <div className="flex items-center gap-2 rounded-xl border border-[#ecfdf5] bg-[#f0fdf4]/60 px-3.5 py-2.5 text-xs text-[#047857]">
                  <CheckCircle2 className="h-3.5 w-3.5 shrink-0 text-[#10b981]" />
                  <span>当前无热点代码路径冲突，可安全并行开发</span>
                </div>
              )}

              {/* Recent / Unread Mailbox */}
              {recentLetters.length > 0 && (
                <div className="space-y-1.5 border-t border-[#f1f5f9] pt-3">
                  {recentLetters.map((m) => (
                    <button
                      key={m.id}
                      type="button"
                      onClick={() => onEnterView({ kind: 'mailbox' })}
                      className="flex w-full items-start justify-between gap-2 rounded-xl px-2.5 py-2 text-left transition hover:bg-[#f8fafc]"
                    >
                      <div className="min-w-0">
                        <div className="truncate text-xs font-medium text-[#0f172a]">{m.title}</div>
                        <div className="mt-0.5 truncate text-[11px] text-[#64748b]">{m.summary}</div>
                      </div>
                      <span className="shrink-0 text-[10px] text-[#94a3b8]">{m.from}</span>
                    </button>
                  ))}
                </div>
              )}
            </section>

            {/* 2. Code Delivery & Live E2E Gate Pulse */}
            {bbNode && (
              <section className="spatial-card-swan rounded-2xl p-5 space-y-3.5">
                <div className="flex items-center justify-between">
                  <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-[#0f172a]">
                    <GitBranch className="h-3.5 w-3.5 text-[#0891b2]" />
                    <span>代码交付与 E2E 门禁</span>
                  </span>
                  <button
                    type="button"
                    onClick={() => onEnterView({ kind: 'bitbucket', nodeId: bbNode.id })}
                    className="inline-flex items-center gap-1 text-[11px] font-medium text-[#64748b] hover:text-[#0f172a]"
                  >
                    <span>全部 PR</span>
                    <ArrowRight className="h-3 w-3" />
                  </button>
                </div>

                {focusPrs.length > 0 ? (
                  <div className="space-y-2">
                    {focusPrs.map((pr) => {
                      const ev = evalByPr[pr.id];
                      const evRunning =
                        ev?.status === 'queued' ||
                        ev?.status === 'merging' ||
                        ev?.status === 'preparing' ||
                        ev?.status === 'running';
                      const passed = ev?.summary?.passed ?? 0;
                      const total = ev?.summary?.total ?? (ev?.cases?.length || 0);

                      return (
                        <button
                          key={pr.id}
                          type="button"
                          onClick={() =>
                            onEnterView({
                              kind: 'bitbucket_eval',
                              nodeId: bbNode.id,
                              prId: pr.id,
                              runId: ev?.id,
                            })
                          }
                          className="flex w-full items-center justify-between gap-3 rounded-xl border border-[#eef2f6] bg-[#fafbfc]/70 px-3.5 py-2.5 text-left transition hover:border-[#cbd5e1] hover:bg-white"
                        >
                          <div className="min-w-0 flex-1">
                            <div className="flex items-center gap-1.5">
                              <span
                                className={`h-1.5 w-1.5 shrink-0 rounded-full ${
                                  String(pr.state).toUpperCase() === 'OPEN'
                                    ? 'bg-[#06b6d4]'
                                    : 'bg-[#8b5cf6]'
                                }`}
                              />
                              <span className="font-studio-mono text-[10.5px] font-semibold text-[#64748b]">
                                #{pr.id}
                              </span>
                              <span className="truncate text-xs font-medium text-[#0f172a]">
                                {pr.title}
                              </span>
                            </div>
                          </div>

                          <span
                            className={`inline-flex shrink-0 items-center gap-1 rounded-full px-2 py-0.5 font-studio-mono text-[10px] font-medium ${
                              evRunning
                                ? 'bg-[#eff6ff] text-[#2563eb]'
                                : ev?.status === 'passed'
                                ? 'bg-[#ecfdf5] text-[#047857]'
                                : ev?.status === 'failed' || ev?.status === 'error'
                                ? 'bg-[#fff1f2] text-[#be123c]'
                                : 'bg-[#f1f5f9] text-[#64748b]'
                            }`}
                          >
                            {evRunning ? (
                              <Loader2 className="h-2.5 w-2.5 animate-spin" />
                            ) : ev?.status === 'passed' ? (
                              <CheckCircle2 className="h-2.5 w-2.5" />
                            ) : ev?.status === 'failed' || ev?.status === 'error' ? (
                              <XCircle className="h-2.5 w-2.5" />
                            ) : (
                              <FlaskConical className="h-2.5 w-2.5" />
                            )}
                            {evRunning
                              ? '评测中'
                              : ev?.status === 'passed'
                              ? `${passed}/${total}`
                              : ev?.status === 'failed'
                              ? '拦截'
                              : '未测'}
                          </span>
                        </button>
                      );
                    })}
                  </div>
                ) : (
                  <div className="py-5 text-center text-xs text-[#94a3b8]">
                    进入「交付」绑定 Bitbucket 仓库后，此处自动显示 PR 与 E2E 门禁状态
                  </div>
                )}
              </section>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
