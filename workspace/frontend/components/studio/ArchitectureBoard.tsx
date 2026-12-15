'use client';

import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  ArrowLeft,
  ArrowRight,
  BookOpen,
  Boxes,
  ChevronRight,
  Code2,
  Compass,
  Loader2,
  Maximize2,
  MessageSquare,
  Minus,
  Plus,
  Send,
  Sparkles,
  X,
} from 'lucide-react';
import type {
  ArchitectureComponent,
  ArchitectureDoc,
  ArchitectureDomain,
  ArchitectureEdge,
  ComponentKind,
  DomainColorToken,
  EdgeKind,
  ScopeConflict,
  TaskMemo,
} from '@/lib/moot-studio-types';
import { PLANE_STATUS_META, PlaneStatusIcon } from './PlaneStatusIcon';

interface ArchitectureBoardProps {
  architecture: ArchitectureDoc;
  tasks: TaskMemo[];
  conflicts: ScopeConflict[];
  focusDomainId?: string | null;
  busy?: boolean;
  activeToolLabel?: string | null;
  onSelectTask: (task: TaskMemo) => void;
  onJumpToPrd: (anchor: string) => void;
  onJumpToContracts: () => void;
  onAskMoot: (prompt: string, focusedEntityId?: string) => void;
  onSendDebugPrompt: (prompt: string, focusedEntityId?: string) => Promise<void>;
}

const DOMAIN_THEME: Record<
  DomainColorToken,
  { accent: string; soft: string; border: string; badge: string }
> = {
  amber: { accent: '#3f76ff', soft: '#eff4ff', border: '#c7d8ff', badge: '#2557d6' },
  sage: { accent: '#16a34a', soft: '#f0fdf4', border: '#bbf7d0', badge: '#15803d' },
  terracotta: { accent: '#d97706', soft: '#fffbeb', border: '#fde68a', badge: '#b45309' },
  slate: { accent: '#6366f1', soft: '#eef2ff', border: '#c7d2fe', badge: '#4338ca' },
  ochre: { accent: '#0891b2', soft: '#ecfeff', border: '#a5f3fc', badge: '#0e7490' },
  linen: { accent: '#71717a', soft: '#f4f4f5', border: '#e4e4e7', badge: '#3f3f46' },
};

const LAYER_LABELS: Record<string, string> = {
  experience: '交互体验域',
  orchestration: '编排网关域',
  domain: '核心业务域',
  foundation: '支撑基础域',
};

const COMPONENT_KIND_STYLE: Record<
  ComponentKind,
  { label: string; accent: string; soft: string; text: string }
> = {
  ui: { label: 'UI 模块', accent: '#3f76ff', soft: '#eff4ff', text: '#2557d6' },
  gateway: { label: '网关 / 入口', accent: '#d97706', soft: '#fffbeb', text: '#b45309' },
  service: { label: '核心服务', accent: '#16a34a', soft: '#f0fdf4', text: '#15803d' },
  worker: { label: '异步 Worker', accent: '#6366f1', soft: '#eef2ff', text: '#4338ca' },
  queue: { label: '事件 / 推送', accent: '#0891b2', soft: '#ecfeff', text: '#0e7490' },
  store: { label: '数据存储', accent: '#7c3aed', soft: '#f5f3ff', text: '#6d28d9' },
  contract: { label: '共享契约', accent: '#52525b', soft: '#f4f4f5', text: '#3f3f46' },
};

const EDGE_STYLE: Record<EdgeKind, { stroke: string; dash?: string; label: string }> = {
  api: { stroke: '#3f76ff', label: 'API 调用' },
  event: { stroke: '#d97706', dash: '6 4', label: '领域事件' },
  data: { stroke: '#16a34a', label: '数据读写' },
  shared: { stroke: '#71717a', dash: '3 4', label: '共享契约' },
};

const NODE_W = 280;
const NODE_H = 168;
const COMP_W = 288;
const COMP_H = 176;

interface RoutedEdge {
  edge: ArchitectureEdge;
  pathD: string;
  labelX: number;
  labelY: number;
}

function routeEdges(
  nodes: Array<{ id: string; position: { x: number; y: number } }>,
  edges: ArchitectureEdge[],
  nodeW: number,
  nodeH: number
): RoutedEdge[] {
  const nodeMap = new Map(nodes.map((n) => [n.id, n]));
  const maxBottom = nodes.reduce((acc, n) => Math.max(acc, n.position.y + nodeH), 0);

  return edges
    .map((edge) => {
      const src = nodeMap.get(edge.from);
      const dst = nodeMap.get(edge.to);
      if (!src || !dst) return null;

      const sx = src.position.x + nodeW / 2;
      const sy = src.position.y + nodeH / 2;
      const tx = dst.position.x + nodeW / 2;
      const ty = dst.position.y + nodeH / 2;
      const dx = tx - sx;
      const dy = ty - sy;

      // Long cross-column return edge: route cleanly underneath the lowest card on the canvas
      if (Math.abs(dx) > nodeW * 1.95) {
        const startX = src.position.x + nodeW / 2;
        const startY = src.position.y + nodeH;
        const endX = dst.position.x + nodeW / 2;
        const endY = dst.position.y + nodeH;
        const apexY = maxBottom + 68;
        const avgEndY = (startY + endY) / 2;
        // Exact cubic bezier control Y so curve(0.5).y === apexY
        const ctrlY = (apexY - 0.25 * avgEndY) / 0.75;
        return {
          edge,
          pathD: `M ${startX} ${startY} C ${startX} ${ctrlY}, ${endX} ${ctrlY}, ${endX} ${endY}`,
          labelX: (startX + endX) / 2,
          labelY: apexY,
        };
      }

      let x1 = sx;
      let y1 = sy;
      let x2 = tx;
      let y2 = ty;

      if (Math.abs(dx) >= Math.abs(dy)) {
        x1 = dx >= 0 ? src.position.x + nodeW : src.position.x;
        x2 = dx >= 0 ? dst.position.x : dst.position.x + nodeW;
        const cx1 = x1 + (x2 - x1) * 0.46;
        const cx2 = x2 - (x2 - x1) * 0.46;
        return {
          edge,
          pathD: `M ${x1} ${y1} C ${cx1} ${y1}, ${cx2} ${y2}, ${x2} ${y2}`,
          labelX: (x1 + x2) / 2,
          labelY: (y1 + y2) / 2,
        };
      }

      y1 = dy >= 0 ? src.position.y + nodeH : src.position.y;
      y2 = dy >= 0 ? dst.position.y : dst.position.y + nodeH;
      const cy1 = y1 + (y2 - y1) * 0.46;
      const cy2 = y2 - (y2 - y1) * 0.46;
      return {
        edge,
        pathD: `M ${x1} ${y1} C ${x1} ${cy1}, ${x2} ${cy2}, ${x2} ${y2}`,
        labelX: (x1 + x2) / 2,
        labelY: (y1 + y2) / 2,
      };
    })
    .filter(Boolean) as RoutedEdge[];
}

export function ArchitectureBoard({
  architecture,
  tasks,
  conflicts,
  focusDomainId,
  busy = false,
  activeToolLabel,
  onSelectTask,
  onJumpToPrd,
  onJumpToContracts,
  onAskMoot,
  onSendDebugPrompt,
}: ArchitectureBoardProps) {
  const [zoom, setZoom] = useState(0.92);
  const [pan, setPan] = useState({ x: 36, y: 88 });
  const [dragging, setDragging] = useState(false);
  const dragStart = useRef({ x: 0, y: 0, panX: 0, panY: 0 });

  // Level-0 selection & Level-1 drill-down state
  const [drillDomainId, setDrillDomainId] = useState<string | null>(null);
  const [selectedDomainId, setSelectedDomainId] = useState<string | null>(focusDomainId || null);
  const [selectedComponentId, setSelectedComponentId] = useState<string | null>(null);
  const [selectedEdgeId, setSelectedEdgeId] = useState<string | null>(null);
  const [hoveredId, setHoveredId] = useState<string | null>(null);

  // Live architecture debugging input right on the canvas
  const [debugInput, setDebugInput] = useState('');
  const [sendingDebug, setSendingDebug] = useState(false);

  useEffect(() => {
    if (focusDomainId) {
      setSelectedDomainId(focusDomainId);
      setSelectedEdgeId(null);
      setDrillDomainId(null);
      setSelectedComponentId(null);
    }
  }, [focusDomainId]);

  const domainMap = useMemo(
    () => new Map(architecture.domains.map((d) => [d.id, d])),
    [architecture.domains]
  );

  const taskMap = useMemo(() => new Map(tasks.map((t) => [t.id, t])), [tasks]);

  const tasksByDomain = useMemo(() => {
    const map = new Map<string, TaskMemo[]>();
    for (const t of tasks) {
      map.set(t.domain_id, [...(map.get(t.domain_id) || []), t]);
    }
    return map;
  }, [tasks]);

  const conflictDomains = useMemo(() => {
    const set = new Set<string>();
    const taskDomain = new Map(tasks.map((t) => [t.id, t.domain_id]));
    for (const c of conflicts) {
      const da = taskDomain.get(c.taskA);
      const db = taskDomain.get(c.taskB);
      if (da) set.add(da);
      if (db) set.add(db);
    }
    return set;
  }, [conflicts, tasks]);

  const drillDomain: ArchitectureDomain | null = drillDomainId
    ? domainMap.get(drillDomainId) || null
    : null;

  const drillComponents: ArchitectureComponent[] = useMemo(() => {
    if (!drillDomain?.components) return [];
    return drillDomain.components.map((c, idx) => ({
      ...c,
      position: c.position || { x: 60 + (idx % 3) * 350, y: 90 + Math.floor(idx / 3) * 240 },
    }));
  }, [drillDomain]);

  const drillEdges: ArchitectureEdge[] = useMemo(
    () => drillDomain?.internal_edges || [],
    [drillDomain]
  );

  const selectedDomain: ArchitectureDomain | null =
    !drillDomain && selectedDomainId ? domainMap.get(selectedDomainId) || null : null;

  const selectedComponent: ArchitectureComponent | null =
    drillDomain && selectedComponentId
      ? drillComponents.find((c) => c.id === selectedComponentId) || null
      : null;

  const activeEdges = drillDomain ? drillEdges : architecture.edges;
  const selectedEdge: ArchitectureEdge | null = selectedEdgeId
    ? activeEdges.find((e) => e.id === selectedEdgeId) || null
    : null;

  const routedL0 = useMemo(
    () => routeEdges(architecture.domains, architecture.edges, NODE_W, NODE_H),
    [architecture.domains, architecture.edges]
  );

  const routedL1 = useMemo(
    () => routeEdges(drillComponents, drillEdges, COMP_W, COMP_H),
    [drillComponents, drillEdges]
  );

  const enterDomainDrillDown = (domainId: string) => {
    setDrillDomainId(domainId);
    setSelectedDomainId(null);
    setSelectedComponentId(null);
    setSelectedEdgeId(null);
    setZoom(0.95);
    setPan({ x: 40, y: 84 });
  };

  const exitDomainDrillDown = () => {
    const previous = drillDomainId;
    setDrillDomainId(null);
    setSelectedComponentId(null);
    setSelectedEdgeId(null);
    if (previous) setSelectedDomainId(previous);
    setZoom(0.92);
    setPan({ x: 36, y: 88 });
  };

  const triggerLiveDebug = async (promptText: string, entityId?: string) => {
    const trimmed = promptText.trim();
    if (!trimmed) return;
    setSendingDebug(true);
    try {
      const scopeHint = drillDomain
        ? `[当前正在查看系统架构图 -> 领域「${drillDomain.name}」(${drillDomain.id}) 的内部细化视图] `
        : '[当前正在查看系统全景架构图] ';
      await onSendDebugPrompt(scopeHint + trimmed, entityId || drillDomain?.id || selectedDomain?.id);
      setDebugInput('');
    } finally {
      setSendingDebug(false);
    }
  };

  const handleMouseDown = (e: React.MouseEvent<HTMLDivElement>) => {
    if ((e.target as HTMLElement).closest('[data-arch-interactive="true"]')) return;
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

  if (architecture.domains.length === 0) {
    return (
      <div className="plane-canvas-grid flex h-full flex-col items-center justify-center px-6 text-center">
        <div className="max-w-md rounded-xl border border-[#e4e4e7] bg-white px-8 py-9 shadow-xs">
          <div className="mx-auto flex h-10 w-10 items-center justify-center rounded-lg bg-[#eff4ff] text-[#3f76ff]">
            <Compass className="h-5 w-5" />
          </div>
          <h3 className="mt-4 text-base font-semibold text-[#18181b]">系统架构画布待生成</h3>
          <p className="mt-2 text-xs leading-relaxed text-[#71717a]">
            导入 PRD 后，由 <strong>Moot</strong> 自动规划领域边界、内部子模块结构与支撑任务映射。
          </p>
          <button
            type="button"
            disabled={busy || sendingDebug}
            onClick={() =>
              void triggerLiveDebug(
                '请根据当前 PRD 设计系统全景架构图，并为每个核心领域生成内部子模块与任务映射。'
              )
            }
            className="mt-5 inline-flex items-center gap-1.5 rounded-md bg-[#3f76ff] px-4 py-2 text-xs font-medium text-white hover:bg-[#2d63eb] disabled:opacity-45"
          >
            {busy || sendingDebug ? (
              <Loader2 className="h-3.5 w-3.5 animate-spin" />
            ) : (
              <Sparkles className="h-3.5 w-3.5" />
            )}
            让 Moot 立即生成架构图
          </button>
        </div>
      </div>
    );
  }

  const activeRouted = drillDomain ? routedL1 : routedL0;
  const drillTasks = drillDomain ? tasksByDomain.get(drillDomain.id) || [] : [];

  return (
    <div
      className={`plane-canvas-grid relative h-full w-full overflow-hidden select-none ${
        dragging ? 'cursor-grabbing' : 'cursor-grab'
      }`}
      onMouseDown={handleMouseDown}
      onMouseMove={handleMouseMove}
      onMouseUp={handleMouseUp}
      onMouseLeave={handleMouseUp}
    >
      {/* Top-Left Clean Architecture Breadcrumb & Context Pill */}
      <div
        data-arch-interactive="true"
        className="absolute left-5 top-4 z-20 flex flex-wrap items-center gap-2 rounded-lg border border-[#e4e4e7] bg-white/96 px-3.5 py-2 shadow-xs backdrop-blur-xs"
      >
        {drillDomain ? (
          <>
            <button
              type="button"
              onClick={exitDomainDrillDown}
              className="inline-flex items-center gap-1 rounded-md px-1.5 py-0.5 text-xs font-medium text-[#52525b] transition hover:bg-[#f4f4f5] hover:text-[#18181b]"
            >
              <ArrowLeft className="h-3.5 w-3.5" />
              系统全景
            </button>
            <ChevronRight className="h-3.5 w-3.5 text-[#d4d4d8]" />
            <span className="text-xs font-semibold text-[#18181b]">{drillDomain.name}</span>
            <span className="text-[#d4d4d8]">·</span>
            <span className="text-[11px] text-[#71717a]">
              {drillComponents.length} 子模块 · {drillTasks.length} 项支撑任务
            </span>
            <button
              type="button"
              disabled={busy || sendingDebug}
              onClick={() =>
                void triggerLiveDebug(
                  `请进一步细化领域「${drillDomain.name}」(${drillDomain.id}) 的内部子模块架构图，明确各模块职责、内部数据流及每个模块对应的支撑任务 ID。`,
                  drillDomain.id
                )
              }
              className="ml-1 inline-flex items-center gap-1 rounded-md bg-[#eff4ff] px-2 py-0.5 text-[11px] font-medium text-[#2557d6] transition hover:bg-[#dbe7ff] disabled:opacity-45"
            >
              <Sparkles className="h-3 w-3" />
              Moot 细化
            </button>
          </>
        ) : (
          <div className="flex items-center gap-2 text-xs">
            <Compass className="h-3.5 w-3.5 text-[#3f76ff]" />
            <span className="font-semibold text-[#18181b]">系统全景</span>
            <span className="font-studio-mono text-[11px] text-[#a1a1aa]">
              v{architecture.version}
            </span>
            <span className="text-[#d4d4d8]">·</span>
            <span className="text-[#71717a]">
              {architecture.domains.length} 领域 · {architecture.edges.length} 契约连线
            </span>
            <span className="hidden text-[#d4d4d8] md:inline">·</span>
            <span className="hidden text-[11px] text-[#71717a] md:inline">
              点击领域查看详情，双击或点「下钻」查看内部模块与支撑任务
            </span>
          </div>
        )}
      </div>

      {/* Live Moot Working Indicator on Canvas */}
      {(busy || sendingDebug) && (
        <div
          data-arch-interactive="true"
          className="absolute right-5 top-4 z-30 inline-flex items-center gap-2 rounded-lg border border-[#c7d8ff] bg-[#eff4ff] px-3 py-1.5 text-xs font-medium text-[#1e40af] shadow-xs"
        >
          <Loader2 className="h-3.5 w-3.5 animate-spin text-[#3f76ff]" />
          <span>{activeToolLabel ? `Moot 正在执行：${activeToolLabel}` : 'Moot 正在实时调试架构图…'}</span>
        </div>
      )}

      {/* Level-1 Empty State if domain has no components yet */}
      {drillDomain && drillComponents.length === 0 ? (
        <div className="flex h-full items-center justify-center px-6">
          <div
            data-arch-interactive="true"
            className="max-w-md rounded-xl border border-[#e4e4e7] bg-white px-7 py-8 text-center shadow-xs"
          >
            <div className="mx-auto flex h-10 w-10 items-center justify-center rounded-lg bg-[#eff4ff] text-[#3f76ff]">
              <Boxes className="h-5 w-5" />
            </div>
            <h3 className="mt-3.5 text-sm font-semibold text-[#18181b]">
              「{drillDomain.name}」尚未拆解内部子模块
            </h3>
            <p className="mt-1.5 text-xs leading-relaxed text-[#71717a]">
              让 Moot 结合当前 PRD 与本域 {drillTasks.length} 个工作项，自动绘制该领域内部的组件与调用关系图。
            </p>
            <div className="mt-5 flex items-center justify-center gap-2">
              <button
                type="button"
                onClick={exitDomainDrillDown}
                className="rounded-md border border-[#e4e4e7] bg-white px-3.5 py-2 text-xs font-medium text-[#52525b] hover:bg-[#f4f4f5]"
              >
                返回全景
              </button>
              <button
                type="button"
                disabled={busy || sendingDebug}
                onClick={() =>
                  void triggerLiveDebug(
                    `请为领域「${drillDomain.name}」(${drillDomain.id}) 拆解内部子模块架构，调用 save_domain_detail 落盘并关联本域所有支撑任务 ID。`,
                    drillDomain.id
                  )
                }
                className="inline-flex items-center gap-1.5 rounded-md bg-[#3f76ff] px-4 py-2 text-xs font-medium text-white hover:bg-[#2d63eb] disabled:opacity-45"
              >
                <Sparkles className="h-3.5 w-3.5" />
                请 Moot 生成内部细节
              </button>
            </div>
          </div>
        </div>
      ) : (
        /* Interactive Pan/Zoom Canvas Layer */
        <div
          className="absolute inset-0 origin-top-left"
          style={{ transform: `translate(${pan.x}px, ${pan.y}px) scale(${zoom})` }}
        >
          {/* SVG Edges Layer */}
          <svg className="pointer-events-none absolute inset-0 z-10 h-[1800px] w-[2600px] overflow-visible">
            <defs>
              {(Object.entries(EDGE_STYLE) as Array<[EdgeKind, (typeof EDGE_STYLE)[EdgeKind]]>).map(
                ([kind, st]) => (
                  <marker
                    key={kind}
                    id={`plane-arrow-${kind}`}
                    viewBox="0 0 10 10"
                    refX="8"
                    refY="5"
                    markerWidth="6.5"
                    markerHeight="6.5"
                    orient="auto-start-reverse"
                  >
                    <path d="M 0 1.2 L 8.5 5 L 0 8.8 z" fill={st.stroke} />
                  </marker>
                )
              )}
            </defs>

            {activeRouted.map(({ edge, pathD }) => {
              const st = EDGE_STYLE[edge.kind] || EDGE_STYLE.api;
              const activeNodeId = drillDomain ? selectedComponentId : selectedDomainId;
              const isHighlighted =
                selectedEdgeId === edge.id ||
                hoveredId === edge.from ||
                hoveredId === edge.to ||
                activeNodeId === edge.from ||
                activeNodeId === edge.to;

              return (
                <g key={edge.id} className="pointer-events-auto cursor-pointer">
                  <path
                    d={pathD}
                    fill="none"
                    stroke={st.stroke}
                    strokeWidth={isHighlighted ? 2.4 : 1.65}
                    strokeDasharray={st.dash}
                    strokeOpacity={isHighlighted ? 0.95 : 0.6}
                    markerEnd={`url(#plane-arrow-${edge.kind})`}
                  />
                  <path
                    d={pathD}
                    fill="none"
                    stroke="transparent"
                    strokeWidth={14}
                    data-arch-interactive="true"
                    onClick={() => {
                      setSelectedEdgeId(edge.id);
                      setSelectedDomainId(null);
                      setSelectedComponentId(null);
                    }}
                  />
                </g>
              );
            })}
          </svg>

          {/* LEVEL 0: Bounded Domain Cards */}
          {!drillDomain &&
            architecture.domains.map((domain) => {
              const theme = DOMAIN_THEME[domain.color_token] || DOMAIN_THEME.linen;
              const domainTasks = tasksByDomain.get(domain.id) || [];
              const doneCount = domainTasks.filter((t) => t.status === 'done').length;
              const pct = domainTasks.length
                ? Math.round((doneCount / domainTasks.length) * 100)
                : 0;
              const compCount = domain.components?.length || 0;
              const hasConflict = conflictDomains.has(domain.id);
              const isSelected = selectedDomainId === domain.id;

              return (
                <div
                  key={domain.id}
                  role="button"
                  tabIndex={0}
                  data-arch-interactive="true"
                  onMouseEnter={() => setHoveredId(domain.id)}
                  onMouseLeave={() => setHoveredId(null)}
                  onClick={() => {
                    setSelectedDomainId(domain.id);
                    setSelectedEdgeId(null);
                  }}
                  onDoubleClick={() => enterDomainDrillDown(domain.id)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') enterDomainDrillDown(domain.id);
                  }}
                  className="absolute z-20 flex cursor-pointer flex-col justify-between rounded-xl bg-white p-4 text-left transition-all duration-150 hover:-translate-y-0.5"
                  style={{
                    left: domain.position.x,
                    top: domain.position.y,
                    width: NODE_W,
                    minHeight: NODE_H,
                    border: isSelected
                      ? `2px solid ${theme.accent}`
                      : hasConflict
                      ? '1.5px solid #ef4444'
                      : '1px solid #e4e4e7',
                    boxShadow: isSelected
                      ? `0 12px 28px -10px rgba(16, 24, 40, 0.16), 0 0 0 3px ${theme.soft}`
                      : '0 2px 8px -2px rgba(16, 24, 40, 0.06)',
                  }}
                >
                  <div
                    className="absolute inset-x-0 top-0 h-[3px] rounded-t-xl"
                    style={{ backgroundColor: theme.accent }}
                  />

                  <div>
                    <div className="flex items-center justify-between gap-2">
                      <span
                        className="rounded px-1.5 py-0.5 text-[10px] font-medium"
                        style={{ backgroundColor: theme.soft, color: theme.badge }}
                      >
                        {LAYER_LABELS[domain.layer || 'domain'] || '业务域'}
                      </span>
                      <div className="flex items-center gap-1.5">
                        {hasConflict && (
                          <span className="inline-flex items-center gap-0.5 rounded bg-[#fef2f2] px-1.5 py-0.5 text-[10px] font-medium text-[#dc2626]">
                            <AlertTriangle className="h-2.5 w-2.5" />
                            冲突
                          </span>
                        )}
                        <span className="text-[11px] font-medium text-[#52525b]">
                          {domain.owner}
                        </span>
                      </div>
                    </div>

                    <h3 className="mt-2 text-[14.5px] font-semibold text-[#18181b]">
                      {domain.name}
                    </h3>
                    <p className="mt-1 line-clamp-2 text-[11.5px] leading-relaxed text-[#71717a]">
                      {domain.responsibility}
                    </p>
                  </div>

                  {/* Task Progress Bar + Drill-Down Affordance */}
                  <div className="mt-3 space-y-2 border-t border-[#f0f1f4] pt-2.5">
                    <div className="flex items-center gap-2">
                      <div className="h-1.5 flex-1 overflow-hidden rounded-full bg-[#f0f1f4]">
                        <div
                          className="h-full rounded-full transition-all"
                          style={{ width: `${pct}%`, backgroundColor: theme.accent }}
                        />
                      </div>
                      <span className="font-studio-mono shrink-0 text-[10.5px] text-[#71717a]">
                        {doneCount}/{domainTasks.length} 任务
                      </span>
                    </div>

                    <div className="flex items-center justify-between text-[11px]">
                      <span className="font-studio-mono truncate text-[10.5px] text-[#a1a1aa]">
                        {domain.code_roots[0] || domain.id}
                      </span>
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          enterDomainDrillDown(domain.id);
                        }}
                        className="ml-2 inline-flex shrink-0 items-center gap-0.5 font-medium text-[#3f76ff] hover:underline"
                      >
                        {compCount > 0 ? `${compCount} 子模块` : '细化'}
                        <ArrowRight className="h-3 w-3" />
                      </button>
                    </div>
                  </div>
                </div>
              );
            })}

          {/* LEVEL 1: Internal Sub-Module Component Cards with Supporting Tasks */}
          {drillDomain &&
            drillComponents.map((comp) => {
              const kindMeta = COMPONENT_KIND_STYLE[comp.kind] || COMPONENT_KIND_STYLE.service;
              const compTasks = comp.supporting_task_ids
                .map((id) => taskMap.get(id))
                .filter(Boolean) as TaskMemo[];
              const isSelected = selectedComponentId === comp.id;

              return (
                <div
                  key={comp.id}
                  role="button"
                  tabIndex={0}
                  data-arch-interactive="true"
                  onMouseEnter={() => setHoveredId(comp.id)}
                  onMouseLeave={() => setHoveredId(null)}
                  onClick={() => {
                    setSelectedComponentId(comp.id);
                    setSelectedEdgeId(null);
                  }}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') {
                      setSelectedComponentId(comp.id);
                      setSelectedEdgeId(null);
                    }
                  }}
                  className="absolute z-20 flex cursor-pointer flex-col justify-between rounded-xl bg-white p-4 text-left transition-all duration-150 hover:-translate-y-0.5"
                  style={{
                    left: comp.position.x,
                    top: comp.position.y,
                    width: COMP_W,
                    minHeight: COMP_H,
                    border: isSelected ? `2px solid ${kindMeta.accent}` : '1px solid #e4e4e7',
                    boxShadow: isSelected
                      ? `0 12px 28px -10px rgba(16, 24, 40, 0.16), 0 0 0 3px ${kindMeta.soft}`
                      : '0 2px 8px -2px rgba(16, 24, 40, 0.06)',
                  }}
                >
                  <div
                    className="absolute inset-x-0 top-0 h-[3px] rounded-t-xl"
                    style={{ backgroundColor: kindMeta.accent }}
                  />

                  <div>
                    <div className="flex items-center justify-between gap-2">
                      <span
                        className="rounded px-1.5 py-0.5 text-[10px] font-medium"
                        style={{ backgroundColor: kindMeta.soft, color: kindMeta.text }}
                      >
                        {kindMeta.label}
                      </span>
                      <span className="font-studio-mono text-[10px] text-[#a1a1aa]">
                        {compTasks.length} 项支撑
                      </span>
                    </div>

                    <h3 className="mt-2 text-[14px] font-semibold text-[#18181b]">{comp.name}</h3>
                    <p className="mt-1 line-clamp-2 text-[11.5px] leading-relaxed text-[#71717a]">
                      {comp.responsibility}
                    </p>
                  </div>

                  {/* Direct Supporting Task Pills */}
                  <div className="mt-3 space-y-2 border-t border-[#f0f1f4] pt-2.5">
                    {comp.code_paths[0] && (
                      <div className="font-studio-mono truncate text-[10.5px] text-[#71717a]">
                        {comp.code_paths[0]}
                      </div>
                    )}
                    <div className="flex flex-wrap gap-1.5">
                      {compTasks.length > 0 ? (
                        compTasks.map((t) => (
                          <button
                            key={t.id}
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              onSelectTask(t);
                            }}
                            title={t.handwritten_summary}
                            className="inline-flex items-center gap-1 rounded border border-[#e4e4e7] bg-[#fafafa] px-1.5 py-0.5 text-[10.5px] font-medium text-[#27272a] transition hover:border-[#3f76ff] hover:text-[#3f76ff]"
                          >
                            <PlaneStatusIcon status={t.status} className="h-2.5 w-2.5" />
                            <span className="font-studio-mono whitespace-nowrap">{t.id}</span>
                            <span className="text-[#71717a]">{t.assignee}</span>
                          </button>
                        ))
                      ) : (
                        <span className="text-[10.5px] text-[#a1a1aa]">暂无支撑任务</span>
                      )}
                    </div>
                  </div>
                </div>
              );
            })}

          {/* Floating Edge Labels */}
          {activeRouted.map(({ edge, labelX, labelY }) => (
            <button
              key={`lbl-${edge.id}`}
              type="button"
              data-arch-interactive="true"
              onClick={() => {
                setSelectedEdgeId(edge.id);
                setSelectedDomainId(null);
                setSelectedComponentId(null);
              }}
              style={{ left: labelX, top: labelY }}
              className={`absolute z-30 -translate-x-1/2 -translate-y-1/2 whitespace-nowrap rounded-md border px-2 py-0.5 text-[10.5px] font-medium shadow-xs transition ${
                selectedEdgeId === edge.id
                  ? 'border-[#3f76ff] bg-[#3f76ff] text-white'
                  : 'border-[#e4e4e7] bg-white/96 text-[#3f3f46] hover:border-[#3f76ff] hover:text-[#3f76ff]'
              }`}
            >
              {edge.label}
            </button>
          ))}
        </div>
      )}

      {/* Bottom Floating Live Architecture Debug Bar + Compact Zoom */}
      <div
        data-arch-interactive="true"
        className="absolute bottom-4 left-1/2 z-30 flex w-[min(780px,calc(100%-32px))] -translate-x-1/2 items-center gap-2 rounded-xl border border-[#e4e4e7] bg-white/96 p-1.5 shadow-md backdrop-blur-xs"
      >
        <form
          onSubmit={(e) => {
            e.preventDefault();
            void triggerLiveDebug(debugInput);
          }}
          className="flex min-w-0 flex-1 items-center gap-2 pl-2"
        >
          <Sparkles className="h-3.5 w-3.5 shrink-0 text-[#3f76ff]" />
          <input
            type="text"
            value={debugInput}
            onChange={(e) => setDebugInput(e.target.value)}
            disabled={busy || sendingDebug}
            placeholder={
              drillDomain
                ? `实时调试「${drillDomain.name}」内部模块：新增组件、改连线或拆任务…`
                : '实时调试系统架构：增删领域、细化内部模块、调整连线或分配支撑任务…'
            }
            className="min-w-0 flex-1 bg-transparent text-xs text-[#18181b] placeholder:text-[#a1a1aa] focus:outline-none disabled:opacity-50"
          />
          <button
            type="submit"
            disabled={busy || sendingDebug || !debugInput.trim()}
            className="inline-flex shrink-0 items-center gap-1 rounded-lg bg-[#3f76ff] px-3 py-1.5 text-xs font-medium text-white transition hover:bg-[#2d63eb] disabled:opacity-40"
          >
            {busy || sendingDebug ? (
              <Loader2 className="h-3 w-3 animate-spin" />
            ) : (
              <Send className="h-3 w-3" />
            )}
            调试
          </button>
        </form>

        <span className="h-5 w-px bg-[#e4e4e7]" />

        <div className="flex shrink-0 items-center gap-0.5 pr-1 text-[11px] text-[#52525b]">
          <button
            type="button"
            onClick={() => setZoom((z) => Math.max(0.55, Number((z - 0.1).toFixed(2))))}
            className="rounded p-1 hover:bg-[#f4f4f5]"
            title="缩小"
          >
            <Minus className="h-3.5 w-3.5" />
          </button>
          <span className="font-studio-mono w-9 text-center text-[11px]">
            {Math.round(zoom * 100)}%
          </span>
          <button
            type="button"
            onClick={() => setZoom((z) => Math.min(1.5, Number((z + 0.1).toFixed(2))))}
            className="rounded p-1 hover:bg-[#f4f4f5]"
            title="放大"
          >
            <Plus className="h-3.5 w-3.5" />
          </button>
          <button
            type="button"
            onClick={() => {
              setZoom(drillDomain ? 0.95 : 0.92);
              setPan(drillDomain ? { x: 40, y: 84 } : { x: 36, y: 88 });
            }}
            className="rounded p-1 hover:bg-[#f4f4f5]"
            title="复位视图"
          >
            <Maximize2 className="h-3.5 w-3.5" />
          </button>
        </div>
      </div>

      {/* Right Context Inspector (Level-0 Domain, Level-1 Component, or Edge) */}
      {(selectedDomain || selectedComponent || selectedEdge) && (
        <aside
          data-arch-interactive="true"
          className="moot-scroll absolute bottom-20 right-4 top-4 z-30 w-[336px] overflow-y-auto rounded-xl border border-[#e4e4e7] bg-white p-5 shadow-lg"
        >
          {/* Level-0 Domain Inspector */}
          {selectedDomain && (() => {
            const domainTasks = tasksByDomain.get(selectedDomain.id) || [];
            const doneCount = domainTasks.filter((t) => t.status === 'done').length;
            const compCount = selectedDomain.components?.length || 0;
            return (
              <>
                <div className="flex items-start justify-between gap-2">
                  <div>
                    <span className="font-studio-mono text-[10.5px] text-[#a1a1aa]">
                      {selectedDomain.id}
                    </span>
                    <h3 className="mt-0.5 text-base font-semibold text-[#18181b]">
                      {selectedDomain.name}
                    </h3>
                    <p className="mt-0.5 text-xs text-[#71717a]">
                      负责人：<strong className="text-[#18181b]">{selectedDomain.owner}</strong>
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => setSelectedDomainId(null)}
                    className="rounded-md p-1 text-[#71717a] hover:bg-[#f4f4f5]"
                  >
                    <X className="h-4 w-4" />
                  </button>
                </div>

                <p className="mt-3 text-xs leading-relaxed text-[#52525b]">
                  {selectedDomain.responsibility}
                </p>

                {/* Primary Drill-Down Action */}
                <button
                  type="button"
                  onClick={() => enterDomainDrillDown(selectedDomain.id)}
                  className="mt-4 flex w-full items-center justify-between rounded-lg bg-[#3f76ff] px-3.5 py-2.5 text-xs font-medium text-white transition hover:bg-[#2d63eb]"
                >
                  <span className="inline-flex items-center gap-1.5">
                    <Boxes className="h-3.5 w-3.5" />
                    {compCount > 0 ? `下钻查看内部架构 (${compCount} 个子模块)` : '进入细化内部架构'}
                  </span>
                  <ArrowRight className="h-3.5 w-3.5" />
                </button>

                {selectedDomain.code_roots.length > 0 && (
                  <div className="mt-5">
                    <div className="mb-1.5 flex items-center gap-1.5 text-[11px] font-semibold text-[#52525b]">
                      <Code2 className="h-3.5 w-3.5 text-[#71717a]" />
                      代码边界
                    </div>
                    <div className="space-y-1">
                      {selectedDomain.code_roots.map((r) => (
                        <div
                          key={r}
                          className="font-studio-mono rounded-md border border-[#e4e4e7] bg-[#fafafa] px-2.5 py-1.5 text-[11px] text-[#27272a]"
                        >
                          {r}
                        </div>
                      ))}
                    </div>
                  </div>
                )}

                {selectedDomain.prd_refs.length > 0 && (
                  <div className="mt-4">
                    <div className="mb-1.5 flex items-center gap-1.5 text-[11px] font-semibold text-[#52525b]">
                      <BookOpen className="h-3.5 w-3.5 text-[#3f76ff]" />
                      对应 PRD 章节
                    </div>
                    <div className="flex flex-wrap gap-1.5">
                      {selectedDomain.prd_refs.map((ref) => (
                        <button
                          key={ref}
                          type="button"
                          onClick={() => onJumpToPrd(ref)}
                          className="rounded border border-[#e4e4e7] bg-[#fafafa] px-2 py-1 text-[11px] text-[#3f3f46] hover:border-[#3f76ff] hover:text-[#3f76ff]"
                        >
                          {ref}
                        </button>
                      ))}
                    </div>
                  </div>
                )}

                {/* Supporting Tasks List */}
                <div className="mt-5">
                  <div className="mb-2 flex items-center justify-between text-[11px] font-semibold text-[#52525b]">
                    <span>支撑任务 ({domainTasks.length})</span>
                    <span className="font-studio-mono font-normal text-[#71717a]">
                      已完成 {doneCount}/{domainTasks.length}
                    </span>
                  </div>
                  <div className="space-y-1.5">
                    {domainTasks.map((t) => {
                      const st = PLANE_STATUS_META[t.status];
                      return (
                        <button
                          key={t.id}
                          type="button"
                          onClick={() => onSelectTask(t)}
                          className="block w-full rounded-lg border border-[#e4e4e7] bg-[#fafafa] px-3 py-2 text-left transition hover:border-[#3f76ff] hover:bg-white"
                        >
                          <div className="flex items-center justify-between gap-2 text-[10.5px]">
                            <span className="inline-flex items-center gap-1.5 font-studio-mono whitespace-nowrap text-[#52525b]">
                              <PlaneStatusIcon status={t.status} className="h-3 w-3" />
                              {t.id}
                              <span style={{ color: st.color }}>{st.shortLabel}</span>
                            </span>
                            <span className="text-[#71717a]">{t.assignee}</span>
                          </div>
                          <div className="mt-1 text-xs font-medium text-[#18181b]">
                            {t.handwritten_summary}
                          </div>
                        </button>
                      );
                    })}
                    {domainTasks.length === 0 && (
                      <p className="text-xs text-[#a1a1aa]">此领域暂未拆分工作项</p>
                    )}
                  </div>
                </div>
              </>
            );
          })()}

          {/* Level-1 Sub-Module Component Inspector */}
          {selectedComponent && drillDomain && (() => {
            const kindMeta =
              COMPONENT_KIND_STYLE[selectedComponent.kind] || COMPONENT_KIND_STYLE.service;
            const compTasks = selectedComponent.supporting_task_ids
              .map((id) => taskMap.get(id))
              .filter(Boolean) as TaskMemo[];
            return (
              <>
                <div className="flex items-start justify-between gap-2">
                  <div>
                    <span
                      className="inline-block rounded px-1.5 py-0.5 text-[10.5px] font-medium"
                      style={{ backgroundColor: kindMeta.soft, color: kindMeta.text }}
                    >
                      {kindMeta.label}
                    </span>
                    <h3 className="mt-1.5 text-base font-semibold text-[#18181b]">
                      {selectedComponent.name}
                    </h3>
                    <p className="mt-0.5 text-[11px] text-[#71717a]">
                      所属领域：{drillDomain.name}
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => setSelectedComponentId(null)}
                    className="rounded-md p-1 text-[#71717a] hover:bg-[#f4f4f5]"
                  >
                    <X className="h-4 w-4" />
                  </button>
                </div>

                <p className="mt-3 text-xs leading-relaxed text-[#52525b]">
                  {selectedComponent.responsibility}
                </p>

                {selectedComponent.code_paths.length > 0 && (
                  <div className="mt-4">
                    <div className="mb-1.5 flex items-center gap-1.5 text-[11px] font-semibold text-[#52525b]">
                      <Code2 className="h-3.5 w-3.5 text-[#71717a]" />
                      涉及代码文件
                    </div>
                    <div className="space-y-1">
                      {selectedComponent.code_paths.map((p) => (
                        <div
                          key={p}
                          className="font-studio-mono rounded-md border border-[#e4e4e7] bg-[#fafafa] px-2.5 py-1.5 text-[11px] text-[#27272a]"
                        >
                          {p}
                        </div>
                      ))}
                    </div>
                  </div>
                )}

                <div className="mt-5">
                  <div className="mb-2 text-[11px] font-semibold text-[#52525b]">
                    支撑此模块的工作项 ({compTasks.length})
                  </div>
                  <div className="space-y-1.5">
                    {compTasks.map((t) => {
                      const st = PLANE_STATUS_META[t.status];
                      return (
                        <button
                          key={t.id}
                          type="button"
                          onClick={() => onSelectTask(t)}
                          className="block w-full rounded-lg border border-[#e4e4e7] bg-[#fafafa] px-3 py-2 text-left transition hover:border-[#3f76ff] hover:bg-white"
                        >
                          <div className="flex items-center justify-between gap-2 text-[10.5px]">
                            <span className="inline-flex items-center gap-1.5 font-studio-mono whitespace-nowrap text-[#52525b]">
                              <PlaneStatusIcon status={t.status} className="h-3 w-3" />
                              {t.id}
                              <span style={{ color: st.color }}>{st.shortLabel}</span>
                            </span>
                            <span className="text-[#71717a]">{t.assignee}</span>
                          </div>
                          <div className="mt-1 text-xs font-medium text-[#18181b]">
                            {t.handwritten_summary}
                          </div>
                        </button>
                      );
                    })}
                    {compTasks.length === 0 && (
                      <p className="text-xs text-[#a1a1aa]">
                        尚未关联工作项，可在下方调试栏让 Moot 拆分任务并挂载到此模块。
                      </p>
                    )}
                  </div>
                </div>

                <button
                  type="button"
                  onClick={() =>
                    onAskMoot(
                      `关于领域「${drillDomain.name}」的子模块「${selectedComponent.name}」(${selectedComponent.id})，我想进一步调整设计或拆分任务：`,
                      selectedComponent.id
                    )
                  }
                  className="mt-5 flex w-full items-center justify-center gap-1.5 rounded-md border border-[#e4e4e7] bg-white px-4 py-2 text-xs font-medium text-[#27272a] hover:bg-[#f4f4f5]"
                >
                  <MessageSquare className="h-3.5 w-3.5 text-[#3f76ff]" />
                  去 Moot 对话中深入讨论
                </button>
              </>
            );
          })()}

          {/* Edge Inspector */}
          {selectedEdge && (
            <>
              <div className="flex items-start justify-between gap-2">
                <div>
                  <span className="rounded bg-[#eff4ff] px-2 py-0.5 text-[10.5px] font-medium text-[#2557d6]">
                    {EDGE_STYLE[selectedEdge.kind]?.label || selectedEdge.kind}
                  </span>
                  <h3 className="mt-1.5 text-base font-semibold text-[#18181b]">
                    {selectedEdge.label}
                  </h3>
                </div>
                <button
                  type="button"
                  onClick={() => setSelectedEdgeId(null)}
                  className="rounded-md p-1 text-[#71717a] hover:bg-[#f4f4f5]"
                >
                  <X className="h-4 w-4" />
                </button>
              </div>

              <div className="mt-3 rounded-lg border border-[#e4e4e7] bg-[#fafafa] p-3 text-xs text-[#52525b]">
                <div>
                  <strong>上游：</strong>
                  {drillDomain
                    ? drillComponents.find((c) => c.id === selectedEdge.from)?.name ||
                      selectedEdge.from
                    : domainMap.get(selectedEdge.from)?.name || selectedEdge.from}
                </div>
                <div className="mt-1">
                  <strong>下游：</strong>
                  {drillDomain
                    ? drillComponents.find((c) => c.id === selectedEdge.to)?.name ||
                      selectedEdge.to
                    : domainMap.get(selectedEdge.to)?.name || selectedEdge.to}
                </div>
                {selectedEdge.contract_ref && (
                  <div className="mt-2.5">
                    <button
                      type="button"
                      onClick={onJumpToContracts}
                      className="rounded border border-[#c7d8ff] bg-[#eff4ff] px-2.5 py-1 text-[11px] font-medium text-[#2557d6] hover:bg-[#dbe7ff]"
                    >
                      查看共享契约 #{selectedEdge.contract_ref}
                    </button>
                  </div>
                )}
              </div>

              <button
                type="button"
                onClick={() =>
                  onAskMoot(
                    `我想修改架构连线「${selectedEdge.label}」(${selectedEdge.from} → ${selectedEdge.to}) 及接口契约：`,
                    selectedEdge.id
                  )
                }
                className="mt-4 flex w-full items-center justify-center gap-1.5 rounded-md bg-[#3f76ff] px-4 py-2 text-xs font-medium text-white hover:bg-[#2d63eb]"
              >
                <MessageSquare className="h-3.5 w-3.5" />
                与 Moot 修改此连线
              </button>
            </>
          )}
        </aside>
      )}
    </div>
  );
}
