'use client';

import React, { useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  ArrowUpRight,
  ChevronDown,
  Download,
  Layers,
  Loader2,
  Sparkles,
} from 'lucide-react';
import type {
  ArchitectureDomain,
  ArrangeMode,
  ProjectMember,
  ScopeConflict,
  TaskMemo,
  TaskStatus,
} from '@/lib/moot-studio-types';
import { studioApi } from '@/lib/moot-studio-api';
import { PLANE_STATUS_META, PlaneStatusIcon } from '../studio/PlaneStatusIcon';
import { useStageViewport } from './useStageViewport';

interface SpatialTaskUniverseProps {
  slug: string;
  tasks: TaskMemo[];
  domains: ArchitectureDomain[];
  members?: ProjectMember[];
  conflicts: ScopeConflict[];
  currentUserName: string;
  spotlightMe: boolean;
  selectedTaskId: string | null;
  workingTasks: boolean;
  workingEntityIds: Set<string>;
  updatedEntityIds: Set<string>;
  fitSignal: number;
  onViewportModifiedChange?: (modified: boolean) => void;
  onSelectTask: (taskId: string | null) => void;
  onEnterTask: (taskId: string) => void;
  onQuickUpdateTaskStatus?: (taskId: string, status: TaskStatus) => Promise<void>;
}

const CARD_W = 274;
const CARD_H = 152;
const CLUSTER_GAP_X = 332;
const CARD_GAP_Y = 174;

const STATUS_ORDER: TaskStatus[] = ['ready', 'in_progress', 'review_or_blocked', 'backlog', 'done'];

const ARRANGE_PILLS: Array<{ id: ArrangeMode; label: string }> = [
  { id: 'assignee', label: '按负责人' },
  { id: 'status', label: '按状态分布' },
  { id: 'domain', label: '按架构域' },
  { id: 'wave', label: '按依赖波次' },
];

const AVATAR_TONES = ['#3f76ff', '#16a34a', '#d97706', '#7c3aed', '#0891b2', '#e11d48'];

function avatarTone(name: string): string {
  let h = 0;
  for (let i = 0; i < name.length; i++) h = (h * 31 + name.charCodeAt(i)) % 997;
  return AVATAR_TONES[h % AVATAR_TONES.length];
}

function shortMemberName(name: string): string {
  const clean = name.replace(/[（(][^）)]*[）)]/g, '').trim();
  return clean || name.trim();
}

interface PositionedCard {
  task: TaskMemo;
  x: number;
  y: number;
}

interface FloatingCluster {
  key: string;
  title: string;
  subtitle?: string;
  avatarColor?: string;
  doneCount: number;
  status?: TaskStatus;
  x: number;
  cards: PositionedCard[];
}

export function SpatialTaskUniverse({
  slug,
  tasks,
  domains,
  members = [],
  conflicts,
  currentUserName,
  spotlightMe,
  selectedTaskId,
  workingTasks,
  workingEntityIds,
  updatedEntityIds,
  fitSignal,
  onViewportModifiedChange,
  onSelectTask,
  onEnterTask,
  onQuickUpdateTaskStatus,
}: SpatialTaskUniverseProps) {
  const containerRef = useRef<HTMLDivElement>(null);
  const [arrangeMode, setArrangeMode] = useState<ArrangeMode>('assignee');
  const [hoveredTaskId, setHoveredTaskId] = useState<string | null>(null);
  const [statusMenuTaskId, setStatusMenuTaskId] = useState<string | null>(null);
  const [updatingTaskId, setUpdatingTaskId] = useState<string | null>(null);

  const domainMap = useMemo(() => new Map(domains.map((d) => [d.id, d])), [domains]);
  const memberMap = useMemo(() => {
    const map = new Map<string, ProjectMember>();
    for (const m of members) {
      map.set(m.name, m);
      map.set(shortMemberName(m.name), m);
    }
    return map;
  }, [members]);

  const conflictTaskIds = useMemo(() => {
    const set = new Set<string>();
    for (const c of conflicts) {
      set.add(c.taskA);
      set.add(c.taskB);
    }
    return set;
  }, [conflicts]);

  const { clusters, cardMap, totalW, totalH } = useMemo(() => {
    const groups: Array<{
      key: string;
      title: string;
      subtitle?: string;
      avatarColor?: string;
      status?: TaskStatus;
      items: TaskMemo[];
    }> = [];

    if (arrangeMode === 'status') {
      for (const st of STATUS_ORDER) {
        const items = tasks.filter((t) => t.status === st);
        if (items.length === 0 && (st === 'review_or_blocked' || st === 'done')) continue;
        groups.push({ key: st, title: PLANE_STATUS_META[st].shortLabel, status: st, items });
      }
    } else if (arrangeMode === 'domain') {
      for (const d of domains) {
        const items = tasks.filter((t) => t.domain_id === d.id);
        if (items.length) {
          groups.push({
            key: d.id,
            title: d.name,
            subtitle: shortMemberName(d.owner),
            items,
          });
        }
      }
      const unmapped = tasks.filter((t) => !domainMap.has(t.domain_id));
      if (unmapped.length) groups.push({ key: 'other', title: '未归属域', items: unmapped });
    } else if (arrangeMode === 'assignee') {
      const names = Array.from(new Set(tasks.map((t) => t.assignee || '待认领')));
      // Sort assignees by active task count desc, then total tasks desc (unassigned last)
      names.sort((a, b) => {
        if (a === '待认领') return 1;
        if (b === '待认领') return -1;
        const aTasks = tasks.filter((t) => (t.assignee || '待认领') === a);
        const bTasks = tasks.filter((t) => (t.assignee || '待认领') === b);
        const aActive = aTasks.filter(
          (t) => t.status === 'in_progress' || t.status === 'review_or_blocked'
        ).length;
        const bActive = bTasks.filter(
          (t) => t.status === 'in_progress' || t.status === 'review_or_blocked'
        ).length;
        return bActive - aActive || bTasks.length - aTasks.length || a.localeCompare(b);
      });
      for (const name of names) {
        const mem = memberMap.get(name) || memberMap.get(shortMemberName(name));
        const items = tasks
          .filter((t) => (t.assignee || '待认领') === name)
          .sort((a, b) => {
            const rank = (s: TaskStatus) =>
              s === 'in_progress'
                ? 0
                : s === 'review_or_blocked'
                ? 1
                : s === 'ready'
                ? 2
                : s === 'backlog'
                ? 3
                : 4;
            return rank(a.status) - rank(b.status) || a.wave - b.wave || a.id.localeCompare(b.id);
          });
        groups.push({
          key: name,
          title: name,
          subtitle: mem?.role,
          avatarColor: mem?.avatarColor || avatarTone(name),
          items,
        });
      }
    } else {
      const waves = Array.from(new Set(tasks.map((t) => t.wave))).sort((a, b) => a - b);
      for (const w of waves) {
        groups.push({ key: `wave-${w}`, title: `Wave ${w}`, items: tasks.filter((t) => t.wave === w) });
      }
    }

    const built: FloatingCluster[] = [];
    const posMap = new Map<string, PositionedCard>();
    let maxRows = 1;

    groups.forEach((g, colIdx) => {
      const x = colIdx * CLUSTER_GAP_X;
      const headerOffset = g.subtitle ? 58 : 44;
      const cards: PositionedCard[] = g.items.map((task, rowIdx) => {
        const card = { task, x, y: headerOffset + rowIdx * CARD_GAP_Y };
        posMap.set(task.id, card);
        return card;
      });
      maxRows = Math.max(maxRows, g.items.length);
      built.push({
        key: g.key,
        title: g.title,
        subtitle: g.subtitle,
        avatarColor: g.avatarColor,
        doneCount: g.items.filter((t) => t.status === 'done').length,
        status: g.status,
        x,
        cards,
      });
    });

    const w = Math.max(built.length * CLUSTER_GAP_X - 48, 340);
    const h = 80 + maxRows * CARD_GAP_Y;
    return { clusters: built, cardMap: posMap, totalW: w, totalH: h };
  }, [tasks, domains, domainMap, memberMap, arrangeMode]);

  const {
    zoom,
    pan,
    dragging,
    handleStageMouseDown,
    handleStageMouseMove,
    handleStageMouseUp,
  } = useStageViewport(
    containerRef,
    () => ({
      minX: 0,
      minY: 0,
      contentW: totalW,
      contentH: totalH,
      padX: 88,
      padTop: 124,
      padBottom: 148,
      minScale: 0.42,
      maxScale: 1.0,
    }),
    [arrangeMode, clusters.length, totalW, totalH],
    fitSignal,
    onViewportModifiedChange
  );

  // Dependency flow arcs between floating cards
  const dependencyArcs = useMemo(() => {
    const arcs: Array<{ id: string; from: string; to: string; path: string }> = [];
    for (const t of tasks) {
      const dst = cardMap.get(t.id);
      if (!dst) continue;
      for (const depId of t.depends_on) {
        const src = cardMap.get(depId);
        if (!src) continue;
        const sameCol = Math.abs(src.x - dst.x) < 10;
        let path: string;
        if (sameCol) {
          const x1 = src.x + CARD_W;
          const y1 = src.y + CARD_H / 2;
          const x2 = dst.x + CARD_W;
          const y2 = dst.y + CARD_H / 2;
          path = `M ${x1} ${y1} C ${x1 + 38} ${y1}, ${x2 + 38} ${y2}, ${x2} ${y2}`;
        } else {
          const forward = dst.x > src.x;
          const x1 = forward ? src.x + CARD_W : src.x;
          const y1 = src.y + CARD_H / 2;
          const x2 = forward ? dst.x : dst.x + CARD_W;
          const y2 = dst.y + CARD_H / 2;
          const dx = Math.abs(x2 - x1);
          const ctrl = Math.min(dx * 0.46, 118);
          path = `M ${x1} ${y1} C ${forward ? x1 + ctrl : x1 - ctrl} ${y1}, ${
            forward ? x2 - ctrl : x2 + ctrl
          } ${y2}, ${x2} ${y2}`;
        }
        arcs.push({ id: `${depId}->${t.id}`, from: depId, to: t.id, path });
      }
    }
    return arcs;
  }, [tasks, cardMap]);

  const activeFocusId = hoveredTaskId || selectedTaskId;
  const denseArcs = dependencyArcs.length > 8;

  const handleQuickStatusPick = async (taskId: string, nextStatus: TaskStatus, curStatus: TaskStatus) => {
    setStatusMenuTaskId(null);
    if (!onQuickUpdateTaskStatus || nextStatus === curStatus) return;
    setUpdatingTaskId(taskId);
    try {
      await onQuickUpdateTaskStatus(taskId, nextStatus);
    } finally {
      setUpdatingTaskId(null);
    }
  };

  return (
    <div
      ref={containerRef}
      onMouseDown={(e) =>
        handleStageMouseDown(e, () => {
          onSelectTask(null);
          setStatusMenuTaskId(null);
        })
      }
      onMouseMove={handleStageMouseMove}
      onMouseUp={handleStageMouseUp}
      onMouseLeave={handleStageMouseUp}
      className={`spatial-universe relative h-full w-full overflow-hidden select-none ${
        dragging ? 'cursor-grabbing' : 'cursor-default'
      }`}
    >
      {/* Floating Sub-Header Spatial Cluster Switcher + Conflict Counter */}
      <div
        data-spatial-interactive="true"
        className="absolute left-1/2 top-[62px] z-20 flex -translate-x-1/2 items-center gap-2"
      >
        <div className="flex items-center gap-1 rounded-full border border-[#e2e8f0] bg-white/92 p-1 shadow-xs backdrop-blur-md">
          {ARRANGE_PILLS.map((opt) => (
            <button
              key={opt.id}
              type="button"
              onClick={() => setArrangeMode(opt.id)}
              className={`rounded-full px-3 py-1 text-[11.5px] font-medium transition ${
                arrangeMode === opt.id
                  ? 'bg-[#3f76ff] text-white shadow-2xs'
                  : 'text-[#64748b] hover:bg-[#f1f5f9] hover:text-[#0f172a]'
              }`}
            >
              {opt.label}
            </button>
          ))}
        </div>

        {conflicts.length > 0 && (
          <div
            title={conflicts.map((c) => c.reason).join('\n')}
            className="inline-flex items-center gap-1.5 rounded-full border border-[#fecaca] bg-[#fef2f2]/95 px-3 py-1.5 text-[11px] font-medium text-[#dc2626] shadow-2xs backdrop-blur-md"
          >
            <AlertTriangle className="h-3 w-3 shrink-0" />
            <span>{conflicts.length} 处路径重叠</span>
          </div>
        )}
      </div>

      {/* Infinite Floating Space */}
      <div
        className="absolute inset-0 origin-top-left"
        style={{ transform: `translate(${pan.x}px, ${pan.y}px) scale(${zoom})` }}
      >
        {/* Calm Animated SVG Dependency Lines between Floating Cards */}
        <svg className="pointer-events-none absolute inset-0 z-10 h-[2200px] w-[3200px] overflow-visible">
          <defs>
            <marker
              id="task-dep-arrow"
              viewBox="0 0 10 10"
              refX="8"
              refY="5"
              markerWidth="5.5"
              markerHeight="5.5"
              orient="auto"
            >
              <path d="M 0 1.2 L 8.5 5 L 0 8.8 z" fill="#3f76ff" />
            </marker>
            <marker
              id="task-dep-arrow-muted"
              viewBox="0 0 10 10"
              refX="8"
              refY="5"
              markerWidth="5.5"
              markerHeight="5.5"
              orient="auto"
            >
              <path d="M 0 1.2 L 8.5 5 L 0 8.8 z" fill="#cbd5e1" />
            </marker>
          </defs>

          {dependencyArcs.map((arc) => {
            const highlighted =
              activeFocusId === arc.from ||
              activeFocusId === arc.to ||
              updatedEntityIds.has(arc.from) ||
              updatedEntityIds.has(arc.to);
            const restingOpacity = denseArcs ? 0.08 : 0.48;
            const opacity = highlighted ? 0.92 : activeFocusId ? 0.04 : restingOpacity;
            return (
              <g key={arc.id} className="spatial-edge-fade" style={{ opacity }}>
                <path
                  d={arc.path}
                  fill="none"
                  stroke={highlighted ? '#3f76ff' : '#cbd5e1'}
                  strokeWidth={highlighted ? 1.9 : 1.2}
                  strokeDasharray={highlighted ? '6 5' : '4 5'}
                  markerEnd={highlighted ? 'url(#task-dep-arrow)' : 'url(#task-dep-arrow-muted)'}
                  className={highlighted ? 'spatial-flow-dash-fast' : undefined}
                />
                {highlighted && (
                  <circle r="2.8" fill="#3f76ff">
                    <animateMotion dur="2s" repeatCount="indefinite" path={arc.path} />
                  </circle>
                )}
              </g>
            );
          })}
        </svg>

        {/* Open Floating Spatial Clusters (Zero Grey Column Boxes!) */}
        {clusters.map((cluster) => (
          <React.Fragment key={cluster.key}>
            {/* Airy Floating Cluster Heading */}
            <div
              style={{ left: cluster.x + 2, top: 0, width: CARD_W }}
              className="pointer-events-none absolute z-20"
            >
              <div className="flex items-center justify-between gap-2">
                <div className="flex min-w-0 items-center gap-2">
                  {cluster.status ? (
                    <PlaneStatusIcon status={cluster.status} className="h-3.5 w-3.5 shrink-0" />
                  ) : cluster.avatarColor ? (
                    <span
                      className="flex h-5 w-5 shrink-0 items-center justify-center rounded-full text-[10px] font-semibold text-white"
                      style={{ backgroundColor: cluster.avatarColor }}
                    >
                      {shortMemberName(cluster.title).slice(0, 1).toUpperCase()}
                    </span>
                  ) : (
                    <Layers className="h-3.5 w-3.5 shrink-0 text-[#3f76ff]" />
                  )}
                  <span className="truncate text-[12.5px] font-semibold tracking-tight text-[#0f172a]">
                    {cluster.title}
                  </span>
                </div>
                <span className="font-studio-mono shrink-0 rounded-full bg-white/92 px-2 py-0.5 text-[10px] text-[#64748b] ring-1 ring-[#e2e8f0] tabular-nums">
                  {arrangeMode === 'status'
                    ? cluster.cards.length
                    : `${cluster.doneCount}/${cluster.cards.length}`}
                </span>
              </div>
              {cluster.subtitle && (
                <div className="mt-0.5 truncate pl-7 text-[10.5px] text-[#94a3b8]">
                  {cluster.subtitle}
                </div>
              )}
            </div>

            {/* Individual Floating Task Cards */}
            {cluster.cards.map(({ task, x, y }) => {
              const domain = domainMap.get(task.domain_id);
              const mem = memberMap.get(task.assignee) || memberMap.get(shortMemberName(task.assignee));
              const isMine =
                task.assignee.toLowerCase() === currentUserName.toLowerCase() ||
                shortMemberName(task.assignee).toLowerCase() ===
                  shortMemberName(currentUserName).toLowerCase();
              const dimmed = spotlightMe && !isMine;
              const hasConflict = conflictTaskIds.has(task.id);
              const isSelected = selectedTaskId === task.id;
              const isUpdated = updatedEntityIds.has(task.id);
              const hasSpecificWorkingTasks = tasks.some((item) => workingEntityIds.has(item.id));
              const isWorkingThis =
                workingEntityIds.has(task.id) ||
                updatingTaskId === task.id ||
                (workingTasks && !hasSpecificWorkingTasks && isSelected);
              const statusMeta = PLANE_STATUS_META[task.status];
              const menuOpen = statusMenuTaskId === task.id;

              return (
                <div
                  key={task.id}
                  role="button"
                  tabIndex={0}
                  data-spatial-interactive="true"
                  data-spatial-task={task.id}
                  data-working={isWorkingThis ? 'true' : 'false'}
                  onMouseEnter={() => setHoveredTaskId(task.id)}
                  onMouseLeave={() => setHoveredTaskId(null)}
                  onClick={() => onSelectTask(task.id)}
                  onDoubleClick={() => onEnterTask(task.id)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') onEnterTask(task.id);
                  }}
                  style={{ left: x, top: y, width: CARD_W, height: CARD_H }}
                  className={`spatial-card group absolute flex cursor-pointer flex-col justify-between rounded-2xl p-4 text-left ${
                    menuOpen ? 'z-40' : 'z-20'
                  } ${dimmed ? 'opacity-30' : ''} ${
                    isWorkingThis
                      ? 'spatial-node-working'
                      : isUpdated
                      ? 'spatial-node-updated'
                      : isSelected
                      ? 'border-[#3f76ff] ring-2 ring-[#3f76ff] ring-offset-2 ring-offset-[#f7f8fc]'
                      : hasConflict
                      ? 'border-[#fca5a5]'
                      : ''
                  }`}
                >
                  {/* Top Row: ID + Conflict/Live Badge + Quick Actions */}
                  <div className="min-w-0">
                    <div className="flex items-center justify-between gap-2">
                      <div className="flex min-w-0 items-center gap-1.5">
                        <PlaneStatusIcon status={task.status} className="h-3.5 w-3.5 shrink-0" />
                        <span className="font-studio-mono shrink-0 text-[11px] font-semibold text-[#64748b]">
                          {task.id}
                        </span>
                        {hasConflict && (
                          <span className="inline-flex shrink-0 items-center gap-0.5 rounded-full bg-[#fef2f2] px-1.5 py-0.5 text-[9.5px] font-medium text-[#dc2626]">
                            <AlertTriangle className="h-2.5 w-2.5" />
                            路径重叠
                          </span>
                        )}
                        {isWorkingThis && (
                          <Loader2 className="h-3 w-3 shrink-0 animate-spin text-[#3f76ff]" />
                        )}
                        {isUpdated && !isWorkingThis && (
                          <span className="inline-flex shrink-0 items-center gap-0.5 rounded-full bg-[#dcfce7] px-1.5 py-0.5 text-[9.5px] font-medium text-[#15803d]">
                            <Sparkles className="h-2.5 w-2.5" />
                            已更新
                          </span>
                        )}
                      </div>

                      <div className="flex shrink-0 items-center gap-1 opacity-0 transition group-hover:opacity-100">
                        <a
                          href={studioApi.taskDownloadUrl(slug, task.id)}
                          download
                          onClick={(e) => e.stopPropagation()}
                          title="下载任务文件 (.md)"
                          className="rounded-md p-1 text-[#64748b] hover:bg-[#f1f5f9] hover:text-[#0f172a]"
                        >
                          <Download className="h-3.5 w-3.5" />
                        </a>
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            onEnterTask(task.id);
                          }}
                          title="进入任务详情"
                          className="rounded-md p-1 text-[#3f76ff] hover:bg-[#eff4ff]"
                        >
                          <ArrowUpRight className="h-3.5 w-3.5" />
                        </button>
                      </div>
                    </div>

                    <h3
                      title={task.handwritten_summary}
                      className="mt-1.5 line-clamp-2 text-[13px] font-semibold leading-snug text-[#0f172a]"
                    >
                      {task.handwritten_summary}
                    </h3>

                    {task.owned_paths[0] && (
                      <div
                        title={task.owned_paths.join(', ')}
                        className="font-studio-mono mt-1.5 truncate text-[10px] text-[#94a3b8]"
                      >
                        {task.owned_paths[0]}
                      </div>
                    )}
                  </div>

                  {/* Bottom Metadata Row: Deterministic Quick Status Switcher + Domain + Wave + Assignee */}
                  <div className="relative flex items-center justify-between gap-2 border-t border-[#f1f5f9] pt-2">
                    <div className="flex min-w-0 items-center gap-1.5">
                      <button
                        type="button"
                        data-task-status-trigger={task.id}
                        disabled={!onQuickUpdateTaskStatus || updatingTaskId === task.id}
                        onClick={(e) => {
                          e.stopPropagation();
                          setStatusMenuTaskId((cur) => (cur === task.id ? null : task.id));
                        }}
                        title={onQuickUpdateTaskStatus ? '点击快捷切换任务状态' : statusMeta.shortLabel}
                        className="inline-flex shrink-0 items-center gap-1 rounded-md px-1.5 py-0.5 text-[10px] font-medium transition hover:ring-1 hover:ring-[#cbd5e1]"
                        style={{
                          backgroundColor: statusMeta.bg,
                          color: statusMeta.color,
                        }}
                      >
                        <span>{statusMeta.shortLabel}</span>
                        {onQuickUpdateTaskStatus && <ChevronDown className="h-2.5 w-2.5 opacity-65" />}
                      </button>

                      {domain && (
                        <span
                          title={domain.name}
                          className="truncate rounded-md bg-[#f8fafc] px-1.5 py-0.5 text-[10px] text-[#64748b]"
                        >
                          {domain.name}
                        </span>
                      )}
                    </div>

                    <div className="flex shrink-0 items-center gap-1.5">
                      <span className="font-studio-mono text-[10px] text-[#94a3b8]">W{task.wave}</span>
                      <span
                        title={task.assignee}
                        className="inline-flex items-center gap-1 rounded-full bg-[#f8fafc] py-0.5 pl-0.5 pr-1.5 text-[10px] font-medium text-[#475569]"
                      >
                        <span
                          className="inline-flex h-4 w-4 shrink-0 items-center justify-center rounded-full text-[8.5px] font-semibold text-white"
                          style={{ backgroundColor: mem?.avatarColor || avatarTone(task.assignee) }}
                        >
                          {shortMemberName(task.assignee).slice(0, 1).toUpperCase()}
                        </span>
                        <span className="max-w-[68px] truncate">
                          {shortMemberName(task.assignee)}
                        </span>
                      </span>
                    </div>

                    {/* Inline Lightweight Deterministic Status Switch Popover */}
                    {menuOpen && onQuickUpdateTaskStatus && (
                      <div
                        onClick={(e) => e.stopPropagation()}
                        className="absolute bottom-[calc(100%+4px)] left-0 z-50 w-[138px] rounded-xl border border-[#e2e8f0] bg-white p-1 shadow-xl"
                      >
                        {STATUS_ORDER.map((st) => {
                          const m = PLANE_STATUS_META[st];
                          const active = st === task.status;
                          return (
                            <button
                              key={st}
                              type="button"
                              onClick={() => void handleQuickStatusPick(task.id, st, task.status)}
                              className={`flex w-full items-center gap-2 rounded-lg px-2 py-1.5 text-left text-[11px] transition ${
                                active
                                  ? 'bg-[#eff4ff] font-semibold text-[#2557d6]'
                                  : 'text-[#334155] hover:bg-[#f8fafc]'
                              }`}
                            >
                              <PlaneStatusIcon status={st} className="h-3 w-3 shrink-0" />
                              <span>{m.shortLabel}</span>
                            </button>
                          );
                        })}
                      </div>
                    )}
                  </div>
                </div>
              );
            })}
          </React.Fragment>
        ))}

        {tasks.length === 0 && (
          <div className="spatial-card rounded-2xl px-8 py-10 text-center">
            <p className="text-sm font-semibold text-[#0f172a]">悬浮任务空间尚无任务卡</p>
            <p className="mt-1 text-xs text-[#64748b]">
              在底部正中输入框告诉 Moot：“按架构领域帮我拆分第一批可并行开发的任务卡”
            </p>
          </div>
        )}
      </div>
    </div>
  );
}
