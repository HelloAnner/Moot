'use client';

import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowRight,
  BookOpen,
  Compass,
  FileArchive,
  FileCode2,
  FileText,
  GitBranch,
  GitCommitHorizontal,
  GitPullRequest,
  Inbox,
  Kanban,
  Upload,
} from 'lucide-react';
import type {
  BitbucketSyncData,
  BoardId,
  DomainColorToken,
  ProjectSnapshot,
  SpatialFlowNode,
  SpatialView,
} from '@/lib/moot-studio-types';
import {
  getCanonicalL0NodeSize,
  routeSpatialEdges,
  type LayoutEdgeInput,
} from '@/lib/spatial-layout';
import { BlueprintIcon } from '../admin/GlobalConfigStudio';
import {
  SandboxedSpatialRenderer,
  computeRecordStats,
} from './SandboxedSpatialRenderer';
import { useStageViewport } from './useStageViewport';

interface SpatialRootCanvasProps {
  snapshot: ProjectSnapshot;
  selectedNodeId: string | null;
  workingBoards: Set<BoardId>;
  workingEntityIds: Set<string>;
  updatedBoards: Set<BoardId>;
  updatedEntityIds: Set<string>;
  fitSignal: number;
  onViewportModifiedChange?: (modified: boolean) => void;
  onSelectNode: (node: SpatialFlowNode | null) => void;
  onEnterView: (view: SpatialView) => void;
  onMoveNode?: (nodeId: string, pos: { x: number; y: number }) => void;
  onDropFiles?: (files: File[], worldPos?: { x: number; y: number }) => void;
}

const DOMAIN_DOT_COLOR: Record<DomainColorToken, string> = {
  amber: '#60a5fa',
  sage: '#34d399',
  terracotta: '#f59e0b',
  slate: '#818cf8',
  ochre: '#22d3ee',
  linen: '#94a3b8',
};

const BUILTIN_CRAFTED_TYPES = new Set([
  'prd',
  'architecture',
  'mailbox',
  'tasks',
  'bitbucket',
  'document',
]);

function nodeDims(n: SpatialFlowNode): { w: number; h: number } {
  return getCanonicalL0NodeSize(n.type, n.size);
}

function boardForNode(n: SpatialFlowNode): BoardId {
  if (n.type === 'prd') return 'prd';
  if (n.type === 'architecture') return 'architecture';
  if (n.type === 'mailbox') return 'mailbox';
  if (n.type === 'tasks') return 'tasks';
  return 'topology';
}

function viewForNode(n: SpatialFlowNode): SpatialView {
  if (n.type === 'prd') return { kind: 'prd' };
  if (n.type === 'document') return { kind: 'document', nodeId: n.id };
  if (n.type === 'architecture') return { kind: 'architecture' };
  if (n.type === 'mailbox') return { kind: 'mailbox' };
  if (n.type === 'tasks') return { kind: 'tasks' };
  if (n.type === 'bitbucket') return { kind: 'bitbucket', nodeId: n.id };
  return { kind: 'molecule', nodeId: n.id };
}

function formatCharsShort(chars: number): string {
  if (chars >= 10000) return `${(chars / 10000).toFixed(1)}万 字`;
  if (chars >= 1000) return `${(chars / 1000).toFixed(1)}k 字`;
  return `${chars} 字`;
}

function shortMemberLabel(name: string): string {
  const clean = name.replace(/[（(][^）)]*[）)]/g, '').trim();
  return clean || name.trim();
}

function extractPrdMeta(prd: string) {
  const lines = prd.split('\n');
  let title = '未导入外部 PRD';
  const sections: string[] = [];
  for (const line of lines) {
    if (title === '未导入外部 PRD' && line.startsWith('# ')) {
      title = line.replace(/^#\s+/, '').replace(/\s*\{#[^}]+\}\s*$/, '').trim();
    } else if (/^##\s+/.test(line)) {
      sections.push(line.replace(/^##\s+/, '').replace(/\s*\{#[^}]+\}\s*$/, '').trim());
    }
  }
  const images = (prd.match(/!\[[^\]]*\]\([^)]+\)/g) || []).length;
  return { title, sections, images, chars: prd.length };
}

function extractContractHeadings(contracts: string): string[] {
  return contracts
    .split('\n')
    .filter((l) => /^##\s+/.test(l))
    .map((l) => l.replace(/^##\s+/, '').replace(/\s*\{#[^}]+\}\s*$/, '').trim());
}

/**
 * L0 Panoramic R&D Spatial Canvas — Museum-Grade *Swan Song* Aesthetic:
 * - Strict 4+1 architectural spine (4 equal-height pure-white cards + 1 centered mailbox island)
 * - Serene resting edges: ONLY the 3 quiet horizontal spine hairlines + whisper light particles;
 *   all auxiliary/feedback edges & labels stay invisible at rest and bloom smoothly on card hover.
 * - Collision-free edge routing with outer staggered corridors (zero card penetration, zero label overlap).
 * - Spring-animated auto-layout glide (`420ms cubic-bezier(0.22, 1, 0.36, 1)`) + zero-lag direct drag.
 */
export function SpatialRootCanvas({
  snapshot,
  selectedNodeId,
  workingBoards,
  workingEntityIds,
  updatedBoards,
  updatedEntityIds,
  fitSignal,
  onViewportModifiedChange,
  onSelectNode,
  onEnterView,
  onMoveNode,
  onDropFiles,
}: SpatialRootCanvasProps) {
  const containerRef = useRef<HTMLDivElement>(null);
  const [hoveredNodeId, setHoveredNodeId] = useState<string | null>(null);
  const [dropGhost, setDropGhost] = useState<{
    screenX: number;
    screenY: number;
    worldX: number;
    worldY: number;
  } | null>(null);

  // Smooth zero-lag individual node dragging state
  const [dragState, setDragState] = useState<{
    nodeId: string;
    x: number;
    y: number;
  } | null>(null);
  const dragSessionRef = useRef<{
    nodeId: string;
    startClientX: number;
    startClientY: number;
    origX: number;
    origY: number;
    moved: boolean;
  } | null>(null);
  const suppressNextClickRef = useRef(false);

  const rawNodes = snapshot.topology?.nodes || [];
  const edges = snapshot.topology?.edges || [];

  const nodes = useMemo(() => {
    if (!dragState) return rawNodes;
    return rawNodes.map((n) =>
      n.id === dragState.nodeId ? { ...n, position: { x: dragState.x, y: dragState.y } } : n
    );
  }, [rawNodes, dragState]);

  const routedEdges = useMemo(() => {
    const rects = nodes.map((n) => {
      const dim = nodeDims(n);
      return { id: n.id, type: n.type, x: n.position.x, y: n.position.y, w: dim.w, h: dim.h };
    });
    const edgeInputs: LayoutEdgeInput[] = edges.map((e) => ({
      id: e.id,
      from: e.from,
      to: e.to,
      label: e.label,
      kind: e.kind,
      color: e.color,
      dashed: e.dashed,
    }));
    return routeSpatialEdges(rects, edgeInputs, {
      mode: 'l0-root',
      laneOffset: 28,
      corridorClearance: 36,
      obstaclePad: 6,
    });
  }, [nodes, edges]);

  const nodesLayoutKey = rawNodes
    .map((n) => `${n.id}:${n.position.x},${n.position.y}`)
    .join('|');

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
      if (rawNodes.length === 0) return null;
      let minX = Infinity;
      let minY = Infinity;
      let maxX = -Infinity;
      let maxY = -Infinity;
      for (const n of rawNodes) {
        const dim = nodeDims(n);
        minX = Math.min(minX, n.position.x);
        minY = Math.min(minY, n.position.y);
        maxX = Math.max(maxX, n.position.x + dim.w);
        maxY = Math.max(maxY, n.position.y + dim.h);
      }
      // Reserve subtle upper breathing band so hover-revealed outer feedback lanes never clip
      const framedMinY = minY - 52;
      return {
        minX,
        minY: framedMinY,
        contentW: Math.max(maxX - minX, 560),
        contentH: Math.max(maxY - framedMinY, 340),
        padX: 112,
        padTop: 64,
        padBottom: 132,
        minScale: 0.5,
        maxScale: 1.0,
      };
    },
    [nodesLayoutKey, edges.length],
    fitSignal,
    onViewportModifiedChange
  );

  // Global window listeners for crisp zero-lag node dragging
  const zoomRef = useRef(zoom);
  zoomRef.current = zoom;
  const onMoveNodeRef = useRef(onMoveNode);
  onMoveNodeRef.current = onMoveNode;

  useEffect(() => {
    const onWinMove = (ev: MouseEvent) => {
      const s = dragSessionRef.current;
      if (!s) return;
      const dxScreen = ev.clientX - s.startClientX;
      const dyScreen = ev.clientY - s.startClientY;
      if (!s.moved && Math.hypot(dxScreen, dyScreen) < 5) return;
      s.moved = true;
      const nx = Math.round(s.origX + dxScreen / zoomRef.current);
      const ny = Math.round(s.origY + dyScreen / zoomRef.current);
      setDragState({ nodeId: s.nodeId, x: nx, y: ny });
    };
    const onWinUp = (ev: MouseEvent) => {
      const s = dragSessionRef.current;
      if (!s) return;
      dragSessionRef.current = null;
      if (s.moved) {
        const dxScreen = ev.clientX - s.startClientX;
        const dyScreen = ev.clientY - s.startClientY;
        const nx = Math.round(s.origX + dxScreen / zoomRef.current);
        const ny = Math.round(s.origY + dyScreen / zoomRef.current);
        suppressNextClickRef.current = true;
        window.setTimeout(() => {
          suppressNextClickRef.current = false;
        }, 120);
        setDragState(null);
        onMoveNodeRef.current?.(s.nodeId, { x: nx, y: ny });
      } else {
        setDragState(null);
      }
    };
    window.addEventListener('mousemove', onWinMove);
    window.addEventListener('mouseup', onWinUp);
    return () => {
      window.removeEventListener('mousemove', onWinMove);
      window.removeEventListener('mouseup', onWinUp);
    };
  }, []);

  const prdSummary = snapshot.documentSummaries?.['node-prd'] || null;
  const prdMeta = useMemo(() => {
    if (prdSummary && prdSummary.sectionCount > 0) {
      const headingSections = prdSummary.toc
        .filter((t) => t.level >= 2)
        .map((t) => t.heading);
      return {
        title: prdSummary.title,
        sections: headingSections.length > 0 ? headingSections : prdSummary.toc.map((t) => t.heading),
        images: prdSummary.assetCount,
        chars: prdSummary.totalChars,
        sectionCount: prdSummary.sectionCount,
        version: prdSummary.version,
      };
    }
    const parsed = extractPrdMeta(snapshot.prd);
    return { ...parsed, sectionCount: parsed.sections.length, version: 1 };
  }, [prdSummary, snapshot.prd]);

  const contractTitles = useMemo(
    () => extractContractHeadings(snapshot.contracts),
    [snapshot.contracts]
  );

  const memberColorMap = useMemo(() => {
    const m = new Map<string, string>();
    for (const mem of snapshot.meta.members || []) {
      m.set(mem.name, mem.avatarColor);
    }
    return m;
  }, [snapshot.meta.members]);

  const taskStats = useMemo(() => {
    const total = snapshot.tasks.length;
    const done = snapshot.tasks.filter((t) => t.status === 'done').length;
    const blocked = snapshot.tasks.filter((t) => t.status === 'review_or_blocked').length;

    const byPersonMap = new Map<
      string,
      { name: string; active: number; done: number; total: number; color: string }
    >();
    for (const t of snapshot.tasks) {
      const name = t.assignee || '待认领';
      const cur = byPersonMap.get(name) || {
        name,
        active: 0,
        done: 0,
        total: 0,
        color: memberColorMap.get(name) || '#64748b',
      };
      cur.total += 1;
      if (t.status === 'in_progress') cur.active += 1;
      if (t.status === 'done') cur.done += 1;
      byPersonMap.set(name, cur);
    }
    const byPerson = Array.from(byPersonMap.values()).sort(
      (a, b) => b.active - a.active || b.total - a.total
    );
    return { total, done, blocked, byPerson };
  }, [snapshot.tasks, memberColorMap]);

  const totalComponents = useMemo(
    () => snapshot.architecture.domains.reduce((acc, d) => acc + (d.components?.length || 0), 0),
    [snapshot.architecture.domains]
  );

  const archChildDocCount = useMemo(() => {
    const domainIds = new Set(snapshot.architecture.domains.map((d) => d.id));
    return (snapshot.topology?.childNodes || []).filter(
      (n) =>
        n.type === 'document' &&
        (n.parentNodeId === 'node-architecture' ||
          (n.parentNodeId ? domainIds.has(n.parentNodeId) : false))
    ).length;
  }, [snapshot.topology?.childNodes, snapshot.architecture.domains]);

  const totalProjectDocCount = useMemo(() => {
    const docIds = new Set<string>();
    if (snapshot.documentSummaries?.['node-prd'] || snapshot.prd.trim()) {
      docIds.add('node-prd');
    }
    for (const n of snapshot.topology?.nodes || []) {
      if (n.type === 'document') docIds.add(n.id);
    }
    for (const n of snapshot.topology?.childNodes || []) {
      if (n.type === 'document') docIds.add(n.id);
    }
    for (const key of Object.keys(snapshot.documentSummaries || {})) {
      docIds.add(key);
    }
    return docIds.size;
  }, [snapshot.documentSummaries, snapshot.prd, snapshot.topology?.nodes, snapshot.topology?.childNodes]);

  const isNodeWorking = (node: SpatialFlowNode): boolean => {
    if (node.status === 'analyzing') return true;
    if (workingEntityIds.has(node.id)) return true;
    const board = boardForNode(node);
    if (board !== 'topology' && workingBoards.has(board)) return true;
    if (board === 'topology' && workingBoards.has('topology') && workingEntityIds.size === 0) {
      return true;
    }
    return false;
  };

  const isNodeUpdated = (node: SpatialFlowNode): boolean => {
    if (updatedEntityIds.has(node.id)) return true;
    const board = boardForNode(node);
    if (board !== 'topology' && updatedBoards.has(board)) return true;
    return false;
  };

  // Single quiet life-signal dot (top-right of card: ONLY visible when there's an actual signal)
  const renderSignalDot = (
    node: SpatialFlowNode,
    opts?: { alert?: boolean; alertTitle?: string; subtleColor?: string; subtleTitle?: string }
  ) => {
    if (isNodeWorking(node)) {
      return (
        <span
          data-stage-working={node.id}
          title="Moot 正在静默更新"
          className="inline-flex h-2 w-2 shrink-0 animate-pulse rounded-full bg-[#3f76ff] shadow-[0_0_8px_rgba(63,118,255,0.75)]"
        />
      );
    }
    if (isNodeUpdated(node)) {
      return (
        <span
          title="刚刚更新完成"
          className="inline-flex h-2 w-2 shrink-0 rounded-full bg-[#10b981] shadow-[0_0_8px_rgba(16,185,129,0.65)]"
        />
      );
    }
    if (opts?.alert) {
      return (
        <span
          title={opts.alertTitle}
          className="inline-flex h-1.5 w-1.5 shrink-0 rounded-full bg-[#f59e0b]"
        />
      );
    }
    if (opts?.subtleColor) {
      return (
        <span
          title={opts.subtleTitle}
          className="inline-flex h-1.5 w-1.5 shrink-0 rounded-full"
          style={{ backgroundColor: opts.subtleColor }}
        />
      );
    }
    return null;
  };

  const handleStageDragOver = (e: React.DragEvent<HTMLDivElement>) => {
    if (!e.dataTransfer.types.includes('Files')) return;
    e.preventDefault();
    e.stopPropagation();
    e.dataTransfer.dropEffect = 'copy';
    const rect = containerRef.current?.getBoundingClientRect();
    if (!rect) return;
    const sx = e.clientX - rect.left;
    const sy = e.clientY - rect.top;
    const worldX = Math.round((sx - pan.x) / zoom - 132);
    const worldY = Math.round((sy - pan.y) / zoom - 74);
    setDropGhost({ screenX: sx, screenY: sy, worldX, worldY });
  };

  const handleStageDragLeave = (e: React.DragEvent<HTMLDivElement>) => {
    if (e.currentTarget === e.target) {
      setDropGhost(null);
    }
  };

  const handleStageDrop = (e: React.DragEvent<HTMLDivElement>) => {
    if (!e.dataTransfer.files?.length) return;
    e.preventDefault();
    e.stopPropagation();
    const files = Array.from(e.dataTransfer.files);
    const rect = containerRef.current?.getBoundingClientRect();
    let worldPos: { x: number; y: number } | undefined;
    if (rect) {
      const sx = e.clientX - rect.left;
      const sy = e.clientY - rect.top;
      worldPos = {
        x: Math.round((sx - pan.x) / zoom - 132),
        y: Math.round((sy - pan.y) / zoom - 74),
      };
    }
    setDropGhost(null);
    onDropFiles?.(files, worldPos);
  };

  const activeNodeId = hoveredNodeId || selectedNodeId;
  const markerColors = Array.from(
    new Set(['#94a3b8', '#3f76ff', '#64748b', '#6366f1', '#0d9488', ...routedEdges.map((r) => r.color)])
  );

  const renderNodeContent = (node: SpatialFlowNode) => {
    if (!BUILTIN_CRAFTED_TYPES.has(node.type) && node.config?.displayBlueprintId) {
      const overrideBp = snapshot.nodeRegistry?.find(
        (b) => b.id === node.config?.displayBlueprintId || b.type === node.config?.displayBlueprintId
      );
      if (overrideBp?.surfaceCode) {
        const records = snapshot.nodeRecords?.[node.id] || [];
        return (
          <div className="relative h-full w-full">
            <SandboxedSpatialRenderer
              code={overrideBp.surfaceCode}
              props={{
                node,
                blueprint: overrideBp,
                records,
                connector: snapshot.connectorData?.[node.id],
                stats: computeRecordStats(records),
                mode: 'surface',
                onEnter: () => onEnterView(viewForNode(node)),
              }}
              fallback={<div className="p-2 text-xs text-slate-600">{node.title}</div>}
            />
          </div>
        );
      }
    }

    // 1. Global Top-Level Document Card (Rank 0 column, pure Swan Song restraint)
    if (node.type === 'document') {
      const docSummary = snapshot.documentSummaries?.[node.id] || null;
      const cfg = node.config || {};
      const analyzing = node.status === 'analyzing' || workingEntityIds.has(node.id);
      const author = cfg.author ? String(cfg.author) : null;
      const summary = String(cfg.summary || docSummary?.summary || '').trim();
      const fileExt = String(cfg.fileExt || '').toLowerCase();
      const DocIcon =
        fileExt === '.zip'
          ? FileArchive
          : ['.json', '.yaml', '.yml', '.sql', '.ts', '.proto', '.graphql'].includes(fileExt)
          ? FileCode2
          : FileText;

      return (
        <div className="flex h-full flex-col justify-between">
          <div>
            <div className="flex items-center justify-between gap-2">
              <div className="flex min-w-0 items-center gap-2">
                <DocIcon className="h-4 w-4 shrink-0 text-[#64748b]" strokeWidth={1.6} />
                <span className="truncate text-[13.5px] font-semibold tracking-[-0.015em] text-[#0f172a]">
                  {node.title}
                </span>
              </div>
              {renderSignalDot(node)}
            </div>
            <div className="mt-1.5 truncate text-[11.5px] text-[#64748b] tabular-nums">
              {analyzing
                ? 'Moot 正在理解并归位…'
                : [
                    author,
                    docSummary ? `${docSummary.sectionCount} 章节` : null,
                    docSummary ? formatCharsShort(docSummary.totalChars) : null,
                  ]
                    .filter(Boolean)
                    .join(' · ') || '全局参考文档'}
            </div>
          </div>

          <p className="line-clamp-2 text-[11.5px] leading-relaxed text-[#64748b]">
            {analyzing
              ? '自动识别领域归属与逻辑关联'
              : summary || '双击进入画廊级文档阅读'}
          </p>
        </div>
      );
    }

    // 2. Spine Rank 0: PRD 需求 (264 × 176)
    if (node.type === 'prd') {
      const previewSections = prdMeta.sections.slice(0, 2);
      return (
        <div className="flex h-full min-w-0 flex-col justify-between overflow-hidden">
          <div className="min-w-0">
            <div className="flex items-center justify-between gap-2">
              <div className="flex min-w-0 items-center gap-2">
                <BookOpen className="h-4 w-4 shrink-0 text-[#64748b]" strokeWidth={1.6} />
                <span className="truncate text-[14px] font-semibold tracking-[-0.015em] text-[#0f172a]">
                  {node.title}
                </span>
              </div>
              <div className="flex shrink-0 items-center gap-1.5">
                {totalProjectDocCount > 1 && (
                  <span
                    title={`全项目共 ${totalProjectDocCount} 篇文档（含架构各领域下挂载的设计文档）`}
                    className="rounded-full bg-[#f1f5f9] px-1.5 py-0.5 text-[10px] font-medium text-[#64748b] tabular-nums"
                  >
                    共 {totalProjectDocCount} 篇
                  </span>
                )}
                {renderSignalDot(node)}
              </div>
            </div>

            <div className="mt-1.5 truncate text-[11.5px] text-[#64748b] tabular-nums">
              {prdMeta.sectionCount} 章节 · {formatCharsShort(prdMeta.chars)}
            </div>
          </div>

          <div className="min-w-0 space-y-2">
            {previewSections.length > 0 ? (
              previewSections.map((sec) => (
                <div key={sec} className="flex min-w-0 items-center gap-2.5 text-[11.5px] text-[#475569]">
                  <span className="h-[1.5px] w-2.5 shrink-0 rounded-full bg-[#cbd5e1]" />
                  <span className="truncate">{sec}</span>
                </div>
              ))
            ) : (
              <div className="truncate text-[11.5px] text-[#94a3b8]">拖入 PRD 或图文包自动切片</div>
            )}
          </div>
        </div>
      );
    }

    // 3. Spine Rank 1: 系统架构 (264 × 176)
    if (node.type === 'architecture') {
      const domains = snapshot.architecture.domains.slice(0, 4);
      const extraDomains = Math.max(0, snapshot.architecture.domains.length - domains.length);
      return (
        <div className="flex h-full min-w-0 flex-col justify-between overflow-hidden">
          <div className="min-w-0">
            <div className="flex items-center justify-between gap-2">
              <div className="flex min-w-0 items-center gap-2">
                <Compass className="h-4 w-4 shrink-0 text-[#64748b]" strokeWidth={1.6} />
                <span className="truncate text-[14px] font-semibold tracking-[-0.015em] text-[#0f172a]">
                  {node.title}
                </span>
              </div>
              <div className="flex shrink-0 items-center gap-1.5">
                {extraDomains > 0 && (
                  <span
                    title={`双击查看全部 ${snapshot.architecture.domains.length} 个架构领域`}
                    className="rounded-full bg-[#f1f5f9] px-1.5 py-0.5 text-[10px] font-medium text-[#64748b] tabular-nums"
                  >
                    +{extraDomains} 域
                  </span>
                )}
                {renderSignalDot(node)}
              </div>
            </div>

            <div className="mt-1.5 truncate text-[11.5px] text-[#64748b] tabular-nums">
              {snapshot.architecture.domains.length} 领域 · {totalComponents} 模块
              {archChildDocCount > 0 ? ` · ${archChildDocCount} 文档` : ''}
            </div>
          </div>

          {domains.length > 0 ? (
            <div className="grid min-w-0 grid-cols-2 gap-x-2.5 gap-y-2">
              {domains.map((d) => {
                const dot = DOMAIN_DOT_COLOR[d.color_token] || '#94a3b8';
                return (
                  <button
                    key={d.id}
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      onEnterView({ kind: 'domain', domainId: d.id });
                    }}
                    title={`进入 ${d.name}`}
                    className="flex min-w-0 items-center gap-1.5 text-left text-[11px] text-[#475569] transition hover:text-[#0f172a]"
                  >
                    <span
                      className="h-[5px] w-[5px] shrink-0 rounded-full"
                      style={{ backgroundColor: dot }}
                    />
                    <span className="truncate">{d.name}</span>
                  </button>
                );
              })}
            </div>
          ) : (
            <div className="truncate text-[11.5px] text-[#94a3b8]">双击进入领域拓扑设计</div>
          )}
        </div>
      );
    }

    // 4. Spine Rank 2: 任务分工 (264 × 176)
    if (node.type === 'tasks') {
      const pct = taskStats.total ? Math.round((taskStats.done / taskStats.total) * 100) : 0;
      const hasAlert = taskStats.blocked > 0 || snapshot.conflicts.length > 0;
      const visiblePeople = taskStats.byPerson.slice(0, 3);
      const extraPeople = Math.max(0, taskStats.byPerson.length - visiblePeople.length);

      return (
        <div className="flex h-full min-w-0 flex-col justify-between overflow-hidden">
          <div className="min-w-0">
            <div className="flex items-center justify-between gap-2">
              <div className="flex min-w-0 items-center gap-2">
                <Kanban className="h-4 w-4 shrink-0 text-[#64748b]" strokeWidth={1.6} />
                <span className="truncate text-[14px] font-semibold tracking-[-0.015em] text-[#0f172a]">
                  {node.title}
                </span>
              </div>
              <div className="flex shrink-0 items-center gap-1.5">
                {taskStats.total > 0 && (
                  <span className="text-[10.5px] font-medium text-[#64748b] tabular-nums">
                    {pct}%
                  </span>
                )}
                {renderSignalDot(node, {
                  alert: hasAlert,
                  alertTitle: [
                    taskStats.blocked > 0 ? `${taskStats.blocked} 项阻塞` : null,
                    snapshot.conflicts.length > 0 ? `${snapshot.conflicts.length} 处路径重叠` : null,
                  ]
                    .filter(Boolean)
                    .join(' · '),
                })}
              </div>
            </div>

            <div className="mt-1.5 truncate text-[11.5px] text-[#64748b] tabular-nums">
              {taskStats.byPerson.length} 人协作 · {taskStats.done}/{taskStats.total} 完成
            </div>
          </div>

          <div className="min-w-0">
            <div className="h-[2.5px] w-full overflow-hidden rounded-full bg-[#eef2f6]">
              <div
                className="h-full rounded-full bg-[#3f76ff] transition-all duration-300"
                style={{ width: `${pct}%` }}
              />
            </div>

            <div className="mt-3.5 flex flex-nowrap items-center gap-2 overflow-hidden">
              {visiblePeople.map((p) => {
                const label = shortMemberLabel(p.name);
                return (
                  <div
                    key={p.name}
                    title={`${p.name} · ${p.done}/${p.total} 完成`}
                    className="flex min-w-0 max-w-[64px] items-center gap-1"
                  >
                    <span
                      className="flex h-[18px] w-[18px] shrink-0 items-center justify-center rounded-full text-[9px] font-semibold text-white/95"
                      style={{ backgroundColor: p.color }}
                    >
                      {label.slice(0, 1).toUpperCase()}
                    </span>
                    <span className="truncate text-[10.5px] text-[#475569]">{label}</span>
                  </div>
                );
              })}
              {extraPeople > 0 && (
                <span className="shrink-0 rounded-full bg-[#f1f5f9] px-1.5 py-0.5 text-[10px] font-medium text-[#64748b] tabular-nums">
                  +{extraPeople}
                </span>
              )}
            </div>
          </div>
        </div>
      );
    }

    // 5. Spine Rank 3: 代码交付 (264 × 176)
    if (node.type === 'bitbucket') {
      const bb = (snapshot.connectorData?.[node.id] || null) as BitbucketSyncData | null;
      const status = bb?.status || 'awaiting_config';
      const prs = bb?.pullRequests || [];
      const branches = bb?.branches || [];
      const commits = bb?.commits || [];
      const openPrCount =
        bb?.counts?.openPrs ?? prs.filter((p) => String(p.state).toUpperCase() === 'OPEN').length;
      const mergedPrCount =
        bb?.counts?.mergedPrs ??
        prs.filter((p) => String(p.state).toUpperCase() === 'MERGED').length;
      const branchCount = bb?.counts?.branches ?? branches.length;
      const primaryPr =
        prs.find((p) => String(p.state).toUpperCase() === 'OPEN') || prs[0] || null;
      const latestCommit = commits[0] || null;
      const formattedRepoDisplay = (bb?.repoDisplay || node.subtitle || '')
        .replace(/\s*\/\s*/g, ' / ')
        .trim();

      return (
        <div className="flex h-full min-w-0 flex-col justify-between overflow-hidden">
          <div className="min-w-0">
            <div className="flex items-center justify-between gap-2">
              <div className="flex min-w-0 items-center gap-2">
                <GitBranch className="h-4 w-4 shrink-0 text-[#64748b]" strokeWidth={1.6} />
                <span className="truncate text-[14px] font-semibold tracking-[-0.015em] text-[#0f172a]">
                  {node.title}
                </span>
              </div>
              {renderSignalDot(node, {
                subtleColor:
                  status === 'connected'
                    ? '#10b981'
                    : status === 'error'
                    ? '#ef4444'
                    : undefined,
                subtleTitle: status === 'connected' ? '仓库已实时连接' : '连接异常',
              })}
            </div>

            <div className="mt-1.5 truncate text-[11.5px] text-[#64748b] tabular-nums">
              {status === 'connected'
                ? `${branchCount} 分支 · ${openPrCount} 开放 · ${mergedPrCount} 已合并`
                : status === 'error'
                ? `${formattedRepoDisplay || '仓库'} · 连接异常`
                : '未绑定仓库'}
            </div>
          </div>

          {status === 'connected' ? (
            <div className="min-w-0 space-y-1.5">
              <div className="flex min-w-0 items-center justify-between gap-2">
                <span className="font-studio-mono truncate text-[11px] font-medium text-[#334155]">
                  {formattedRepoDisplay || '已绑定仓库'}
                </span>
                {bb?.defaultBranch && (
                  <span className="font-studio-mono shrink-0 rounded-full bg-[#f1f5f9] px-1.5 py-0.5 text-[9.5px] text-[#64748b]">
                    {bb.defaultBranch}
                  </span>
                )}
              </div>
              {primaryPr ? (
                <div
                  title={`#${primaryPr.id} ${primaryPr.title}`}
                  className="flex min-w-0 items-center gap-1.5 text-[11.5px] text-[#475569]"
                >
                  <GitPullRequest
                    className={`h-3 w-3 shrink-0 ${
                      String(primaryPr.state).toUpperCase() === 'OPEN'
                        ? 'text-[#0891b2]'
                        : 'text-[#94a3b8]'
                    }`}
                    strokeWidth={1.7}
                  />
                  <span className="truncate">{primaryPr.title}</span>
                </div>
              ) : latestCommit ? (
                <div
                  title={`${latestCommit.hash} ${latestCommit.message}`}
                  className="flex min-w-0 items-center gap-1.5 text-[11.5px] text-[#475569]"
                >
                  <GitCommitHorizontal className="h-3 w-3 shrink-0 text-[#94a3b8]" strokeWidth={1.7} />
                  <span className="truncate">{latestCommit.message}</span>
                </div>
              ) : (
                <div className="truncate text-[11.5px] text-[#94a3b8]">
                  主干 {bb?.defaultBranch || 'main'} · 暂无新提交
                </div>
              )}
            </div>
          ) : status === 'error' ? (
            <div className="min-w-0 space-y-1">
              <div className="font-studio-mono truncate text-[11px] text-[#475569]">
                {formattedRepoDisplay || '待核对仓库地址'}
              </div>
              <div className="truncate text-[11px] text-[#b91c1c]">
                {bb?.message ? bb.message.replace(/<[^>]+>/g, '').slice(0, 60) : '双击查看诊断并重连'}
              </div>
            </div>
          ) : (
            <div className="min-w-0 space-y-2.5">
              <div className="truncate text-[11.5px] text-[#94a3b8]">双击绑定 Bitbucket 仓库</div>
              <div className="flex items-center gap-1.5">
                <span className="h-[1.5px] w-9 rounded-full bg-[#e2e8f0]" />
                <span className="h-[1.5px] w-5 rounded-full bg-[#eef2f6]" />
              </div>
            </div>
          )}
        </div>
      );
    }

    // 6. Auxiliary Row 2 (Centered): 协作信箱与契约 (460 × 76)
    if (node.type === 'mailbox') {
      const hasConflicts = snapshot.conflicts.length > 0;
      return (
        <div className="flex h-full w-full items-center justify-between gap-4">
          <div className="flex shrink-0 items-center gap-2.5">
            <Inbox className="h-4 w-4 text-[#64748b]" strokeWidth={1.6} />
            <span className="text-[13px] font-semibold tracking-[-0.012em] text-[#0f172a]">
              {node.title}
            </span>
          </div>

          <div className="flex min-w-0 items-center gap-2 text-[11.5px] text-[#64748b]">
            <span className="truncate tabular-nums">
              {contractTitles.length} 份契约
              {hasConflicts ? '' : ` · ${snapshot.mailbox.length} 条通知`}
            </span>
            {hasConflicts && (
              <>
                <span className="text-[#cbd5e1]">·</span>
                <span className="inline-flex shrink-0 items-center gap-1.5 text-[#475569]">
                  <span className="h-1.5 w-1.5 rounded-full bg-[#f59e0b]" />
                  {snapshot.conflicts.length} 处路径预警
                </span>
              </>
            )}
          </div>

          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              onEnterView({ kind: 'mailbox' });
            }}
            className="inline-flex shrink-0 items-center gap-1.5 text-[11.5px] font-medium text-[#475569] transition hover:text-[#0f172a]"
          >
            {snapshot.unreadCount > 0 && (
              <span className="h-1.5 w-1.5 rounded-full bg-[#3f76ff]" />
            )}
            <span>{snapshot.unreadCount > 0 ? `${snapshot.unreadCount} 未读` : '查看'}</span>
            <ArrowRight className="h-3 w-3 text-[#94a3b8]" strokeWidth={1.8} />
          </button>
        </div>
      );
    }

    // 7. Generic Fallback for Phase 2 Extension Nodes
    const bp = snapshot.nodeRegistry?.find((b) => b.type === node.type || b.id === node.type);
    const records = snapshot.nodeRecords?.[node.id] || [];
    return (
      <div className="flex h-full flex-col justify-between">
        <div>
          <div className="flex items-center justify-between gap-2">
            <div className="flex min-w-0 items-center gap-2">
              <BlueprintIcon name={bp?.icon} className="h-4 w-4 shrink-0 text-[#64748b]" />
              <span className="truncate text-[14px] font-semibold text-[#0f172a]">{node.title}</span>
            </div>
            {renderSignalDot(node)}
          </div>
          <div className="mt-1.5 text-[11.5px] text-[#64748b]">
            {records.length > 0 ? `${records.length} 条记录` : node.subtitle || '扩展空间'}
          </div>
        </div>
        <div className="line-clamp-2 text-[11.5px] text-[#94a3b8]">
          {bp?.description || '双击进入内部空间'}
        </div>
      </div>
    );
  };

  return (
    <div
      ref={containerRef}
      data-drop-active={dropGhost ? 'true' : 'false'}
      onMouseDown={(e) => handleStageMouseDown(e, () => onSelectNode(null))}
      onMouseMove={handleStageMouseMove}
      onMouseUp={handleStageMouseUp}
      onMouseLeave={handleStageMouseUp}
      onDragOver={handleStageDragOver}
      onDragLeave={handleStageDragLeave}
      onDrop={handleStageDrop}
      className={`spatial-universe relative h-full w-full overflow-hidden select-none ${
        dragging ? 'cursor-grabbing' : 'cursor-default'
      }`}
    >
      {/* Serene Swan-Song Spatial Drop Reticle (follows cursor when dragging local files) */}
      {dropGhost && (
        <div className="pointer-events-none fixed inset-0 z-30">
          <div className="absolute inset-5 rounded-[28px] border border-dashed border-[#94a3b8]/60 bg-white/30 backdrop-blur-[1px]" />
          <div
            style={{
              left: dropGhost.screenX,
              top: dropGhost.screenY,
            }}
            className="absolute -translate-x-1/2 -translate-y-1/2 flex w-[248px] flex-col items-center justify-center rounded-2xl border border-[#cbd5e1] bg-white/95 px-5 py-5 text-center shadow-[0_20px_50px_-14px_rgba(15,23,42,0.16)] backdrop-blur-md"
          >
            <Upload className="h-4 w-4 text-[#3f76ff]" strokeWidth={1.7} />
            <div className="mt-2.5 text-[12.5px] font-semibold text-[#0f172a]">
              松手生成文档节点
            </div>
            <div className="mt-1 text-[11px] leading-snug text-[#64748b]">
              Moot 将理解内容并归位至对应领域
            </div>
          </div>
        </div>
      )}

      {/* Infinite Pan & Zoom Stage */}
      <div
        className="absolute inset-0 origin-top-left"
        style={{ transform: `translate(${pan.x}px, ${pan.y}px) scale(${zoom})` }}
      >
        {/* Collision-Free Swan Song Edge Layer */}
        <svg className="pointer-events-none absolute inset-0 z-10 h-[1400px] w-[2400px] overflow-visible">
          <defs>
            {markerColors.map((col) => (
              <marker
                key={col}
                id={`sp-swan-arr-${col.slice(1)}`}
                viewBox="0 0 10 10"
                refX="8.5"
                refY="5"
                markerWidth="5"
                markerHeight="5"
                orient="auto"
              >
                <path d="M 1 1.6 L 8.5 5 L 1 8.4 z" fill={col} />
              </marker>
            ))}
          </defs>

          {routedEdges.map((r) => {
            const srcNode = nodes.find((n) => n.id === r.edge.from);
            const dstNode = nodes.find((n) => n.id === r.edge.to);
            const working = Boolean(
              (srcNode && isNodeWorking(srcNode)) || (dstNode && isNodeWorking(dstNode))
            );
            const updated = Boolean(
              (srcNode && isNodeUpdated(srcNode)) || (dstNode && isNodeUpdated(dstNode))
            );
            const incident = Boolean(
              activeNodeId && (r.edge.from === activeNodeId || r.edge.to === activeNodeId)
            );
            const active = incident || working || updated;

            const isPrimary = r.tier === 'primary';
            // Resting state: ONLY primary spine edges are visible; secondary/feedback edges stay opacity 0!
            const groupOpacity = active
              ? 1
              : isPrimary
              ? activeNodeId
                ? 0.24
                : 0.92
              : 0;

            const strokeColor = active ? r.color : '#cbd5e1';
            const arrowColor = active ? r.color : '#94a3b8';
            const strokeWidth = active ? (isPrimary ? 1.85 : 1.45) : 1.45;
            const showParticle = isPrimary || active;

            return (
              <g
                key={r.edge.id}
                data-spatial-edge={r.edge.id}
                data-edge-tier={r.tier}
                data-edge-visible={groupOpacity > 0 ? 'true' : 'false'}
                className="spatial-edge-fade"
                style={{ opacity: groupOpacity }}
              >
                {active && (
                  <path
                    d={r.path}
                    fill="none"
                    stroke={r.color}
                    strokeWidth={5.5}
                    strokeOpacity={working ? 0.16 : 0.08}
                    strokeLinecap="round"
                  />
                )}
                <path
                  d={r.path}
                  fill="none"
                  stroke={strokeColor}
                  strokeWidth={strokeWidth}
                  strokeDasharray={r.dashed ? '4 4' : undefined}
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  markerEnd={`url(#sp-swan-arr-${arrowColor.slice(1)})`}
                />
                {showParticle && (
                  <circle
                    r={active ? 2.6 : 2.0}
                    fill={active ? r.color : '#94a3b8'}
                    opacity={active ? 0.92 : 0.6}
                  >
                    <animateMotion
                      dur={working ? '1.4s' : isPrimary && !active ? '3.8s' : r.dur}
                      repeatCount="indefinite"
                      path={r.path}
                    />
                  </circle>
                )}
              </g>
            );
          })}
        </svg>

        {/* Hover-Only Minimalist Relationship Labels (100% hidden at rest!) */}
        {routedEdges.map((r) => {
          if (!r.edge.label) return null;
          const srcNode = nodes.find((n) => n.id === r.edge.from);
          const dstNode = nodes.find((n) => n.id === r.edge.to);
          const active = Boolean(
            (activeNodeId && (r.edge.from === activeNodeId || r.edge.to === activeNodeId)) ||
              (srcNode && isNodeWorking(srcNode)) ||
              (dstNode && isNodeWorking(dstNode))
          );

          return (
            <div
              key={`lbl-${r.edge.id}`}
              data-edge-label={r.edge.id}
              data-visible={active ? 'true' : 'false'}
              style={{
                left: r.labelX,
                top: r.labelY,
                opacity: active ? 1 : 0,
              }}
              className="spatial-edge-fade pointer-events-none absolute z-30 -translate-x-1/2 -translate-y-1/2 whitespace-nowrap rounded-full border border-[#e2e8f0] bg-white/96 px-2.5 py-0.5 text-[10.5px] font-medium text-[#475569] shadow-[0_2px_10px_-2px_rgba(15,23,42,0.08)]"
            >
              {r.edge.label}
            </div>
          );
        })}

        {/* Museum-Grade Pure-White Architectural Cards */}
        {nodes.map((node) => {
          const dim = nodeDims(node);
          const working = isNodeWorking(node);
          const updated = isNodeUpdated(node);
          const selected = selectedNodeId === node.id;
          const isMailbox = node.type === 'mailbox';
          const isDraggingThis = dragState?.nodeId === node.id;

          return (
            <div
              key={node.id}
              role="button"
              tabIndex={0}
              data-spatial-interactive="true"
              data-spatial-stage={node.type}
              data-spatial-node-id={node.id}
              data-node-status={node.status || 'materialized'}
              data-working={working ? 'true' : 'false'}
              onMouseEnter={() => setHoveredNodeId(node.id)}
              onMouseLeave={() => setHoveredNodeId(null)}
              onMouseDown={(e) => {
                if (e.button !== 0) return;
                if ((e.target as HTMLElement).closest('button')) return;
                e.stopPropagation();
                dragSessionRef.current = {
                  nodeId: node.id,
                  startClientX: e.clientX,
                  startClientY: e.clientY,
                  origX: node.position.x,
                  origY: node.position.y,
                  moved: false,
                };
              }}
              onClick={() => {
                if (suppressNextClickRef.current) return;
                onSelectNode(node);
              }}
              onDoubleClick={() => onEnterView(viewForNode(node))}
              onKeyDown={(e) => {
                if (e.key === 'Enter') onEnterView(viewForNode(node));
              }}
              style={{
                transform: `translate3d(${node.position.x}px, ${node.position.y}px, 0)`,
                width: dim.w,
                height: dim.h,
              }}
              className={`group absolute left-0 top-0 z-20 cursor-pointer text-left focus:outline-none ${
                isDraggingThis ? 'spatial-node-dragging' : 'spatial-node-glide'
              }`}
            >
              <div
                className={`spatial-card-swan relative h-full w-full overflow-hidden rounded-[18px] ${
                  isMailbox ? 'px-5 py-0' : 'p-[22px]'
                } ${
                  working
                    ? 'spatial-node-working'
                    : updated
                    ? 'spatial-node-updated'
                    : selected
                    ? 'border-[#3f76ff]/70 ring-2 ring-[#3f76ff]/20'
                    : ''
                }`}
              >
                {renderNodeContent(node)}
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}
