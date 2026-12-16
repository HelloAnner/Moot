'use client';

import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  ArrowUpRight,
  Boxes,
  FileText,
  Loader2,
  Sparkles,
  Upload,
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
  SpatialFlowNode,
  TaskMemo,
} from '@/lib/moot-studio-types';
import { PlaneStatusIcon } from '../studio/PlaneStatusIcon';
import { useStageViewport } from './useStageViewport';

interface SpatialArchitectureCanvasProps {
  architecture: ArchitectureDoc;
  tasks: TaskMemo[];
  conflicts: ScopeConflict[];
  attachedDocNodes?: SpatialFlowNode[];
  drillDomainId?: string | null;
  selectedEntityId: string | null;
  workingArchitecture: boolean;
  workingEntityIds: Set<string>;
  updatedEntityIds: Set<string>;
  fitSignal: number;
  onViewportModifiedChange?: (modified: boolean) => void;
  onSelectEntity: (id: string | null, label?: string, kind?: 'domain' | 'component') => void;
  onEnterDomain: (domainId: string) => void;
  onEnterTask: (taskId: string) => void;
  onEnterDocument?: (nodeId: string) => void;
  onDropFiles?: (files: File[], worldPos?: { x: number; y: number }) => void;
  onTriggerMootPrompt: (prompt: string) => Promise<void>;
}

const DOMAIN_THEME: Record<
  DomainColorToken,
  { accent: string; soft: string; badge: string }
> = {
  amber: { accent: '#3f76ff', soft: '#eff4ff', badge: '#2557d6' },
  sage: { accent: '#16a34a', soft: '#f0fdf4', badge: '#15803d' },
  terracotta: { accent: '#d97706', soft: '#fffbeb', badge: '#b45309' },
  slate: { accent: '#6366f1', soft: '#eef2ff', badge: '#4338ca' },
  ochre: { accent: '#0891b2', soft: '#ecfeff', badge: '#0e7490' },
  linen: { accent: '#71717a', soft: '#f4f4f5', badge: '#3f3f46' },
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

const EDGE_STYLE: Record<EdgeKind, { stroke: string; dash?: string }> = {
  api: { stroke: '#3f76ff' },
  event: { stroke: '#d97706', dash: '6 5' },
  data: { stroke: '#16a34a' },
  shared: { stroke: '#64748b', dash: '4 5' },
};

const NODE_W = 282;
const NODE_H = 168;
const COMP_W = 290;
const COMP_H = 178;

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

      if (Math.abs(dx) > nodeW * 1.95) {
        const startX = src.position.x + nodeW / 2;
        const startY = src.position.y + nodeH;
        const endX = dst.position.x + nodeW / 2;
        const endY = dst.position.y + nodeH;
        const apexY = maxBottom + 66;
        const avgEndY = (startY + endY) / 2;
        const ctrlY = (apexY - 0.25 * avgEndY) / 0.75;
        return {
          edge,
          pathD: `M ${startX} ${startY} C ${startX} ${ctrlY}, ${endX} ${ctrlY}, ${endX} ${endY}`,
          labelX: (startX + endX) / 2,
          labelY: apexY,
        };
      }

      if (Math.abs(dx) >= Math.abs(dy)) {
        const x1 = dx >= 0 ? src.position.x + nodeW : src.position.x;
        const x2 = dx >= 0 ? dst.position.x : dst.position.x + nodeW;
        const cx1 = x1 + (x2 - x1) * 0.46;
        const cx2 = x2 - (x2 - x1) * 0.46;
        return {
          edge,
          pathD: `M ${x1} ${sy} C ${cx1} ${sy}, ${cx2} ${ty}, ${x2} ${ty}`,
          labelX: (x1 + x2) / 2,
          labelY: (sy + ty) / 2,
        };
      }

      const y1 = dy >= 0 ? src.position.y + nodeH : src.position.y;
      const y2 = dy >= 0 ? dst.position.y : dst.position.y + nodeH;
      const cy1 = y1 + (y2 - y1) * 0.46;
      const cy2 = y2 - (y2 - y1) * 0.46;
      return {
        edge,
        pathD: `M ${sx} ${y1} C ${sx} ${cy1}, ${tx} ${cy2}, ${tx} ${y2}`,
        labelX: (sx + tx) / 2,
        labelY: (y1 + y2) / 2,
      };
    })
    .filter(Boolean) as RoutedEdge[];
}

export function SpatialArchitectureCanvas({
  architecture,
  tasks,
  conflicts,
  attachedDocNodes = [],
  drillDomainId,
  selectedEntityId,
  workingArchitecture,
  workingEntityIds,
  updatedEntityIds,
  fitSignal,
  onViewportModifiedChange,
  onSelectEntity,
  onEnterDomain,
  onEnterTask,
  onEnterDocument,
  onDropFiles,
  onTriggerMootPrompt,
}: SpatialArchitectureCanvasProps) {
  const containerRef = useRef<HTMLDivElement>(null);
  const [hoveredId, setHoveredId] = useState<string | null>(null);
  const [dropGhost, setDropGhost] = useState<{ screenX: number; screenY: number } | null>(null);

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
    ? architecture.domains.find((d) => d.id === drillDomainId) || null
    : null;

  const drillComponents: ArchitectureComponent[] = useMemo(() => {
    if (!drillDomain?.components) return [];
    const base = drillDomain.components.map((c, idx) => ({
      ...c,
      position: c.position || { x: 40 + (idx % 3) * 460, y: 80 + Math.floor(idx / 3) * 260 },
    }));
    // Ensure generous horizontal breathing room (>= 170px gap) between side-by-side cards so edge labels never touch borders
    const sortedX = [...base].sort((a, b) => a.position.x - b.position.x);
    let minGap = Infinity;
    for (let i = 1; i < sortedX.length; i++) {
      if (Math.abs(sortedX[i].position.y - sortedX[i - 1].position.y) < COMP_H) {
        const dx = sortedX[i].position.x - sortedX[i - 1].position.x;
        if (dx > 20) minGap = Math.min(minGap, dx);
      }
    }
    const desiredPitch = COMP_W + 176;
    if (Number.isFinite(minGap) && minGap < desiredPitch) {
      const originX = sortedX[0]?.position.x ?? 40;
      const ratio = desiredPitch / minGap;
      return base.map((c) => ({
        ...c,
        position: {
          x: Math.round(originX + (c.position.x - originX) * ratio),
          y: c.position.y,
        },
      }));
    }
    return base;
  }, [drillDomain]);

  const activeNodes = drillDomain ? drillComponents : architecture.domains;
  const activeEdges = drillDomain ? drillDomain.internal_edges || [] : architecture.edges;
  const activeW = drillDomain ? COMP_W : NODE_W;
  const activeH = drillDomain ? COMP_H : NODE_H;

  const routed = useMemo(
    () => routeEdges(activeNodes, activeEdges, activeW, activeH),
    [activeNodes, activeEdges, activeW, activeH]
  );

  const {
    zoom,
    pan,
    dragging,
    handleStageMouseDown,
    handleStageMouseMove,
    handleStageMouseUp,
  } = useStageViewport(
    containerRef,
    () => {
      if (activeNodes.length === 0) return null;
      let minX = Infinity;
      let minY = Infinity;
      let maxX = -Infinity;
      let maxY = -Infinity;
      for (const n of activeNodes) {
        minX = Math.min(minX, n.position.x);
        minY = Math.min(minY, n.position.y);
        maxX = Math.max(maxX, n.position.x + activeW);
        maxY = Math.max(maxY, n.position.y + activeH);
      }
      for (const d of attachedDocNodes) {
        const dw = d.size?.w || 272;
        const dh = d.size?.h || 184;
        minX = Math.min(minX, d.position.x);
        minY = Math.min(minY, d.position.y);
        maxX = Math.max(maxX, d.position.x + dw);
        maxY = Math.max(maxY, d.position.y + dh);
      }
      for (const r of routed) {
        maxY = Math.max(maxY, r.labelY + 24);
      }
      return {
        minX,
        minY,
        contentW: Math.max(maxX - minX, 400),
        contentH: Math.max(maxY - minY, 260),
        padX: 96,
        padTop: 74,
        padBottom: 162,
        minScale: 0.52,
        maxScale: 1.02,
      };
    },
    [drillDomainId, activeNodes.length, attachedDocNodes.length],
    fitSignal,
    onViewportModifiedChange
  );

  const handleDragOver = (e: React.DragEvent<HTMLDivElement>) => {
    if (!e.dataTransfer.types.includes('Files')) return;
    e.preventDefault();
    e.stopPropagation();
    const rect = containerRef.current?.getBoundingClientRect();
    if (!rect) return;
    setDropGhost({ screenX: e.clientX - rect.left, screenY: e.clientY - rect.top });
  };

  const handleDragLeave = (e: React.DragEvent<HTMLDivElement>) => {
    if (e.currentTarget === e.target) setDropGhost(null);
  };

  const handleDrop = (e: React.DragEvent<HTMLDivElement>) => {
    if (!e.dataTransfer.files?.length) return;
    e.preventDefault();
    e.stopPropagation();
    const files = Array.from(e.dataTransfer.files);
    const rect = containerRef.current?.getBoundingClientRect();
    let worldPos: { x: number; y: number } | undefined;
    if (rect) {
      worldPos = {
        x: Math.round((e.clientX - rect.left - pan.x) / zoom - 136),
        y: Math.round((e.clientY - rect.top - pan.y) / zoom - 92),
      };
    }
    setDropGhost(null);
    onDropFiles?.(files, worldPos);
  };

  // Empty state for Level-0 or Level-1
  if (!drillDomain && architecture.domains.length === 0) {
    return (
      <div className="spatial-universe flex h-full items-center justify-center px-6">
        <div className="spatial-card max-w-md rounded-2xl px-8 py-9 text-center">
          <h3 className="text-base font-semibold text-[#0f172a]">系统领域空间待生成</h3>
          <p className="mt-2 text-xs leading-relaxed text-[#64748b]">
            在下方对话条直接发指令，Moot 会根据 PRD 自动划分清晰的领域与动态连线。
          </p>
          <button
            type="button"
            onClick={() =>
              void onTriggerMootPrompt(
                '请根据当前 PRD 设计系统领域架构图，并为每个领域生成内部子模块与支撑任务映射。'
              )
            }
            className="mt-5 inline-flex items-center gap-1.5 rounded-lg bg-[#3f76ff] px-4 py-2 text-xs font-medium text-white hover:bg-[#2d63eb]"
          >
            <Sparkles className="h-3.5 w-3.5" />
            让 Moot 生成领域空间
          </button>
        </div>
      </div>
    );
  }

  if (drillDomain && drillComponents.length === 0) {
    return (
      <div className="spatial-universe flex h-full items-center justify-center px-6">
        <div className="spatial-card max-w-md rounded-2xl px-8 py-9 text-center">
          <div className="mx-auto flex h-10 w-10 items-center justify-center rounded-xl bg-[#eff4ff] text-[#3f76ff]">
            <Boxes className="h-5 w-5" />
          </div>
          <h3 className="mt-3.5 text-base font-semibold text-[#0f172a]">
            「{drillDomain.name}」尚未拆解内部子模块
          </h3>
          <p className="mt-2 text-xs leading-relaxed text-[#64748b]">
            让 Moot 结合当前 PRD 与本域支撑任务，实时绘制该领域的内部模块数据流图。
          </p>
          <button
            type="button"
            onClick={() =>
              void onTriggerMootPrompt(
                `请为领域「${drillDomain.name}」(${drillDomain.id}) 细化内部子模块架构，调用 save_domain_detail 落盘并绑定每个模块对应的支撑任务 ID。`
              )
            }
            className="mt-5 inline-flex items-center gap-1.5 rounded-lg bg-[#3f76ff] px-4 py-2 text-xs font-medium text-white hover:bg-[#2d63eb]"
          >
            <Sparkles className="h-3.5 w-3.5" />
            请 Moot 自动细化内部架构
          </button>
        </div>
      </div>
    );
  }

  return (
    <div
      ref={containerRef}
      onMouseDown={(e) => handleStageMouseDown(e, () => onSelectEntity(null))}
      onMouseMove={handleStageMouseMove}
      onMouseUp={handleStageMouseUp}
      onMouseLeave={handleStageMouseUp}
      onDragOver={handleDragOver}
      onDragLeave={handleDragLeave}
      onDrop={handleDrop}
      className={`spatial-universe relative h-full w-full overflow-hidden select-none ${
        dragging ? 'cursor-grabbing' : 'cursor-default'
      }`}
    >
      {dropGhost && (
        <div className="pointer-events-none fixed inset-0 z-30">
          <div className="absolute inset-4 rounded-[28px] border border-dashed border-[#3f76ff]/45 bg-[#eff4ff]/20 backdrop-blur-[1px]" />
          <div
            style={{ left: dropGhost.screenX, top: dropGhost.screenY }}
            className="absolute -translate-x-1/2 -translate-y-1/2 flex w-[248px] flex-col items-center rounded-2xl border border-[#93b4ff] bg-white/94 px-4 py-4 text-center shadow-lg backdrop-blur-md"
          >
            <Upload className="h-4 w-4 text-[#3f76ff]" />
            <div className="mt-2 text-[12px] font-semibold text-[#0f172a]">
              松手在此挂载设计文档节点
            </div>
            <div className="mt-0.5 text-[10.5px] text-[#64748b]">
              Moot 将自动理解并关联至当前子空间 DAG
            </div>
          </div>
        </div>
      )}
      {/* Top-Center Quiet Spatial Context Pill */}
      <div className="pointer-events-none absolute left-1/2 top-4 z-20 -translate-x-1/2">
        <div className="inline-flex items-center gap-2 rounded-full border border-[#e2e8f0] bg-white/86 px-3.5 py-1 text-[11px] text-[#64748b] shadow-2xs backdrop-blur-md">
          {drillDomain ? (
            <>
              <span className="font-semibold text-[#0f172a]">{drillDomain.name}</span>
              <span className="text-[#cbd5e1]">·</span>
              <span>{drillComponents.length} 子模块 · 点击支撑任务徽章可继续下钻</span>
            </>
          ) : (
            <>
              <span className="font-semibold text-[#0f172a]">
                系统领域架构 v{architecture.version}
              </span>
              <span className="text-[#cbd5e1]">·</span>
              <span>双击任意领域进入内部子模块空间</span>
            </>
          )}
        </div>
      </div>

      {/* Infinite Pan & Zoom Layer */}
      <div
        className="absolute inset-0 origin-top-left"
        style={{ transform: `translate(${pan.x}px, ${pan.y}px) scale(${zoom})` }}
      >
        {/* Animated SVG Data Flow Layer */}
        <svg className="pointer-events-none absolute inset-0 z-10 h-[1800px] w-[2600px] overflow-visible">
          <defs>
            {(Object.entries(EDGE_STYLE) as Array<[EdgeKind, (typeof EDGE_STYLE)[EdgeKind]]>).map(
              ([kind, st]) => (
                <marker
                  key={kind}
                  id={`sp-arch-arr-${kind}`}
                  viewBox="0 0 10 10"
                  refX="8"
                  refY="5"
                  markerWidth="6"
                  markerHeight="6"
                  orient="auto"
                >
                  <path d="M 0 1.2 L 8.5 5 L 0 8.8 z" fill={st.stroke} />
                </marker>
              )
            )}
          </defs>

          {routed.map(({ edge, pathD }) => {
            const st = EDGE_STYLE[edge.kind] || EDGE_STYLE.api;
            const isHighlighted =
              workingArchitecture ||
              hoveredId === edge.from ||
              hoveredId === edge.to ||
              selectedEntityId === edge.from ||
              selectedEntityId === edge.to ||
              updatedEntityIds.has(edge.from) ||
              updatedEntityIds.has(edge.to);

            return (
              <g key={edge.id}>
                {isHighlighted && (
                  <path
                    d={pathD}
                    fill="none"
                    stroke={st.stroke}
                    strokeWidth={6}
                    strokeOpacity={0.14}
                  />
                )}
                <path
                  d={pathD}
                  fill="none"
                  stroke={st.stroke}
                  strokeWidth={isHighlighted ? 2.2 : 1.6}
                  strokeDasharray={st.dash || '8 8'}
                  strokeOpacity={isHighlighted ? 0.92 : 0.65}
                  markerEnd={`url(#sp-arch-arr-${edge.kind})`}
                  className={workingArchitecture ? 'spatial-flow-dash-fast' : 'spatial-flow-dash'}
                />
                <circle r={isHighlighted ? 3.5 : 2.6} fill={st.stroke} opacity={0.9}>
                  <animateMotion
                    dur={workingArchitecture ? '1.3s' : '3.4s'}
                    repeatCount="indefinite"
                    path={pathD}
                  />
                </circle>
              </g>
            );
          })}
        </svg>

        {/* LEVEL 0: Floating Domain Cards */}
        {!drillDomain &&
          architecture.domains.map((domain) => {
            const theme = DOMAIN_THEME[domain.color_token] || DOMAIN_THEME.linen;
            const domainTasks = tasksByDomain.get(domain.id) || [];
            const doneCount = domainTasks.filter((t) => t.status === 'done').length;
            const pct = domainTasks.length ? Math.round((doneCount / domainTasks.length) * 100) : 0;
            const compCount = domain.components?.length || 0;
            const hasConflict = conflictDomains.has(domain.id);
            const isSelected = selectedEntityId === domain.id;
            const isUpdated = updatedEntityIds.has(domain.id);
            const hasSpecificDomainWork = architecture.domains.some(
              (d) =>
                workingEntityIds.has(d.id) ||
                (d.components || []).some((c) => workingEntityIds.has(c.id))
            );
            const isWorking =
              workingEntityIds.has(domain.id) ||
              (domain.components || []).some((c) => workingEntityIds.has(c.id)) ||
              (workingArchitecture && !hasSpecificDomainWork);

            return (
              <div
                key={domain.id}
                role="button"
                tabIndex={0}
                data-spatial-interactive="true"
                data-spatial-domain={domain.id}
                onMouseEnter={() => setHoveredId(domain.id)}
                onMouseLeave={() => setHoveredId(null)}
                onClick={() => onSelectEntity(domain.id, domain.name, 'domain')}
                onDoubleClick={() => onEnterDomain(domain.id)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') onEnterDomain(domain.id);
                }}
                style={{
                  left: domain.position.x,
                  top: domain.position.y,
                  width: NODE_W,
                  minHeight: NODE_H,
                }}
                className={`spatial-card absolute z-20 flex cursor-pointer flex-col justify-between rounded-2xl p-4 text-left ${
                  isWorking
                    ? 'spatial-node-working'
                    : isUpdated
                    ? 'spatial-node-updated'
                    : isSelected
                    ? 'ring-2 ring-[#3f76ff] ring-offset-2 ring-offset-[#f7f8fc] border-[#3f76ff]'
                    : hasConflict
                    ? 'border-[#fca5a5]'
                    : ''
                }`}
              >
                <div
                  className="absolute inset-x-0 top-0 h-[3px] rounded-t-2xl"
                  style={{ backgroundColor: theme.accent }}
                />

                <div>
                  <div className="flex items-center justify-between gap-2">
                    <span
                      className="rounded-md px-1.5 py-0.5 text-[10px] font-medium"
                      style={{ backgroundColor: theme.soft, color: theme.badge }}
                    >
                      {LAYER_LABELS[domain.layer || 'domain'] || '业务域'}
                    </span>
                    <div className="flex items-center gap-1.5">
                      {hasConflict && (
                        <span className="inline-flex items-center gap-0.5 rounded-full bg-[#fef2f2] px-1.5 py-0.5 text-[10px] font-medium text-[#dc2626]">
                          <AlertTriangle className="h-2.5 w-2.5" />
                          冲突
                        </span>
                      )}
                      {isWorking && <Loader2 className="h-3 w-3 animate-spin text-[#3f76ff]" />}
                      <span className="text-[11px] font-medium text-[#64748b]">{domain.owner}</span>
                    </div>
                  </div>

                  <h3 className="mt-2 text-[14.5px] font-semibold text-[#0f172a]">{domain.name}</h3>
                  <p className="mt-1 line-clamp-2 text-[11.5px] leading-relaxed text-[#64748b]">
                    {domain.responsibility}
                  </p>
                </div>

                <div className="mt-3 space-y-2 border-t border-[#f1f5f9] pt-2.5">
                  <div className="flex items-center gap-2">
                    <div className="h-1.5 flex-1 overflow-hidden rounded-full bg-[#f1f5f9]">
                      <div
                        className="h-full rounded-full transition-all"
                        style={{ width: `${pct}%`, backgroundColor: theme.accent }}
                      />
                    </div>
                    <span className="font-studio-mono shrink-0 text-[10.5px] text-[#64748b]">
                      {doneCount}/{domainTasks.length} 任务
                    </span>
                  </div>

                  <div className="flex items-center justify-between text-[11px]">
                    <span className="font-studio-mono truncate text-[10px] text-[#94a3b8]">
                      {domain.code_roots[0] || domain.id}
                    </span>
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        onEnterDomain(domain.id);
                      }}
                      className="ml-2 inline-flex shrink-0 items-center gap-0.5 font-medium text-[#3f76ff] hover:underline"
                    >
                      {compCount > 0 ? `${compCount} 子模块` : '细化'}
                      <ArrowUpRight className="h-3.5 w-3.5" />
                    </button>
                  </div>
                </div>
              </div>
            );
          })}

        {/* LEVEL 1: Floating Internal Sub-Module Cards with Clickable Supporting Tasks */}
        {drillDomain &&
          drillComponents.map((comp) => {
            const kindMeta = COMPONENT_KIND_STYLE[comp.kind] || COMPONENT_KIND_STYLE.service;
            const compTasks = comp.supporting_task_ids
              .map((id) => taskMap.get(id))
              .filter(Boolean) as TaskMemo[];
            const isSelected = selectedEntityId === comp.id;
            const isUpdated = updatedEntityIds.has(comp.id) || updatedEntityIds.has(drillDomain.id);
            const hasSpecificCompWork = drillComponents.some((c) => workingEntityIds.has(c.id));
            const isWorkingComp =
              workingEntityIds.has(comp.id) ||
              (workingEntityIds.has(drillDomain.id) && !hasSpecificCompWork);

            return (
              <div
                key={comp.id}
                role="button"
                tabIndex={0}
                data-spatial-interactive="true"
                data-spatial-component={comp.id}
                onMouseEnter={() => setHoveredId(comp.id)}
                onMouseLeave={() => setHoveredId(null)}
                onClick={() => onSelectEntity(comp.id, comp.name, 'component')}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') onSelectEntity(comp.id, comp.name, 'component');
                }}
                style={{
                  left: comp.position.x,
                  top: comp.position.y,
                  width: COMP_W,
                  minHeight: COMP_H,
                }}
                className={`spatial-card absolute z-20 flex cursor-pointer flex-col justify-between rounded-2xl p-4 text-left ${
                  isWorkingComp
                    ? 'spatial-node-working'
                    : isUpdated
                    ? 'spatial-node-updated'
                    : isSelected
                    ? 'ring-2 ring-[#3f76ff] ring-offset-2 ring-offset-[#f7f8fc] border-[#3f76ff]'
                    : ''
                }`}
              >
                <div
                  className="absolute inset-x-0 top-0 h-[3px] rounded-t-2xl"
                  style={{ backgroundColor: kindMeta.accent }}
                />

                <div>
                  <div className="flex items-center justify-between gap-2">
                    <span
                      className="rounded-md px-1.5 py-0.5 text-[10px] font-medium"
                      style={{ backgroundColor: kindMeta.soft, color: kindMeta.text }}
                    >
                      {kindMeta.label}
                    </span>
                    <span className="font-studio-mono text-[10px] text-[#94a3b8]">
                      {compTasks.length} 项支撑任务
                    </span>
                  </div>

                  <h3 className="mt-2 text-[14.5px] font-semibold text-[#0f172a]">{comp.name}</h3>
                  <p className="mt-1 line-clamp-2 text-[11.5px] leading-relaxed text-[#64748b]">
                    {comp.responsibility}
                  </p>
                </div>

                <div className="mt-3 space-y-2 border-t border-[#f1f5f9] pt-2.5">
                  {comp.code_paths[0] && (
                    <div className="font-studio-mono truncate text-[10px] text-[#64748b]">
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
                            onEnterTask(t.id);
                          }}
                          title={`进入任务 ${t.id}：${t.handwritten_summary}`}
                          className="inline-flex items-center gap-1 rounded-lg border border-[#e2e8f0] bg-[#f8fafc] px-2 py-0.5 text-[10.5px] font-medium text-[#0f172a] transition hover:border-[#3f76ff] hover:bg-white hover:text-[#3f76ff]"
                        >
                          <PlaneStatusIcon status={t.status} className="h-2.5 w-2.5" />
                          <span className="font-studio-mono whitespace-nowrap">{t.id}</span>
                          <span className="text-[#64748b]">{t.assignee}</span>
                          <ArrowUpRight className="h-2.5 w-2.5 text-[#94a3b8]" />
                        </button>
                      ))
                    ) : (
                      <span className="text-[10.5px] text-[#94a3b8]">
                        底部对话可让 Moot 拆分支撑任务
                      </span>
                    )}
                  </div>
                </div>
              </div>
            );
          })}

        {/* Dynamically Attached Design / Dev Document Nodes inside L1/L2 Space */}
        {attachedDocNodes.map((docNode) => {
          const analyzing = docNode.status === 'analyzing' || workingEntityIds.has(docNode.id);
          const updated = updatedEntityIds.has(docNode.id);
          return (
            <div
              key={docNode.id}
              role="button"
              tabIndex={0}
              data-spatial-interactive="true"
              data-spatial-node-id={docNode.id}
              data-working={analyzing ? 'true' : 'false'}
              onDoubleClick={() => onEnterDocument?.(docNode.id)}
              onClick={() => onEnterDocument?.(docNode.id)}
              onKeyDown={(e) => {
                if (e.key === 'Enter') onEnterDocument?.(docNode.id);
              }}
              style={{
                left: docNode.position.x,
                top: docNode.position.y,
                width: docNode.size?.w || 272,
                minHeight: docNode.size?.h || 176,
              }}
              className={`spatial-card absolute z-20 flex cursor-pointer flex-col justify-between rounded-2xl p-4 text-left ${
                analyzing ? 'spatial-node-working' : updated ? 'spatial-node-updated' : ''
              }`}
            >
              <div className="absolute inset-x-0 top-0 h-[3px] rounded-t-2xl bg-gradient-to-r from-[#3f76ff] to-[#16a34a]" />
              <div>
                <div className="flex items-center justify-between gap-2">
                  <span className="inline-flex items-center gap-1 rounded-md bg-[#eff4ff] px-1.5 py-0.5 text-[10px] font-medium text-[#2557d6]">
                    <FileText className="h-3 w-3" />
                    {docNode.subtitle || '设计文档'}
                  </span>
                  {analyzing && <Loader2 className="h-3 w-3 animate-spin text-[#3f76ff]" />}
                </div>
                <h3 className="mt-2 line-clamp-1 text-[13.5px] font-semibold text-[#0f172a]">
                  {docNode.title}
                </h3>
                <p className="mt-1 line-clamp-2 text-[11px] leading-relaxed text-[#64748b]">
                  {analyzing
                    ? 'Moot 正在理解内容并更新关联…'
                    : String(docNode.config?.summary || '双击进入画廊级文档阅读')}
                </p>
              </div>
              <div className="mt-3 flex items-center justify-between border-t border-[#f1f5f9] pt-2 text-[10.5px]">
                <span className="font-studio-mono truncate text-[#94a3b8]">
                  {String(docNode.config?.fileName || docNode.id)}
                </span>
                <span className="inline-flex shrink-0 items-center gap-0.5 font-medium text-[#3f76ff]">
                  阅读
                  <ArrowUpRight className="h-3 w-3" />
                </span>
              </div>
            </div>
          );
        })}

        {/* Floating Edge Labels */}
        {routed.map(({ edge, labelX, labelY }) => (
          <div
            key={`lbl-${edge.id}`}
            style={{ left: labelX, top: labelY }}
            className="pointer-events-none absolute z-30 -translate-x-1/2 -translate-y-1/2 whitespace-nowrap rounded-full border border-[#e2e8f0] bg-white/95 px-2.5 py-0.5 text-[10.5px] font-medium text-[#475569] shadow-2xs"
          >
            {edge.label}
          </div>
        ))}
      </div>
    </div>
  );
}
