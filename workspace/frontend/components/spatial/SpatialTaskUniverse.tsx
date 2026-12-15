'use client';

import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  ArrowUpRight,
  Download,
  Layers,
  Loader2,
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
import { PLANE_STATUS_META, PlaneStatusIcon } from '../studio/PlaneStatusIcon';

interface SpatialTaskUniverseProps {
  slug: string;
  tasks: TaskMemo[];
  domains: ArchitectureDomain[];
  conflicts: ScopeConflict[];
  currentUserName: string;
  spotlightMe: boolean;
  selectedTaskId: string | null;
  workingTasks: boolean;
  workingEntityIds: Set<string>;
  updatedEntityIds: Set<string>;
  fitSignal: number;
  onSelectTask: (taskId: string | null) => void;
  onEnterTask: (taskId: string) => void;
}

const CARD_W = 264;
const CARD_H = 138;
const CLUSTER_GAP_X = 324;
const CARD_GAP_Y = 162;

const STATUS_ORDER: TaskStatus[] = ['ready', 'in_progress', 'review_or_blocked', 'backlog', 'done'];

const ARRANGE_PILLS: Array<{ id: ArrangeMode; label: string }> = [
  { id: 'status', label: '按状态分布' },
  { id: 'domain', label: '按架构域' },
  { id: 'assignee', label: '按负责人' },
  { id: 'wave', label: '按依赖波次' },
];

const AVATAR_TONES = ['#3f76ff', '#16a34a', '#d97706', '#7c3aed', '#0891b2', '#e11d48'];

function avatarTone(name: string): string {
  let h = 0;
  for (let i = 0; i < name.length; i++) h = (h * 31 + name.charCodeAt(i)) % 997;
  return AVATAR_TONES[h % AVATAR_TONES.length];
}

interface PositionedCard {
  task: TaskMemo;
  x: number;
  y: number;
}

interface FloatingCluster {
  key: string;
  title: string;
  status?: TaskStatus;
  x: number;
  cards: PositionedCard[];
}

export function SpatialTaskUniverse({
  slug,
  tasks,
  domains,
  conflicts,
  currentUserName,
  spotlightMe,
  selectedTaskId,
  workingTasks,
  workingEntityIds,
  updatedEntityIds,
  fitSignal,
  onSelectTask,
  onEnterTask,
}: SpatialTaskUniverseProps) {
  const containerRef = useRef<HTMLDivElement>(null);
  const [arrangeMode, setArrangeMode] = useState<ArrangeMode>('status');
  const [zoom, setZoom] = useState(0.92);
  const [pan, setPan] = useState({ x: 56, y: 100 });
  const [dragging, setDragging] = useState(false);
  const dragStart = useRef({ x: 0, y: 0, panX: 0, panY: 0 });
  const [hoveredTaskId, setHoveredTaskId] = useState<string | null>(null);

  const domainMap = useMemo(() => new Map(domains.map((d) => [d.id, d])), [domains]);

  const conflictTaskIds = useMemo(() => {
    const set = new Set<string>();
    for (const c of conflicts) {
      set.add(c.taskA);
      set.add(c.taskB);
    }
    return set;
  }, [conflicts]);

  const { clusters, cardMap, totalW, totalH } = useMemo(() => {
    const groups: Array<{ key: string; title: string; status?: TaskStatus; items: TaskMemo[] }> = [];

    if (arrangeMode === 'status') {
      for (const st of STATUS_ORDER) {
        const items = tasks.filter((t) => t.status === st);
        if (items.length === 0 && (st === 'review_or_blocked' || st === 'done')) continue;
        groups.push({ key: st, title: PLANE_STATUS_META[st].shortLabel, status: st, items });
      }
    } else if (arrangeMode === 'domain') {
      for (const d of domains) {
        const items = tasks.filter((t) => t.domain_id === d.id);
        if (items.length) groups.push({ key: d.id, title: d.name, items });
      }
      const unmapped = tasks.filter((t) => !domainMap.has(t.domain_id));
      if (unmapped.length) groups.push({ key: 'other', title: '未归属域', items: unmapped });
    } else if (arrangeMode === 'assignee') {
      const names = Array.from(new Set(tasks.map((t) => t.assignee || '待分配')));
      for (const name of names) {
        groups.push({ key: name, title: name, items: tasks.filter((t) => (t.assignee || '待分配') === name) });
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
      // Gentle organic stagger so it feels like floating spatial cards, never a rigid table
      const colOffsetY = colIdx % 2 === 1 ? 18 : 0;
      const cards: PositionedCard[] = g.items.map((task, rowIdx) => {
        const card = { task, x, y: 42 + colOffsetY + rowIdx * CARD_GAP_Y };
        posMap.set(task.id, card);
        return card;
      });
      maxRows = Math.max(maxRows, g.items.length);
      built.push({ key: g.key, title: g.title, status: g.status, x, cards });
    });

    const w = Math.max(built.length * CLUSTER_GAP_X - 48, 320);
    const h = 72 + maxRows * CARD_GAP_Y;
    return { clusters: built, cardMap: posMap, totalW: w, totalH: h };
  }, [tasks, domains, domainMap, arrangeMode]);

  const computeAutoFit = () => {
    const el = containerRef.current;
    if (!el) return;
    const vw = el.clientWidth;
    const vh = el.clientHeight;
    const availW = Math.max(vw - 96, 620);
    const availH = Math.max(vh - 210, 340);
    const scale = Math.min(availW / totalW, availH / totalH, 1.0);
    const clamped = Math.max(0.58, Number(scale.toFixed(3)));
    const offsetX = Math.max(40, Math.round((vw - totalW * clamped) / 2));
    const offsetY = Math.max(82, Math.round(78 + (availH - totalH * clamped) / 2));
    setZoom(clamped);
    setPan({ x: offsetX, y: offsetY });
  };

  useEffect(() => {
    computeAutoFit();
  }, [arrangeMode, fitSignal, clusters.length]);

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
          path = `M ${x1} ${y1} C ${x1 + 42} ${y1}, ${x2 + 42} ${y2}, ${x2} ${y2}`;
        } else {
          const forward = dst.x > src.x;
          const x1 = forward ? src.x + CARD_W : src.x;
          const y1 = src.y + CARD_H / 2;
          const x2 = forward ? dst.x : dst.x + CARD_W;
          const y2 = dst.y + CARD_H / 2;
          const dx = Math.abs(x2 - x1);
          const ctrl = Math.min(dx * 0.48, 120);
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

  const handleMouseDown = (e: React.MouseEvent<HTMLDivElement>) => {
    if ((e.target as HTMLElement).closest('[data-spatial-interactive="true"]')) return;
    onSelectTask(null);
    setDragging(true);
    dragStart.current = { x: e.clientX, y: e.clientY, panX: pan.x, panY: pan.y };
  };

  const handleMouseMove = (e: React.MouseEvent<HTMLDivElement>) => {
    if (!dragging) return;
    setPan({
      x: dragStart.current.panX + (e.clientX - dragStart.current.x),
      y: dragStart.current.panY + (e.clientY - dragStart.current.y),
    });
  };

  const handleMouseUp = () => setDragging(false);

  const handleWheel = (e: React.WheelEvent<HTMLDivElement>) => {
    if (e.ctrlKey || e.metaKey) {
      e.preventDefault();
      const factor = e.deltaY < 0 ? 1.07 : 0.93;
      setZoom((z) => Math.max(0.45, Math.min(1.45, Number((z * factor).toFixed(3)))));
    }
  };

  return (
    <div
      ref={containerRef}
      onMouseDown={handleMouseDown}
      onMouseMove={handleMouseMove}
      onMouseUp={handleMouseUp}
      onMouseLeave={handleMouseUp}
      onWheel={handleWheel}
      className={`spatial-universe relative h-full w-full overflow-hidden select-none ${
        dragging ? 'cursor-grabbing' : 'cursor-grab'
      }`}
    >
      {/* Floating Top-Center Spatial Cluster Switcher */}
      <div
        data-spatial-interactive="true"
        className="absolute left-1/2 top-4 z-20 flex -translate-x-1/2 items-center gap-1 rounded-full border border-[#e2e8f0] bg-white/90 p-1 shadow-xs backdrop-blur-md"
      >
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

      {/* Infinite Floating Space */}
      <div
        className="absolute inset-0 origin-top-left"
        style={{ transform: `translate(${pan.x}px, ${pan.y}px) scale(${zoom})` }}
      >
        {/* Animated SVG Dependency Lines between Floating Cards */}
        <svg className="pointer-events-none absolute inset-0 z-10 h-[1800px] w-[2800px] overflow-visible">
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
            return (
              <g key={arc.id}>
                <path
                  d={arc.path}
                  fill="none"
                  stroke={highlighted ? '#3f76ff' : '#cbd5e1'}
                  strokeWidth={highlighted ? 2 : 1.3}
                  strokeDasharray={highlighted ? '6 5' : '4 5'}
                  strokeOpacity={highlighted ? 0.92 : 0.6}
                  markerEnd={highlighted ? 'url(#task-dep-arrow)' : 'url(#task-dep-arrow-muted)'}
                  className={highlighted ? 'spatial-flow-dash-fast' : undefined}
                />
                {highlighted && (
                  <circle r="3" fill="#3f76ff">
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
              className="pointer-events-none absolute z-20 flex items-center gap-2"
            >
              {cluster.status ? (
                <PlaneStatusIcon status={cluster.status} className="h-3.5 w-3.5" />
              ) : (
                <Layers className="h-3.5 w-3.5 text-[#3f76ff]" />
              )}
              <span className="text-xs font-semibold tracking-tight text-[#334155]">
                {cluster.title}
              </span>
              <span className="font-studio-mono rounded-full bg-white/90 px-2 py-0.5 text-[10.5px] text-[#64748b] ring-1 ring-[#e2e8f0]">
                {cluster.cards.length}
              </span>
            </div>

            {/* Individual Floating Task Cards */}
            {cluster.cards.map(({ task, x, y }) => {
              const domain = domainMap.get(task.domain_id);
              const isMine = task.assignee.toLowerCase() === currentUserName.toLowerCase();
              const dimmed = spotlightMe && !isMine;
              const hasConflict = conflictTaskIds.has(task.id);
              const isSelected = selectedTaskId === task.id;
              const isUpdated = updatedEntityIds.has(task.id);
              const hasSpecificWorkingTasks = tasks.some((item) => workingEntityIds.has(item.id));
              const isWorkingThis =
                workingEntityIds.has(task.id) || (workingTasks && !hasSpecificWorkingTasks && isSelected);
              const statusMeta = PLANE_STATUS_META[task.status];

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
                  style={{ left: x, top: y, width: CARD_W, minHeight: CARD_H }}
                  className={`spatial-card group absolute z-20 flex cursor-pointer flex-col justify-between rounded-2xl p-4 text-left ${
                    dimmed ? 'opacity-30' : ''
                  } ${
                    isWorkingThis
                      ? 'spatial-node-working'
                      : isUpdated
                      ? 'spatial-node-updated'
                      : isSelected
                      ? 'ring-2 ring-[#3f76ff] ring-offset-2 ring-offset-[#f7f8fc] border-[#3f76ff]'
                      : ''
                  }`}
                >
                  {/* Top Row: ID + Status + Live/Conflict indicator + quick actions */}
                  <div>
                    <div className="flex items-center justify-between gap-2">
                      <div className="flex items-center gap-1.5">
                        <PlaneStatusIcon status={task.status} className="h-3.5 w-3.5 shrink-0" />
                        <span className="font-studio-mono text-[11px] font-semibold text-[#64748b]">
                          {task.id}
                        </span>
                        {hasConflict && (
                          <span className="inline-flex items-center gap-0.5 rounded-full bg-[#fef2f2] px-1.5 py-0.5 text-[10px] font-medium text-[#dc2626]">
                            <AlertTriangle className="h-2.5 w-2.5" />
                            边界重叠
                          </span>
                        )}
                        {isWorkingThis && (
                          <Loader2 className="h-3 w-3 animate-spin text-[#3f76ff]" />
                        )}
                        {isUpdated && !isWorkingThis && (
                          <span className="inline-flex items-center gap-0.5 rounded-full bg-[#dcfce7] px-1.5 py-0.5 text-[9.5px] font-medium text-[#15803d]">
                            <Sparkles className="h-2.5 w-2.5" />
                            已更新
                          </span>
                        )}
                      </div>

                      <div className="flex items-center gap-1 opacity-0 transition group-hover:opacity-100">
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
                          title="双击或点击进入此任务"
                          className="rounded-md p-1 text-[#3f76ff] hover:bg-[#eff4ff]"
                        >
                          <ArrowUpRight className="h-3.5 w-3.5" />
                        </button>
                      </div>
                    </div>

                    <h3 className="mt-2 line-clamp-2 text-[13.5px] font-semibold leading-snug text-[#0f172a]">
                      {task.handwritten_summary}
                    </h3>
                  </div>

                  {/* Bottom Metadata Row */}
                  <div className="mt-3 flex items-center justify-between gap-2 border-t border-[#f1f5f9] pt-2.5">
                    <div className="flex min-w-0 items-center gap-1.5">
                      <span
                        className="shrink-0 rounded-md px-1.5 py-0.5 text-[10px] font-medium"
                        style={{
                          backgroundColor: statusMeta.bg,
                          color: statusMeta.color,
                        }}
                      >
                        {statusMeta.shortLabel}
                      </span>
                      {domain && (
                        <span className="truncate rounded-md bg-[#f8fafc] px-1.5 py-0.5 text-[10px] text-[#64748b]">
                          {domain.name}
                        </span>
                      )}
                    </div>

                    <div className="flex shrink-0 items-center gap-1.5">
                      <span className="font-studio-mono text-[10px] text-[#94a3b8]">W{task.wave}</span>
                      <span
                        className="inline-flex h-5 w-5 items-center justify-center rounded-full text-[10px] font-semibold text-white"
                        style={{ backgroundColor: avatarTone(task.assignee) }}
                        title={task.assignee}
                      >
                        {task.assignee.slice(0, 1).toUpperCase()}
                      </span>
                    </div>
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
