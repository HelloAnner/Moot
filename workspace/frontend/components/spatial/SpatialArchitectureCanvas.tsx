'use client';

import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  ArrowUpRight,
  Boxes,
  ChevronDown,
  FileCode2,
  FileText,
  Layers,
  Loader2,
  Search,
  Sparkles,
  Upload,
  X,
} from 'lucide-react';
import type {
  ArchitectureComponent,
  ArchitectureDoc,
  ArchitectureDomain,
  ComponentKind,
  DocumentSummary,
  DomainColorToken,
  EdgeKind,
  ScopeConflict,
  SpatialFlowEdge,
  SpatialFlowNode,
  TaskMemo,
} from '@/lib/moot-studio-types';
import {
  computeSpatialLayout,
  findOverlappingNodePairs,
  routeSpatialEdges,
  type LayoutEdgeInput,
  type LayoutNodeInput,
  type RoutedSpatialEdge,
} from '@/lib/spatial-layout';
import { PlaneStatusIcon } from '../studio/PlaneStatusIcon';
import { useStageViewport } from './useStageViewport';

interface SpatialArchitectureCanvasProps {
  architecture: ArchitectureDoc;
  tasks: TaskMemo[];
  conflicts: ScopeConflict[];
  attachedDocNodes?: SpatialFlowNode[];
  attachedDocEdges?: SpatialFlowEdge[];
  domainDocCounts?: Record<string, number>;
  documentSummaries?: Record<string, DocumentSummary>;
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
  onEnterContracts?: () => void;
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

const ARCH_LAYER_RANK: Record<string, number> = {
  experience: 0,
  orchestration: 1,
  domain: 1,
  foundation: 2,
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
  event: { stroke: '#6366f1', dash: '5 5' },
  data: { stroke: '#0d9488' },
  shared: { stroke: '#64748b', dash: '4 5' },
};

const NODE_W = 282;
const NODE_H = 176;
const COMP_W = 290;
const COMP_H = 184;
const DOC_W = 264;
const DOC_H = 148;

function shortOwner(name: string): string {
  const clean = name.replace(/[（(][^）)]*[）)]/g, '').trim();
  return clean || name.trim();
}

function formatCharsShort(chars: number): string {
  if (chars >= 10000) return `${(chars / 10000).toFixed(1)}万 字`;
  if (chars >= 1000) return `${(chars / 1000).toFixed(1)}k 字`;
  return `${chars} 字`;
}

export function SpatialArchitectureCanvas({
  architecture,
  tasks,
  conflicts,
  attachedDocNodes = [],
  attachedDocEdges = [],
  domainDocCounts = {},
  documentSummaries = {},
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
  onEnterContracts,
  onDropFiles,
  onTriggerMootPrompt,
}: SpatialArchitectureCanvasProps) {
  const containerRef = useRef<HTMLDivElement>(null);
  const [hoveredId, setHoveredId] = useState<string | null>(null);
  const [selectedDocId, setSelectedDocId] = useState<string | null>(null);
  const [dossierOpen, setDossierOpen] = useState(false);
  const [dropGhost, setDropGhost] = useState<{ screenX: number; screenY: number } | null>(null);
  const [domainViewMode, setDomainViewMode] = useState<'graph' | 'docs'>(() =>
    drillDomainId && attachedDocNodes.length >= 6 ? 'docs' : 'graph'
  );
  const [docQuery, setDocQuery] = useState('');

  useEffect(() => {
    setDomainViewMode(drillDomainId && attachedDocNodes.length >= 6 ? 'docs' : 'graph');
    setDocQuery('');
  }, [drillDomainId, attachedDocNodes.length]);

  const taskMap = useMemo(() => new Map(tasks.map((t) => [t.id, t])), [tasks]);
  const domainMap = useMemo(
    () => new Map(architecture.domains.map((d) => [d.id, d])),
    [architecture.domains]
  );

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

  const domainRelatedEdges = useMemo(() => {
    if (!drillDomain) return [];
    return architecture.edges.filter(
      (e) => e.from === drillDomain.id || e.to === drillDomain.id
    );
  }, [architecture.edges, drillDomain]);

  const domainContracts = useMemo(() => {
    const refs = new Set<string>();
    for (const e of domainRelatedEdges) {
      if (e.contract_ref) refs.add(e.contract_ref);
    }
    for (const t of tasksByDomain.get(drillDomain?.id || '') || []) {
      for (const ref of t.contract_refs || []) refs.add(ref);
    }
    return Array.from(refs);
  }, [domainRelatedEdges, tasksByDomain, drillDomain]);

  const totalDomainDocs = useMemo(
    () => Object.values(domainDocCounts).reduce((a, b) => a + b, 0) + attachedDocNodes.length,
    [domainDocCounts, attachedDocNodes.length]
  );

  const rawStructural = drillDomain ? drillDomain.components || [] : architecture.domains;
  const activeEdges = drillDomain ? drillDomain.internal_edges || [] : architecture.edges;
  const activeW = drillDomain ? COMP_W : NODE_W;
  const activeH = drillDomain ? COMP_H : NODE_H;

  // Deterministic zero-overlap safety pass: honors persisted layout when collision-free,
  // and auto-computes clean spatial DAG / L2 domain shelf positions if any cards overlap.
  const { positionedDomains, positionedComponents, positionedDocs } = useMemo(() => {
    const rawRects = [
      ...rawStructural.map((n) => ({
        id: n.id,
        x: n.position?.x ?? 0,
        y: n.position?.y ?? 0,
        w: activeW,
        h: activeH,
      })),
      ...attachedDocNodes.map((d) => ({
        id: d.id,
        x: d.position?.x ?? 0,
        y: d.position?.y ?? 0,
        w: d.size?.w || DOC_W,
        h: d.size?.h || DOC_H,
      })),
    ];

    const hasBadCoords = rawRects.some(
      (r) => !Number.isFinite(r.x) || !Number.isFinite(r.y)
    );
    const overlaps = findOverlappingNodePairs(rawRects, 14);

    if (!hasBadCoords && overlaps.length === 0) {
      return {
        positionedDomains: drillDomain ? [] : (architecture.domains as ArchitectureDomain[]),
        positionedComponents: drillDomain ? (drillDomain.components || []) : [],
        positionedDocs: attachedDocNodes,
      };
    }

    const layoutNodes: LayoutNodeInput[] = [
      ...rawStructural.map((n) => ({
        id: n.id,
        type: drillDomain ? 'arch_component' : 'arch_domain',
        position: n.position,
        size: { w: activeW, h: activeH },
        rankHint:
          !drillDomain && 'layer' in n && n.layer ? ARCH_LAYER_RANK[n.layer] : undefined,
      })),
      ...attachedDocNodes.map((d) => ({
        id: d.id,
        type: d.type,
        position: d.position,
        size: { w: d.size?.w || DOC_W, h: d.size?.h || DOC_H },
      })),
    ];
    const layoutEdges: LayoutEdgeInput[] = [
      ...activeEdges.map((e) => ({
        id: e.id,
        from: e.from,
        to: e.to,
        label: e.label,
        kind: e.kind,
      })),
      ...attachedDocEdges.map((e) => ({
        id: e.id,
        from: e.from,
        to: e.to,
        label: e.label,
        kind: e.kind,
        color: e.color,
        dashed: e.dashed,
      })),
    ];

    const computed = computeSpatialLayout({
      mode: drillDomain ? 'l2-domain' : 'dag',
      nodes: layoutNodes,
      edges: layoutEdges,
      gapX: drillDomain ? 156 : 112,
      gapY: 50,
      defaultWidth: activeW,
      defaultHeight: activeH,
    });

    const mapPos = <T extends { id: string; position: { x: number; y: number } }>(items: T[]): T[] =>
      items.map((item) => {
        const p = computed.positions.get(item.id);
        return p ? { ...item, position: { x: p.x, y: p.y } } : item;
      });

    return {
      positionedDomains: drillDomain ? [] : mapPos(architecture.domains),
      positionedComponents: drillDomain ? mapPos(drillDomain.components || []) : [],
      positionedDocs: mapPos(attachedDocNodes),
    };
  }, [
    architecture.domains,
    drillDomain,
    rawStructural,
    attachedDocNodes,
    activeEdges,
    attachedDocEdges,
    activeW,
    activeH,
  ]);

  const activeStructural = drillDomain ? positionedComponents : positionedDomains;

  const routed: RoutedSpatialEdge[] = useMemo(() => {
    const rects = [
      ...activeStructural.map((n) => ({
        id: n.id,
        type: drillDomain ? 'arch_component' : 'arch_domain',
        x: n.position.x,
        y: n.position.y,
        w: activeW,
        h: activeH,
      })),
      ...positionedDocs.map((d) => ({
        id: d.id,
        type: d.type,
        x: d.position.x,
        y: d.position.y,
        w: d.size?.w || DOC_W,
        h: d.size?.h || DOC_H,
      })),
    ];
    const edgeInputs: LayoutEdgeInput[] = [
      ...activeEdges.map((e) => ({
        id: e.id,
        from: e.from,
        to: e.to,
        label: e.label,
        kind: e.kind,
      })),
      ...attachedDocEdges.map((e) => ({
        id: e.id,
        from: e.from,
        to: e.to,
        label: e.label,
        kind: e.kind,
        color: e.color,
        dashed: e.dashed,
      })),
    ];
    return routeSpatialEdges(rects, edgeInputs, {
      mode: drillDomain ? 'l2-domain' : 'dag',
      laneOffset: 24,
      corridorClearance: 36,
      obstaclePad: 6,
    });
  }, [activeStructural, activeEdges, activeW, activeH, positionedDocs, attachedDocEdges, drillDomain]);

  // Compute world-space shelf header coordinates for L2 attached design documents
  const docShelfHeader = useMemo(() => {
    if (!drillDomain || positionedDocs.length === 0) return null;
    let minX = Infinity;
    let maxX = -Infinity;
    let minY = Infinity;
    for (const d of positionedDocs) {
      minX = Math.min(minX, d.position.x);
      maxX = Math.max(maxX, d.position.x + (d.size?.w || DOC_W));
      minY = Math.min(minY, d.position.y);
    }
    return { x: minX, y: minY - 40, width: Math.max(320, maxX - minX) };
  }, [drillDomain, positionedDocs]);

  const layoutPositionsKey = [
    ...activeStructural.map((n) => `${n.id}:${n.position.x},${n.position.y}`),
    ...positionedDocs.map((d) => `${d.id}:${d.position.x},${d.position.y}`),
  ].join('|');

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
      if (activeStructural.length === 0 && positionedDocs.length === 0) return null;
      let minX = Infinity;
      let minY = Infinity;
      let maxX = -Infinity;
      let maxY = -Infinity;
      for (const n of activeStructural) {
        minX = Math.min(minX, n.position.x);
        minY = Math.min(minY, n.position.y);
        maxX = Math.max(maxX, n.position.x + activeW);
        maxY = Math.max(maxY, n.position.y + activeH);
      }
      for (const d of positionedDocs) {
        const dw = d.size?.w || DOC_W;
        const dh = d.size?.h || DOC_H;
        minX = Math.min(minX, d.position.x);
        minY = Math.min(minY, d.position.y);
        maxX = Math.max(maxX, d.position.x + dw);
        maxY = Math.max(maxY, d.position.y + dh);
      }
      if (docShelfHeader) {
        minY = Math.min(minY, docShelfHeader.y - 8);
      }
      // Reserve quiet breathing room for hover-revealed outer corridors
      const framedMinY = minY - 44;
      const framedMaxY = maxY + 36;
      return {
        minX: minX - 24,
        minY: framedMinY,
        contentW: Math.max(maxX - minX + 48, 420),
        contentH: Math.max(framedMaxY - framedMinY, 280),
        padX: 88,
        padTop: 124,
        padBottom: 146,
        minScale: 0.42,
        maxScale: 1.0,
      };
    },
    [drillDomainId, layoutPositionsKey],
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

  // Empty state for L1 or L2 (only when BOTH components and attached docs are absent)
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

  if (drillDomain && positionedComponents.length === 0 && positionedDocs.length === 0) {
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
            让 Moot 结合当前 PRD 与本域支撑任务，实时绘制该领域的内部模块数据流图，或直接拖入本地设计文档。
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

  const activeFocusId = hoveredId || selectedDocId || selectedEntityId;
  const denseGraph = routed.length > 5;
  const docIdSet = new Set(positionedDocs.map((d) => d.id));
  const drillTheme = drillDomain
    ? DOMAIN_THEME[drillDomain.color_token] || DOMAIN_THEME.linen
    : null;

  return (
    <div
      ref={containerRef}
      onMouseDown={(e) =>
        handleStageMouseDown(e, () => {
          onSelectEntity(null);
          setSelectedDocId(null);
          setDossierOpen(false);
        })
      }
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

      {/* Sub-Header Quiet Spatial Context Pill (+ Interactive L2 Boundary & Doc Directory Toggle) */}
      <div
        data-spatial-interactive="true"
        className="absolute left-1/2 top-[62px] z-20 flex -translate-x-1/2 flex-col items-center"
      >
        <div className="inline-flex items-center gap-2 rounded-full border border-[#e2e8f0] bg-white/90 px-3.5 py-1.5 text-[11px] text-[#64748b] shadow-2xs backdrop-blur-md">
          {drillDomain ? (
            <>
              <span
                className="h-2 w-2 shrink-0 rounded-full"
                style={{ backgroundColor: drillTheme?.accent || '#3f76ff' }}
              />
              <span className="font-semibold text-[#0f172a]">{drillDomain.name}</span>
              <span className="text-[#cbd5e1]">·</span>
              <span>{shortOwner(drillDomain.owner)}</span>
              {positionedDocs.length > 0 && (
                <>
                  <span className="text-[#cbd5e1]">·</span>
                  <div className="flex items-center gap-0.5 rounded-full bg-[#f1f5f9] p-0.5 text-[10.5px]">
                    <button
                      type="button"
                      data-testid="btn-domain-mode-graph"
                      onClick={() => setDomainViewMode('graph')}
                      className={`rounded-full px-2 py-0.5 font-medium transition ${
                        domainViewMode === 'graph'
                          ? 'bg-white text-[#0f172a] shadow-2xs'
                          : 'text-[#64748b] hover:text-[#0f172a]'
                      }`}
                    >
                      空间拓扑
                    </button>
                    <button
                      type="button"
                      data-testid="btn-domain-mode-docs"
                      onClick={() => setDomainViewMode('docs')}
                      className={`rounded-full px-2 py-0.5 font-medium transition ${
                        domainViewMode === 'docs'
                          ? 'bg-white text-[#0f172a] shadow-2xs'
                          : 'text-[#64748b] hover:text-[#0f172a]'
                      }`}
                    >
                      文档目录 ({positionedDocs.length})
                    </button>
                  </div>
                </>
              )}
              <span className="text-[#cbd5e1]">·</span>
              <button
                type="button"
                onClick={() => setDossierOpen((v) => !v)}
                className="inline-flex items-center gap-1 rounded-full bg-[#f8fafc] px-2 py-0.5 text-[10.5px] font-medium text-[#334155] transition hover:bg-[#eff4ff] hover:text-[#2557d6]"
              >
                <FileCode2 className="h-3 w-3 text-[#3f76ff]" />
                <span>边界 ({domainContracts.length})</span>
                <ChevronDown
                  className={`h-3 w-3 transition-transform ${dossierOpen ? 'rotate-180' : ''}`}
                />
              </button>
            </>
          ) : (
            <>
              <span className="font-semibold text-[#0f172a]">
                系统领域架构 v{architecture.version}
              </span>
              <span className="text-[#cbd5e1]">·</span>
              <span className="tabular-nums">
                {positionedDomains.length} 领域 · {architecture.edges.length} 跨层依赖
                {totalDomainDocs > 0 ? ` · ${totalDomainDocs} 篇设计文档` : ''}
              </span>
              <span className="hidden text-[#cbd5e1] md:inline">·</span>
              <span className="hidden md:inline">悬停卡片查看跨层流向，双击进入领域</span>
            </>
          )}
        </div>

        {/* Collapsible L2 Domain Boundary & Related Contracts Glass Card */}
        {drillDomain && dossierOpen && (
          <div className="mt-2 w-[min(640px,90vw)] rounded-2xl border border-[#e2e8f0] bg-white/96 p-4 text-left shadow-xl backdrop-blur-xl">
            <div className="flex items-start justify-between gap-3">
              <div className="min-w-0">
                <div className="text-[11px] font-medium text-[#94a3b8]">领域职责边界</div>
                <p className="mt-1 text-xs leading-relaxed text-[#334155]">
                  {drillDomain.responsibility}
                </p>
              </div>
              {onEnterContracts && (
                <button
                  type="button"
                  onClick={onEnterContracts}
                  className="inline-flex shrink-0 items-center gap-1 rounded-full border border-[#c7d8ff] bg-[#eff4ff] px-2.5 py-1 text-[10.5px] font-medium text-[#2557d6] hover:bg-[#dbe7ff]"
                >
                  全部共享契约
                  <ArrowUpRight className="h-3 w-3" />
                </button>
              )}
            </div>

            {drillDomain.code_roots.length > 0 && (
              <div className="mt-3 flex flex-wrap items-center gap-1.5">
                <span className="text-[10.5px] text-[#94a3b8]">代码边界</span>
                {drillDomain.code_roots.map((root) => (
                  <code
                    key={root}
                    className="font-studio-mono rounded-md bg-[#f8fafc] px-2 py-0.5 text-[10.5px] text-[#475569] ring-1 ring-[#e2e8f0]"
                  >
                    {root}
                  </code>
                ))}
              </div>
            )}

            {domainRelatedEdges.length > 0 && (
              <div className="mt-3 border-t border-[#f1f5f9] pt-2.5">
                <div className="text-[10.5px] text-[#94a3b8]">跨领域依赖与契约</div>
                <div className="mt-1.5 flex flex-wrap gap-1.5">
                  {domainRelatedEdges.map((e) => {
                    const isOut = e.from === drillDomain.id;
                    const peerId = isOut ? e.to : e.from;
                    const peer = domainMap.get(peerId);
                    return (
                      <button
                        key={e.id}
                        type="button"
                        onClick={() => {
                          setDossierOpen(false);
                          onEnterDomain(peerId);
                        }}
                        className="inline-flex items-center gap-1 rounded-full border border-[#e2e8f0] bg-[#f8fafc] px-2.5 py-0.5 text-[10.5px] text-[#334155] transition hover:border-[#3f76ff] hover:bg-white hover:text-[#2557d6]"
                      >
                        <span className="text-[#94a3b8]">{isOut ? '→' : '←'}</span>
                        <span className="font-medium">{peer?.name || peerId}</span>
                        <span className="text-[#94a3b8]">· {e.label}</span>
                        {e.contract_ref && (
                          <span className="font-studio-mono text-[9.5px] text-[#3f76ff]">
                            #{e.contract_ref}
                          </span>
                        )}
                      </button>
                    );
                  })}
                </div>
              </div>
            )}
          </div>
        )}
      </div>

      {/* Clean Swan Song Floating Document Directory for Multi-Doc Domains (e.g. 6-20+ specs) */}
      {drillDomain && domainViewMode === 'docs' && positionedDocs.length > 0 ? (() => {
        const q = docQuery.trim().toLowerCase();
        const filteredDocs = q
          ? positionedDocs.filter((d) => {
              const sum = documentSummaries[d.id];
              const hay = `${d.title} ${d.subtitle || ''} ${d.config?.fileName || ''} ${d.config?.summary || ''} ${sum?.summary || ''}`.toLowerCase();
              return hay.includes(q);
            })
          : positionedDocs;

        return (
          <div
            data-spatial-interactive="true"
            data-testid="domain-doc-directory"
            onMouseDown={(e) => e.stopPropagation()}
            className="moot-scroll relative z-10 h-full w-full overflow-y-auto px-6 pb-36 pt-32 select-text"
          >
            <div className="mx-auto max-w-[920px] space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-3 px-1">
                <div>
                  <div className="text-xs font-semibold text-[#0f172a]">
                    {drillDomain.name} · 设计与规格目录 ({filteredDocs.length}/{positionedDocs.length})
                  </div>
                  <div className="mt-0.5 text-[11px] text-[#94a3b8]">
                    点击任意文档进入画廊阅读，或直接拖入 .md 文件挂载到此领域
                  </div>
                </div>
                <div className="flex items-center gap-1.5 rounded-full border border-[#e2e8f0] bg-white/92 px-3 py-1.5 shadow-2xs backdrop-blur">
                  <Search className="h-3.5 w-3.5 text-[#94a3b8]" />
                  <input
                    value={docQuery}
                    onChange={(e) => setDocQuery(e.target.value)}
                    placeholder="筛选文档标题或关键词…"
                    className="w-[180px] bg-transparent text-xs text-[#0f172a] placeholder:text-[#94a3b8] focus:outline-none"
                  />
                  {docQuery && (
                    <button
                      type="button"
                      onClick={() => setDocQuery('')}
                      className="text-[#94a3b8] hover:text-[#0f172a]"
                    >
                      <X className="h-3.5 w-3.5" />
                    </button>
                  )}
                </div>
              </div>

              <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
                {filteredDocs.map((docNode) => {
                  const analyzing =
                    docNode.status === 'analyzing' || workingEntityIds.has(docNode.id);
                  const docSummary = documentSummaries[docNode.id] || null;
                  return (
                    <button
                      key={docNode.id}
                      type="button"
                      data-testid={`domain-doc-row-${docNode.id}`}
                      onClick={() => onEnterDocument?.(docNode.id)}
                      className={`spatial-card-swan group flex flex-col justify-between rounded-2xl p-4 text-left transition hover:-translate-y-0.5 hover:border-[#cbd5e1] ${
                        analyzing ? 'spatial-node-working' : ''
                      }`}
                    >
                      <div>
                        <div className="flex items-center justify-between gap-2">
                          <span className="inline-flex min-w-0 items-center gap-1.5 text-[11px] font-medium text-[#64748b]">
                            <FileText className="h-3.5 w-3.5 shrink-0 text-[#3f76ff]" />
                            <span className="truncate font-studio-mono">
                              {String(docNode.config?.fileName || docNode.subtitle || docNode.id)}
                            </span>
                          </span>
                          {analyzing ? (
                            <Loader2 className="h-3 w-3 shrink-0 animate-spin text-[#3f76ff]" />
                          ) : docSummary ? (
                            <span className="shrink-0 text-[10.5px] text-[#94a3b8] tabular-nums">
                              {docSummary.sectionCount} 节 · {formatCharsShort(docSummary.totalChars)}
                            </span>
                          ) : null}
                        </div>
                        <div className="mt-1.5 text-[13.5px] font-semibold text-[#0f172a] group-hover:text-[#2557d6]">
                          {docNode.title}
                        </div>
                        <p className="mt-1 line-clamp-2 text-[11.5px] leading-relaxed text-[#64748b]">
                          {analyzing
                            ? 'Moot 正在理解内容并更新关联…'
                            : String(
                                docNode.config?.summary ||
                                  docSummary?.summary ||
                                  '点击阅读完整规格与关联实体'
                              )}
                        </p>
                      </div>
                      <div className="mt-3 flex items-center justify-between border-t border-[#f1f5f9] pt-2 text-[11px] text-[#94a3b8]">
                        <span>{docNode.subtitle || '设计文档'}</span>
                        <span className="inline-flex items-center gap-0.5 font-medium text-[#3f76ff]">
                          打开阅读
                          <ArrowUpRight className="h-3 w-3" />
                        </span>
                      </div>
                    </button>
                  );
                })}
              </div>

              {filteredDocs.length === 0 && (
                <div className="spatial-card-swan rounded-2xl px-6 py-10 text-center text-xs text-[#64748b]">
                  未找到包含「{docQuery}」的文档
                </div>
              )}
            </div>
          </div>
        );
      })() : (
      /* Infinite Pan & Zoom Layer */
      <div
        className="absolute inset-0 origin-top-left"
        style={{ transform: `translate(${pan.x}px, ${pan.y}px) scale(${zoom})` }}
      >
        {/* Collision-Free Animated SVG Data Flow Layer (Swan Song Resting/Hover Discipline) */}
        <svg className="pointer-events-none absolute inset-0 z-10 h-[2200px] w-[3200px] overflow-visible">
          <defs>
            {(Object.entries(EDGE_STYLE) as Array<[EdgeKind, (typeof EDGE_STYLE)[EdgeKind]]>).map(
              ([kind, st]) => (
                <marker
                  key={kind}
                  id={`sp-arch-arr-${kind}`}
                  viewBox="0 0 10 10"
                  refX="8"
                  refY="5"
                  markerWidth="5.5"
                  markerHeight="5.5"
                  orient="auto"
                >
                  <path d="M 0 1.3 L 8.5 5 L 0 8.7 z" fill={st.stroke} />
                </marker>
              )
            )}
            <marker
              id="sp-arch-arr-muted"
              viewBox="0 0 10 10"
              refX="8"
              refY="5"
              markerWidth="5.5"
              markerHeight="5.5"
              orient="auto"
            >
              <path d="M 0 1.3 L 8.5 5 L 0 8.7 z" fill="#94a3b8" />
            </marker>
          </defs>

          {routed.map((r) => {
            const { edge, path: pathD } = r;
            const kindKey = (edge.kind && edge.kind in EDGE_STYLE ? edge.kind : 'api') as EdgeKind;
            const st = EDGE_STYLE[kindKey] || EDGE_STYLE.api;
            const isDocLink = docIdSet.has(edge.from) || docIdSet.has(edge.to);
            const isPrimary = r.tier === 'primary';
            const isIncident = Boolean(
              activeFocusId && (edge.from === activeFocusId || edge.to === activeFocusId)
            );
            const isHighlighted = workingArchitecture || isIncident;

            // Swan Song quietness at rest:
            // - Primary forward DAG edges stay serenely visible
            // - Secondary outer-corridor / feedback edges stay opacity 0 at rest & bloom on hover/select
            // - L2 doc links stay whisper-faint only when <= 4 docs, otherwise bloom cleanly on hover/select
            const restingOpacity = isPrimary
              ? 0.62
              : isDocLink && positionedDocs.length <= 4
              ? 0.2
              : 0;
            const groupOpacity = isHighlighted
              ? 1
              : activeFocusId
              ? isPrimary
                ? 0.14
                : 0
              : restingOpacity;

            const strokeColor = isHighlighted ? st.stroke : isPrimary ? '#94a3b8' : st.stroke;
            const markerId = isHighlighted ? `sp-arch-arr-${kindKey}` : 'sp-arch-arr-muted';
            const showParticle = isHighlighted || (isPrimary && !activeFocusId);

            return (
              <g
                key={edge.id}
                data-spatial-edge={edge.id}
                data-edge-tier={r.tier}
                data-route-kind={r.routeKind}
                className="spatial-edge-fade"
                style={{ opacity: groupOpacity }}
              >
                {isHighlighted && (
                  <path
                    d={pathD}
                    fill="none"
                    stroke={st.stroke}
                    strokeWidth={5.5}
                    strokeOpacity={0.13}
                    strokeLinecap="round"
                  />
                )}
                <path
                  d={pathD}
                  fill="none"
                  stroke={strokeColor}
                  strokeWidth={isHighlighted ? 2.0 : 1.45}
                  strokeDasharray={r.dashed ? '5 5' : st.dash}
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  markerEnd={`url(#${markerId})`}
                />
                {showParticle && (
                  <circle
                    r={isHighlighted ? 2.8 : 2.0}
                    fill={isHighlighted ? st.stroke : '#94a3b8'}
                    opacity={isHighlighted ? 0.92 : 0.58}
                  >
                    <animateMotion
                      dur={workingArchitecture ? '1.3s' : isHighlighted ? '2.8s' : '4.0s'}
                      repeatCount="indefinite"
                      path={pathD}
                    />
                  </circle>
                )}
              </g>
            );
          })}
        </svg>

        {/* LEVEL 1: Floating Domain Cards (Strict Fixed 282 × 176 Box) */}
        {!drillDomain &&
          positionedDomains.map((domain) => {
            const theme = DOMAIN_THEME[domain.color_token] || DOMAIN_THEME.linen;
            const domainTasks = tasksByDomain.get(domain.id) || [];
            const doneCount = domainTasks.filter((t) => t.status === 'done').length;
            const pct = domainTasks.length ? Math.round((doneCount / domainTasks.length) * 100) : 0;
            const compCount = domain.components?.length || 0;
            const docCount = domainDocCounts[domain.id] || 0;
            const hasConflict = conflictDomains.has(domain.id);
            const isSelected = selectedEntityId === domain.id;
            const isUpdated = updatedEntityIds.has(domain.id);
            const hasSpecificDomainWork = positionedDomains.some(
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
                  transform: `translate3d(${domain.position.x}px, ${domain.position.y}px, 0)`,
                  width: NODE_W,
                  height: NODE_H,
                }}
                className={`spatial-node-glide spatial-card absolute left-0 top-0 z-20 flex cursor-pointer flex-col justify-between overflow-hidden rounded-2xl p-4 text-left ${
                  isWorking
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
                <div
                  className="absolute inset-x-0 top-0 h-[3px] rounded-t-2xl"
                  style={{ backgroundColor: theme.accent }}
                />

                <div className="min-w-0">
                  <div className="flex items-center justify-between gap-2">
                    <span
                      className="shrink-0 rounded-md px-1.5 py-0.5 text-[10px] font-medium"
                      style={{ backgroundColor: theme.soft, color: theme.badge }}
                    >
                      {LAYER_LABELS[domain.layer || 'domain'] || '业务域'}
                    </span>
                    <div className="flex min-w-0 items-center gap-1.5">
                      {hasConflict && (
                        <span className="inline-flex shrink-0 items-center gap-0.5 rounded-full bg-[#fef2f2] px-1.5 py-0.5 text-[10px] font-medium text-[#dc2626]">
                          <AlertTriangle className="h-2.5 w-2.5" />
                          冲突
                        </span>
                      )}
                      {isWorking && <Loader2 className="h-3 w-3 shrink-0 animate-spin text-[#3f76ff]" />}
                      <span
                        title={domain.owner}
                        className="truncate text-[11px] font-medium text-[#64748b]"
                      >
                        {shortOwner(domain.owner)}
                      </span>
                    </div>
                  </div>

                  <h3
                    title={domain.name}
                    className="mt-2 truncate text-[14px] font-semibold tracking-[-0.015em] text-[#0f172a]"
                  >
                    {domain.name}
                  </h3>
                  <p className="mt-1 line-clamp-2 text-[11.5px] leading-relaxed text-[#64748b]">
                    {domain.responsibility}
                  </p>
                </div>

                <div className="space-y-2 border-t border-[#f1f5f9] pt-2">
                  <div className="flex items-center gap-2">
                    <div className="h-1.5 flex-1 overflow-hidden rounded-full bg-[#f1f5f9]">
                      <div
                        className="h-full rounded-full transition-all"
                        style={{ width: `${pct}%`, backgroundColor: theme.accent }}
                      />
                    </div>
                    <span className="font-studio-mono shrink-0 text-[10px] text-[#64748b] tabular-nums">
                      {doneCount}/{domainTasks.length} 任务
                    </span>
                  </div>

                  <div className="flex items-center justify-between gap-2 text-[10.5px]">
                    <span className="font-studio-mono min-w-0 truncate text-[10px] text-[#94a3b8]">
                      {domain.code_roots[0] || domain.id}
                    </span>
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        onEnterDomain(domain.id);
                      }}
                      className="inline-flex shrink-0 items-center gap-0.5 font-medium text-[#3f76ff] hover:underline tabular-nums"
                    >
                      {compCount > 0 ? `${compCount} 模块` : '细化'}
                      {docCount > 0 ? ` · ${docCount} 文档` : ''}
                      <ArrowUpRight className="h-3 w-3" />
                    </button>
                  </div>
                </div>
              </div>
            );
          })}

        {/* LEVEL 2: Floating Internal Sub-Module Cards (Strict Fixed 290 × 184 Box) */}
        {drillDomain &&
          positionedComponents.map((comp: ArchitectureComponent) => {
            const kindMeta = COMPONENT_KIND_STYLE[comp.kind] || COMPONENT_KIND_STYLE.service;
            const compTasks = comp.supporting_task_ids
              .map((id) => taskMap.get(id))
              .filter(Boolean) as TaskMemo[];
            const visibleTasks = compTasks.slice(0, 2);
            const extraTasks = Math.max(0, compTasks.length - visibleTasks.length);
            const isSelected = selectedEntityId === comp.id;
            const isUpdated = updatedEntityIds.has(comp.id) || updatedEntityIds.has(drillDomain.id);
            const hasSpecificCompWork = positionedComponents.some((c) => workingEntityIds.has(c.id));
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
                onClick={() => {
                  setSelectedDocId(null);
                  onSelectEntity(comp.id, comp.name, 'component');
                }}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') onSelectEntity(comp.id, comp.name, 'component');
                }}
                style={{
                  transform: `translate3d(${comp.position.x}px, ${comp.position.y}px, 0)`,
                  width: COMP_W,
                  height: COMP_H,
                }}
                className={`spatial-node-glide spatial-card absolute left-0 top-0 z-20 flex cursor-pointer flex-col justify-between overflow-hidden rounded-2xl p-4 text-left ${
                  isWorkingComp
                    ? 'spatial-node-working'
                    : isUpdated
                    ? 'spatial-node-updated'
                    : isSelected
                    ? 'border-[#3f76ff] ring-2 ring-[#3f76ff] ring-offset-2 ring-offset-[#f7f8fc]'
                    : ''
                }`}
              >
                <div
                  className="absolute inset-x-0 top-0 h-[3px] rounded-t-2xl"
                  style={{ backgroundColor: kindMeta.accent }}
                />

                <div className="min-w-0">
                  <div className="flex items-center justify-between gap-2">
                    <span
                      className="shrink-0 rounded-md px-1.5 py-0.5 text-[10px] font-medium"
                      style={{ backgroundColor: kindMeta.soft, color: kindMeta.text }}
                    >
                      {kindMeta.label}
                    </span>
                    <span className="font-studio-mono shrink-0 text-[10px] text-[#94a3b8] tabular-nums">
                      {compTasks.length} 项支撑任务
                    </span>
                  </div>

                  <h3
                    title={comp.name}
                    className="mt-2 truncate text-[14px] font-semibold tracking-[-0.015em] text-[#0f172a]"
                  >
                    {comp.name}
                  </h3>
                  <p className="mt-1 line-clamp-2 text-[11.5px] leading-relaxed text-[#64748b]">
                    {comp.responsibility}
                  </p>
                </div>

                <div className="space-y-1.5 border-t border-[#f1f5f9] pt-2">
                  {comp.code_paths[0] && (
                    <div
                      title={comp.code_paths.join(', ')}
                      className="font-studio-mono truncate text-[10px] text-[#64748b]"
                    >
                      {comp.code_paths[0]}
                    </div>
                  )}
                  <div className="flex flex-nowrap items-center gap-1.5 overflow-hidden">
                    {visibleTasks.length > 0 ? (
                      <>
                        {visibleTasks.map((t) => (
                          <button
                            key={t.id}
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              onEnterTask(t.id);
                            }}
                            title={`进入任务 ${t.id}：${t.handwritten_summary}`}
                            className="inline-flex min-w-0 items-center gap-1 rounded-lg border border-[#e2e8f0] bg-[#f8fafc] px-2 py-0.5 text-[10px] font-medium text-[#0f172a] transition hover:border-[#3f76ff] hover:bg-white hover:text-[#3f76ff]"
                          >
                            <PlaneStatusIcon status={t.status} className="h-2.5 w-2.5 shrink-0" />
                            <span className="font-studio-mono whitespace-nowrap">{t.id}</span>
                            <span className="truncate text-[#64748b]">{shortOwner(t.assignee)}</span>
                          </button>
                        ))}
                        {extraTasks > 0 && (
                          <span className="shrink-0 rounded-full bg-[#f1f5f9] px-1.5 py-0.5 text-[10px] font-medium text-[#64748b] tabular-nums">
                            +{extraTasks}
                          </span>
                        )}
                      </>
                    ) : (
                      <span className="truncate text-[10.5px] text-[#94a3b8]">
                        底部对话可让 Moot 拆分支撑任务
                      </span>
                    )}
                  </div>
                </div>
              </div>
            );
          })}

        {/* Quiet World-Space Section Label for L2 Domain Attached Design Documents */}
        {docShelfHeader && (
          <div
            style={{
              transform: `translate3d(${docShelfHeader.x}px, ${docShelfHeader.y}px, 0)`,
              width: docShelfHeader.width,
            }}
            className="pointer-events-none absolute left-0 top-0 z-10 flex items-center gap-3"
          >
            <div className="inline-flex shrink-0 items-center gap-1.5 text-[11px] font-semibold tracking-wide text-[#64748b]">
              <Layers className="h-3.5 w-3.5 text-[#94a3b8]" />
              <span>领域设计文档 ({positionedDocs.length})</span>
            </div>
            <div className="h-px flex-1 bg-gradient-to-r from-[#e2e8f0] to-transparent" />
            <span className="shrink-0 text-[10.5px] text-[#94a3b8]">
              双击阅读原文 · 支持继续拖入 .md 自动挂载
            </span>
          </div>
        )}

        {/* Dynamically Attached Design / Spec Document Nodes inside L1/L2 Space (Strict 264 × 148 Box) */}
        {positionedDocs.map((docNode) => {
          const analyzing = docNode.status === 'analyzing' || workingEntityIds.has(docNode.id);
          const updated = updatedEntityIds.has(docNode.id);
          const isSelected = selectedDocId === docNode.id;
          const docSummary = documentSummaries[docNode.id] || null;
          const docW = docNode.size?.w || DOC_W;
          const docH = docNode.size?.h || DOC_H;

          return (
            <div
              key={docNode.id}
              role="button"
              tabIndex={0}
              data-spatial-interactive="true"
              data-spatial-node-id={docNode.id}
              data-working={analyzing ? 'true' : 'false'}
              onMouseEnter={() => setHoveredId(docNode.id)}
              onMouseLeave={() => setHoveredId(null)}
              onClick={() => {
                onSelectEntity(null);
                setSelectedDocId(docNode.id);
              }}
              onDoubleClick={() => onEnterDocument?.(docNode.id)}
              onKeyDown={(e) => {
                if (e.key === 'Enter') onEnterDocument?.(docNode.id);
              }}
              style={{
                transform: `translate3d(${docNode.position.x}px, ${docNode.position.y}px, 0)`,
                width: docW,
                height: docH,
              }}
              className={`spatial-node-glide spatial-card absolute left-0 top-0 z-20 flex cursor-pointer flex-col justify-between overflow-hidden rounded-2xl p-4 text-left ${
                analyzing
                  ? 'spatial-node-working'
                  : updated
                  ? 'spatial-node-updated'
                  : isSelected
                  ? 'border-[#3f76ff] ring-2 ring-[#3f76ff]/25'
                  : ''
              }`}
            >
              <div className="min-w-0">
                <div className="flex items-center justify-between gap-2">
                  <span className="inline-flex min-w-0 items-center gap-1.5 text-[10.5px] font-medium text-[#64748b]">
                    <FileText className="h-3.5 w-3.5 shrink-0 text-[#3f76ff]" strokeWidth={1.6} />
                    <span className="truncate">{docNode.subtitle || '设计文档'}</span>
                  </span>
                  {analyzing ? (
                    <Loader2 className="h-3 w-3 shrink-0 animate-spin text-[#3f76ff]" />
                  ) : docSummary ? (
                    <span className="shrink-0 text-[10px] text-[#94a3b8] tabular-nums">
                      {docSummary.sectionCount} 节 · {formatCharsShort(docSummary.totalChars)}
                    </span>
                  ) : null}
                </div>
                <h3
                  title={docNode.title}
                  className="mt-1.5 truncate text-[13.5px] font-semibold tracking-[-0.015em] text-[#0f172a]"
                >
                  {docNode.title}
                </h3>
                <p className="mt-1 line-clamp-2 text-[11px] leading-relaxed text-[#64748b]">
                  {analyzing
                    ? 'Moot 正在理解内容并更新关联…'
                    : String(docNode.config?.summary || docSummary?.summary || '双击进入画廊级文档阅读')}
                </p>
              </div>
              <div className="flex items-center justify-between gap-2 border-t border-[#f1f5f9] pt-2 text-[10.5px]">
                <span className="font-studio-mono min-w-0 truncate text-[#94a3b8]">
                  {String(docNode.config?.fileName || docNode.id)}
                </span>
                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    onEnterDocument?.(docNode.id);
                  }}
                  className="inline-flex shrink-0 items-center gap-0.5 font-medium text-[#3f76ff] hover:underline"
                >
                  阅读
                  <ArrowUpRight className="h-3 w-3" />
                </button>
              </div>
            </div>
          );
        })}

        {/* Hover-Revealed Collision-Free Floating Edge Labels */}
        {routed.map((r) => {
          const { edge, labelX, labelY } = r;
          if (!edge.label) return null;
          const isIncident = Boolean(
            activeFocusId && (edge.from === activeFocusId || edge.to === activeFocusId)
          );
          const isPrimary = r.tier === 'primary';
          const showLabel =
            workingArchitecture ||
            isIncident ||
            (!denseGraph && isPrimary && !activeFocusId);

          return (
            <div
              key={`lbl-${edge.id}`}
              data-edge-label={edge.id}
              data-visible={showLabel ? 'true' : 'false'}
              style={{
                left: labelX,
                top: labelY,
                opacity: showLabel ? 1 : 0,
              }}
              className="spatial-edge-fade pointer-events-none absolute z-30 -translate-x-1/2 -translate-y-1/2 whitespace-nowrap rounded-full border border-[#e2e8f0] bg-white/96 px-2.5 py-0.5 text-[10.5px] font-medium text-[#475569] shadow-[0_2px_10px_-2px_rgba(15,23,42,0.08)]"
            >
              {edge.label}
            </div>
          );
        })}
      </div>
      )}
    </div>
  );
}
