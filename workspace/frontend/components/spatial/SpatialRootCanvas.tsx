'use client';

import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  ArrowUpRight,
  BookOpen,
  Compass,
  FileCode2,
  GitBranch,
  GitPullRequest,
  Inbox,
  Kanban,
  Layers,
} from 'lucide-react';
import type {
  BitbucketSyncData,
  BoardId,
  DomainColorToken,
  ProjectSnapshot,
  SpatialFlowEdge,
  SpatialFlowNode,
  SpatialNodeAccent,
  SpatialView,
} from '@/lib/moot-studio-types';
import { PlaneStatusIcon } from '../studio/PlaneStatusIcon';
import { BlueprintIcon } from '../admin/GlobalConfigStudio';
import {
  SandboxedSpatialRenderer,
  computeRecordStats,
} from './SandboxedSpatialRenderer';

interface SpatialRootCanvasProps {
  snapshot: ProjectSnapshot;
  selectedNodeId: string | null;
  workingBoards: Set<BoardId>;
  workingEntityIds: Set<string>;
  updatedBoards: Set<BoardId>;
  updatedEntityIds: Set<string>;
  fitSignal: number;
  onSelectNode: (node: SpatialFlowNode | null) => void;
  onEnterView: (view: SpatialView) => void;
}

const DOMAIN_DOT_COLOR: Record<DomainColorToken, string> = {
  amber: '#3f76ff',
  sage: '#16a34a',
  terracotta: '#d97706',
  slate: '#6366f1',
  ochre: '#0891b2',
  linen: '#71717a',
};

const ACCENT_GRADIENT: Record<SpatialNodeAccent, string> = {
  blue: 'from-[#3f76ff] to-[#6366f1]',
  emerald: 'from-[#16a34a] to-[#3f76ff]',
  amber: 'from-[#d97706] to-[#f59e0b]',
  violet: 'from-[#4f46e5] to-[#16a34a]',
  cyan: 'from-[#0891b2] to-[#3f76ff]',
  slate: 'from-[#64748b] to-[#94a3b8]',
  rose: 'from-[#e11d48] to-[#f97316]',
};

const EDGE_DEFAULT_COLOR: Record<string, string> = {
  flow: '#3f76ff',
  sync: '#d97706',
  event: '#6366f1',
  feedback: '#16a34a',
  webhook: '#0891b2',
};

function nodeDims(n: SpatialFlowNode): { w: number; h: number } {
  if (n.size?.w && n.size?.h) return n.size;
  if (n.type === 'tasks') return { w: 312, h: 388 };
  if (n.type === 'architecture') return { w: 340, h: 256 };
  if (n.type === 'mailbox') return { w: 340, h: 214 };
  if (n.type === 'bitbucket') return { w: 300, h: 248 };
  return { w: 284, h: 248 };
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
  if (n.type === 'architecture') return { kind: 'architecture' };
  if (n.type === 'mailbox') return { kind: 'mailbox' };
  if (n.type === 'tasks') return { kind: 'tasks' };
  if (n.type === 'bitbucket') return { kind: 'bitbucket', nodeId: n.id };
  return { kind: 'molecule', nodeId: n.id };
}

interface RoutedFlowEdge {
  edge: SpatialFlowEdge;
  path: string;
  color: string;
  labelX: number;
  labelY: number;
  dur: string;
  dashed: boolean;
}

function routeDynamicEdges(
  nodes: SpatialFlowNode[],
  edges: SpatialFlowEdge[]
): RoutedFlowEdge[] {
  const map = new Map(nodes.map((n) => [n.id, n]));
  const minTopY = nodes.reduce((min, n) => Math.min(min, n.position.y), 20);
  let feedbackLane = 0;

  return edges
    .map((edge, idx) => {
      const src = map.get(edge.from);
      const dst = map.get(edge.to);
      if (!src || !dst) return null;

      const sDim = nodeDims(src);
      const dDim = nodeDims(dst);
      const sx = src.position.x + sDim.w / 2;
      const sy = src.position.y + sDim.h / 2;
      const tx = dst.position.x + dDim.w / 2;
      const ty = dst.position.y + dDim.h / 2;
      const dx = tx - sx;
      const dy = ty - sy;
      const color = edge.color || EDGE_DEFAULT_COLOR[edge.kind] || '#3f76ff';
      const dashed = Boolean(edge.dashed ?? (edge.kind === 'event' || edge.kind === 'feedback'));
      const dur = `${(2.9 + (idx % 4) * 0.45).toFixed(1)}s`;

      // Backward or explicit feedback arcs route gracefully OVER the top of all nodes in staggered lanes
      if (edge.kind === 'feedback' || dx < -sDim.w * 0.85) {
        const lane = feedbackLane++;
        const startX = src.position.x + sDim.w / 2;
        const startY = src.position.y;
        const endX = dst.position.x + dDim.w / 2;
        const endY = dst.position.y;
        const apexY = minTopY - 48 - lane * 44;
        const avgEndY = (startY + endY) / 2;
        const ctrlY = (apexY - 0.25 * avgEndY) / 0.75;
        return {
          edge,
          path: `M ${startX} ${startY} C ${startX} ${ctrlY}, ${endX} ${ctrlY}, ${endX} ${endY}`,
          color,
          labelX: (startX + endX) / 2,
          labelY: apexY,
          dur: '4.2s',
          dashed: true,
        };
      }

      // Vertical neighbor connection (same column, e.g. Architecture <-> Mailbox)
      if (Math.abs(dx) < Math.max(sDim.w, dDim.w) * 0.45) {
        const x1 = sx;
        const y1 = dy >= 0 ? src.position.y + sDim.h : src.position.y;
        const x2 = tx;
        const y2 = dy >= 0 ? dst.position.y : dst.position.y + dDim.h;
        const cy1 = y1 + (y2 - y1) * 0.45;
        const cy2 = y2 - (y2 - y1) * 0.45;
        return {
          edge,
          path: `M ${x1} ${y1} C ${x1} ${cy1}, ${x2} ${cy2}, ${x2} ${y2}`,
          color,
          labelX: (x1 + x2) / 2,
          labelY: (y1 + y2) / 2,
          dur: '2.5s',
          dashed,
        };
      }

      // Standard smooth horizontal S-curve with gentle port separation when multiple edges share a node
      const forward = dx >= 0;
      const x1 = forward ? src.position.x + sDim.w : src.position.x;
      const x2 = forward ? dst.position.x : dst.position.x + dDim.w;
      const y1 = sy + (dy > 60 ? 38 : dy < -60 ? -38 : 0);
      const y2 = ty + (dy > 60 ? -24 : dy < -60 ? 24 : 0);
      const c1 = x1 + (x2 - x1) * 0.48;
      const c2 = x2 - (x2 - x1) * 0.48;
      return {
        edge,
        path: `M ${x1} ${y1} C ${c1} ${y1}, ${c2} ${y2}, ${x2} ${y2}`,
        color,
        labelX: (x1 + x2) / 2,
        labelY: (y1 + y2) / 2,
        dur,
        dashed,
      };
    })
    .filter(Boolean) as RoutedFlowEdge[];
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
 * 100% Config-Driven Dynamic Root Spatial Canvas:
 * - Zero hardcoded nodes or pipelines; renders snapshot.topology.nodes & edges dynamically.
 * - Supports all registered Level-0 node types (prd, architecture, mailbox, tasks, bitbucket, ...).
 */
export function SpatialRootCanvas({
  snapshot,
  selectedNodeId,
  workingBoards,
  workingEntityIds,
  updatedBoards,
  updatedEntityIds,
  fitSignal,
  onSelectNode,
  onEnterView,
}: SpatialRootCanvasProps) {
  const containerRef = useRef<HTMLDivElement>(null);
  const [zoom, setZoom] = useState(0.92);
  const [pan, setPan] = useState({ x: 80, y: 110 });
  const [dragging, setDragging] = useState(false);
  const dragStart = useRef({ x: 0, y: 0, panX: 0, panY: 0 });
  const [hoveredNodeId, setHoveredNodeId] = useState<string | null>(null);

  const nodes = snapshot.topology?.nodes || [];
  const edges = snapshot.topology?.edges || [];

  const routedEdges = useMemo(() => routeDynamicEdges(nodes, edges), [nodes, edges]);

  const computeAutoFit = () => {
    const el = containerRef.current;
    if (!el || nodes.length === 0) return;
    let minX = Infinity;
    let minY = Infinity;
    let maxX = -Infinity;
    let maxY = -Infinity;
    for (const n of nodes) {
      const dim = nodeDims(n);
      minX = Math.min(minX, n.position.x);
      minY = Math.min(minY, n.position.y);
      maxX = Math.max(maxX, n.position.x + dim.w);
      maxY = Math.max(maxY, n.position.y + dim.h);
    }
    for (const r of routedEdges) {
      minY = Math.min(minY, r.labelY - 20);
      maxY = Math.max(maxY, r.labelY + 20);
    }
    const contentW = Math.max(maxX - minX, 500);
    const contentH = Math.max(maxY - minY, 340);
    const vw = el.clientWidth;
    const vh = el.clientHeight;
    const availW = Math.max(vw - 88, 620);
    const availH = Math.max(vh - 248, 320);
    const scale = Math.min(availW / contentW, availH / contentH, 1.04);
    const clamped = Math.max(0.46, Number(scale.toFixed(3)));
    const offsetX = Math.round((vw - contentW * clamped) / 2 - minX * clamped);
    const offsetY = Math.round(72 + (availH - contentH * clamped) / 2 - minY * clamped);
    setZoom(clamped);
    setPan({ x: offsetX, y: offsetY });
  };

  useEffect(() => {
    computeAutoFit();
    const onResize = () => computeAutoFit();
    window.addEventListener('resize', onResize);
    return () => window.removeEventListener('resize', onResize);
  }, [fitSignal, nodes.length, edges.length]);

  const prdMeta = useMemo(() => extractPrdMeta(snapshot.prd), [snapshot.prd]);
  const contractTitles = useMemo(
    () => extractContractHeadings(snapshot.contracts),
    [snapshot.contracts]
  );

  const taskStats = useMemo(() => {
    const total = snapshot.tasks.length;
    const done = snapshot.tasks.filter((t) => t.status === 'done').length;
    const inProgress = snapshot.tasks.filter((t) => t.status === 'in_progress').length;
    const ready = snapshot.tasks.filter((t) => t.status === 'ready').length;
    const blocked = snapshot.tasks.filter((t) => t.status === 'review_or_blocked').length;
    const preview = [
      ...snapshot.tasks.filter((t) => t.status === 'in_progress'),
      ...snapshot.tasks.filter((t) => t.status === 'ready'),
      ...snapshot.tasks.filter((t) => t.status === 'review_or_blocked'),
      ...snapshot.tasks.filter((t) => t.status === 'backlog'),
      ...snapshot.tasks.filter((t) => t.status === 'done'),
    ].slice(0, 4);
    return { total, done, inProgress, ready, blocked, preview };
  }, [snapshot.tasks]);

  const totalComponents = useMemo(
    () => snapshot.architecture.domains.reduce((acc, d) => acc + (d.components?.length || 0), 0),
    [snapshot.architecture.domains]
  );

  const handleMouseDown = (e: React.MouseEvent<HTMLDivElement>) => {
    if ((e.target as HTMLElement).closest('[data-spatial-interactive="true"]')) return;
    onSelectNode(null);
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
      setZoom((z) => Math.max(0.45, Math.min(1.5, Number((z * factor).toFixed(3)))));
    }
  };

  const isNodeWorking = (node: SpatialFlowNode): boolean => {
    if (workingEntityIds.has(node.id)) return true;
    const board = boardForNode(node);
    if (board !== 'topology' && workingBoards.has(board)) return true;
    // When a root topology edit has no specific entity id, softly glow newly impacted nodes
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

  const renderLiveDot = (node: SpatialFlowNode) => {
    if (isNodeWorking(node)) {
      return (
        <span
          data-stage-working={node.id}
          className="inline-flex h-2.5 w-2.5 shrink-0 animate-pulse rounded-full bg-gradient-to-tr from-[#3f76ff] via-[#8b5cf6] to-[#06b6d4] shadow-[0_0_8px_rgba(63,118,255,0.8)]"
        />
      );
    }
    if (isNodeUpdated(node)) {
      return (
        <span className="inline-flex h-2.5 w-2.5 shrink-0 rounded-full bg-[#10b981] shadow-[0_0_8px_rgba(16,185,129,0.7)]" />
      );
    }
    return null;
  };

  const markerColors = Array.from(new Set(routedEdges.map((r) => r.color)));

  const renderNodeContent = (node: SpatialFlowNode) => {
    // If this node has been dynamically bound to a custom blueprint renderer (e.g. node-tasks -> feishu_issue), render its freeform Surface!
    if (node.config?.displayBlueprintId) {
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
              fallback={
                <div className="p-2 text-xs text-slate-600">{node.title}</div>
              }
            />
            {renderLiveDot(node) && (
              <div className="pointer-events-none absolute right-1 top-1">{renderLiveDot(node)}</div>
            )}
          </div>
        );
      }
    }

    if (node.type === 'prd') {
      return (
        <>
          <div>
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <span className="flex h-8 w-8 items-center justify-center rounded-xl bg-[#eff4ff] text-[#3f76ff]">
                  <BookOpen className="h-4 w-4" />
                </span>
                <div>
                  <div className="text-[13.5px] font-semibold text-[#0f172a]">{node.title}</div>
                  <div className="font-studio-mono text-[10px] text-[#94a3b8]">
                    {node.subtitle || 'prd/PRD.md'}
                  </div>
                </div>
              </div>
              {renderLiveDot(node)}
            </div>

            <div className="mt-3.5 line-clamp-1 text-[13px] font-medium text-[#1e293b]">
              {prdMeta.title}
            </div>

            <div className="mt-2.5 space-y-1.5">
              {prdMeta.sections.slice(0, 3).map((sec) => (
                <div
                  key={sec}
                  className="flex items-center gap-2 rounded-lg bg-[#f8fafc] px-2.5 py-1.5 text-[11px] text-[#475569]"
                >
                  <span className="h-1 w-1 shrink-0 rounded-full bg-[#3f76ff]" />
                  <span className="truncate">{sec}</span>
                </div>
              ))}
              {prdMeta.sections.length === 0 && (
                <div className="rounded-lg border border-dashed border-[#cbd5e1] px-2.5 py-2 text-[11px] text-[#94a3b8]">
                  拖入超长 PRD 或 .zip 图文包
                </div>
              )}
            </div>
          </div>

          <div className="mt-4 flex items-center justify-between border-t border-[#f1f5f9] pt-3 text-[11px]">
            <span className="font-studio-mono text-[#64748b]">
              {prdMeta.sections.length} 节 ·{' '}
              {prdMeta.chars >= 1000 ? `${(prdMeta.chars / 1000).toFixed(1)}k字` : `${prdMeta.chars}字`}
              {prdMeta.images > 0 ? ` · ${prdMeta.images}图` : ''}
            </span>
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                onEnterView({ kind: 'prd' });
              }}
              className="inline-flex items-center gap-0.5 font-medium text-[#3f76ff] hover:underline"
            >
              进入
              <ArrowUpRight className="h-3.5 w-3.5" />
            </button>
          </div>
        </>
      );
    }

    if (node.type === 'architecture') {
      return (
        <>
          <div>
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <span className="flex h-8 w-8 items-center justify-center rounded-xl bg-[#f0fdf4] text-[#16a34a]">
                  <Compass className="h-4 w-4" />
                </span>
                <div>
                  <div className="text-[13.5px] font-semibold text-[#0f172a]">{node.title}</div>
                  <div className="font-studio-mono text-[10px] text-[#94a3b8]">
                    v{snapshot.architecture.version} · {snapshot.architecture.domains.length} 领域 ·{' '}
                    {totalComponents} 子模块
                  </div>
                </div>
              </div>
              {renderLiveDot(node)}
            </div>

            <div className="mt-3.5 grid grid-cols-2 gap-2">
              {snapshot.architecture.domains.slice(0, 4).map((d) => {
                const dot = DOMAIN_DOT_COLOR[d.color_token] || '#3f76ff';
                const dTasks = snapshot.tasks.filter((t) => t.domain_id === d.id);
                return (
                  <button
                    key={d.id}
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      onEnterView({ kind: 'domain', domainId: d.id });
                    }}
                    className="rounded-xl border border-[#e2e8f0] bg-[#f8fafc] px-2.5 py-2 text-left transition hover:border-[#3f76ff] hover:bg-white"
                  >
                    <div className="flex items-center gap-1.5">
                      <span
                        className="h-2 w-2 shrink-0 rounded-full"
                        style={{ backgroundColor: dot }}
                      />
                      <span className="truncate text-[11.5px] font-medium text-[#0f172a]">
                        {d.name}
                      </span>
                    </div>
                    <div className="mt-1 flex items-center justify-between text-[10px] text-[#64748b]">
                      <span>{d.components?.length || 0} 子模块</span>
                      <span className="font-studio-mono">{dTasks.length} 任务</span>
                    </div>
                  </button>
                );
              })}
            </div>
          </div>

          <div className="mt-4 flex items-center justify-between border-t border-[#f1f5f9] pt-3 text-[11px]">
            <span className="text-[#64748b]">
              {snapshot.architecture.edges.length} 条跨领域契约流
            </span>
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                onEnterView({ kind: 'architecture' });
              }}
              className="inline-flex items-center gap-0.5 font-medium text-[#3f76ff] hover:underline"
            >
              进入全景架构
              <ArrowUpRight className="h-3.5 w-3.5" />
            </button>
          </div>
        </>
      );
    }

    if (node.type === 'mailbox') {
      return (
        <>
          <div>
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <span className="flex h-8 w-8 items-center justify-center rounded-xl bg-[#fffbeb] text-[#d97706]">
                  <Inbox className="h-4 w-4" />
                </span>
                <div>
                  <div className="text-[13.5px] font-semibold text-[#0f172a]">{node.title}</div>
                  <div className="font-studio-mono text-[10px] text-[#94a3b8]">
                    {contractTitles.length} 份契约 · {snapshot.mailbox.length} 封信
                  </div>
                </div>
              </div>
              <div className="flex items-center gap-1.5">
                {renderLiveDot(node)}
                {snapshot.unreadCount > 0 && (
                  <span className="rounded-full bg-[#3f76ff] px-2 py-0.5 text-[10px] font-semibold text-white">
                    {snapshot.unreadCount} 未读
                  </span>
                )}
              </div>
            </div>

            <div className="mt-3 space-y-1.5">
              {snapshot.conflicts.length > 0 && (
                <div className="flex items-center gap-1.5 rounded-lg border border-[#fecaca] bg-[#fef2f2] px-2.5 py-1.5 text-[11px] font-medium text-[#b91c1c]">
                  <AlertTriangle className="h-3.5 w-3.5 shrink-0" />
                  {snapshot.conflicts.length} 处代码路径重叠预警
                </div>
              )}
              {contractTitles.slice(0, 2).map((ct) => (
                <div
                  key={ct}
                  className="flex items-center gap-2 rounded-lg bg-[#f8fafc] px-2.5 py-1.5 text-[11px] text-[#475569]"
                >
                  <FileCode2 className="h-3 w-3 shrink-0 text-[#d97706]" />
                  <span className="truncate">{ct}</span>
                </div>
              ))}
            </div>
          </div>

          <div className="mt-3.5 flex items-center justify-between border-t border-[#f1f5f9] pt-3 text-[11px]">
            <span className="truncate text-[#64748b]">
              {snapshot.mailbox[0]?.title || '暂无最新通知'}
            </span>
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                onEnterView({ kind: 'mailbox' });
              }}
              className="ml-2 inline-flex shrink-0 items-center gap-0.5 font-medium text-[#3f76ff] hover:underline"
            >
              进入
              <ArrowUpRight className="h-3.5 w-3.5" />
            </button>
          </div>
        </>
      );
    }

    if (node.type === 'tasks') {
      return (
        <>
          <div>
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <span className="flex h-8 w-8 items-center justify-center rounded-xl bg-[#eef2ff] text-[#4f46e5]">
                  <Kanban className="h-4 w-4" />
                </span>
                <div>
                  <div className="text-[13.5px] font-semibold text-[#0f172a]">{node.title}</div>
                  <div className="font-studio-mono text-[10px] text-[#94a3b8]">
                    {taskStats.done}/{taskStats.total} 已完成
                  </div>
                </div>
              </div>
              {renderLiveDot(node)}
            </div>

            <div className="mt-3 h-1.5 w-full overflow-hidden rounded-full bg-[#eef2f6]">
              <div
                className="h-full rounded-full bg-gradient-to-r from-[#3f76ff] to-[#16a34a] transition-all duration-300"
                style={{
                  width: `${taskStats.total ? Math.round((taskStats.done / taskStats.total) * 100) : 0}%`,
                }}
              />
            </div>

            <div className="mt-3.5 space-y-2">
              {taskStats.preview.map((t) => (
                <button
                  key={t.id}
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    onEnterView({ kind: 'task', taskId: t.id });
                  }}
                  className={`flex w-full items-center justify-between gap-2 rounded-xl border px-3 py-2 text-left transition hover:border-[#3f76ff] hover:bg-white ${
                    workingEntityIds.has(t.id)
                      ? 'border-[#3f76ff] bg-[#eff4ff]/80 ring-1 ring-[#8b5cf6]/50'
                      : 'border-[#e2e8f0] bg-[#f8fafc]'
                  }`}
                >
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-1.5">
                      <PlaneStatusIcon status={t.status} className="h-3 w-3 shrink-0" />
                      <span className="font-studio-mono shrink-0 whitespace-nowrap text-[10.5px] font-medium text-[#64748b]">
                        {t.id}
                      </span>
                      <span className="truncate text-[11.5px] font-medium text-[#0f172a]">
                        {t.handwritten_summary}
                      </span>
                    </div>
                  </div>
                  <span className="shrink-0 rounded-full bg-white px-2 py-0.5 text-[10px] font-medium text-[#475569] ring-1 ring-[#e2e8f0]">
                    {t.assignee}
                  </span>
                </button>
              ))}
            </div>
          </div>

          <div className="mt-4 space-y-2.5 border-t border-[#f1f5f9] pt-3">
            <div className="flex items-center justify-between text-[10.5px] text-[#64748b]">
              <span>● {taskStats.inProgress} 进行中</span>
              <span>○ {taskStats.ready} 可认领</span>
              <span>! {taskStats.blocked} 阻塞</span>
            </div>
            <div className="flex items-center justify-between text-[11px]">
              <span className="inline-flex items-center gap-1 text-[#64748b]">
                <Layers className="h-3 w-3" />
                {taskStats.total} 张悬浮卡
              </span>
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  onEnterView({ kind: 'tasks' });
                }}
                className="inline-flex items-center gap-0.5 font-medium text-[#3f76ff] hover:underline"
              >
                进入空间
                <ArrowUpRight className="h-3.5 w-3.5" />
              </button>
            </div>
          </div>
        </>
      );
    }

    // Typed Level-0 Connector Node: Bitbucket Repository
    if (node.type === 'bitbucket') {
      const bb = (snapshot.connectorData?.[node.id] || null) as BitbucketSyncData | null;
      const status = bb?.status || 'awaiting_config';
      const prs = bb?.pullRequests || [];
      const branches = bb?.branches || [];

      return (
        <>
          <div>
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <span className="flex h-8 w-8 items-center justify-center rounded-xl bg-[#ecfeff] text-[#0891b2]">
                  <GitBranch className="h-4 w-4" />
                </span>
                <div className="min-w-0">
                  <div className="truncate text-[13.5px] font-semibold text-[#0f172a]">
                    {node.title}
                  </div>
                  <div className="font-studio-mono truncate text-[10px] text-[#94a3b8]">
                    {bb?.repoDisplay || node.subtitle || 'Bitbucket'}
                  </div>
                </div>
              </div>
              <div className="flex items-center gap-1.5">
                {renderLiveDot(node)}
                <span
                  className={`h-2 w-2 rounded-full ${
                    status === 'connected'
                      ? 'bg-[#10b981]'
                      : status === 'error'
                      ? 'bg-[#ef4444]'
                      : 'bg-[#cbd5e1]'
                  }`}
                  title={status}
                />
              </div>
            </div>

            <div className="mt-3.5 space-y-1.5">
              {prs.slice(0, 2).map((pr) => (
                <div
                  key={pr.id}
                  className="flex items-center justify-between gap-2 rounded-lg bg-[#f8fafc] px-2.5 py-1.5 text-[11px]"
                >
                  <span className="flex min-w-0 items-center gap-1.5 text-[#334155]">
                    <GitPullRequest className="h-3 w-3 shrink-0 text-[#0891b2]" />
                    <span className="truncate">{pr.title}</span>
                  </span>
                  <span className="font-studio-mono shrink-0 text-[10px] text-[#94a3b8]">
                    #{pr.id}
                  </span>
                </div>
              ))}
              {prs.length === 0 && (
                <div className="rounded-lg bg-[#f8fafc] px-3 py-2.5 text-[11px] leading-relaxed text-[#64748b]">
                  {status === 'connected'
                    ? `已连接 · ${branches.length} 条分支 · 暂无开放 PR`
                    : '双击绑定 Bitbucket 仓库，或直接在底部告诉 Moot 仓库地址'}
                </div>
              )}
            </div>
          </div>

          <div className="mt-4 flex items-center justify-between border-t border-[#f1f5f9] pt-3 text-[11px]">
            <span className="font-studio-mono text-[#64748b]">
              {prs.length} PR · {branches.length || 1} 分支
            </span>
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                onEnterView({ kind: 'bitbucket', nodeId: node.id });
              }}
              className="inline-flex items-center gap-0.5 font-medium text-[#0891b2] hover:underline"
            >
              进入仓库
              <ArrowUpRight className="h-3.5 w-3.5" />
            </button>
          </div>
        </>
      );
    }

    // Dynamic Custom Molecule Blueprint Node (Moot-generated freeform UI + real PostgreSQL records!)
    const bp = snapshot.nodeRegistry?.find((b) => b.type === node.type || b.id === node.type);
    const records = snapshot.nodeRecords?.[node.id] || [];
    const mData = snapshot.nodeData?.[node.id];
    const previewItems = mData?.items || [];
    const previewEntries = mData?.stream?.entries || [];
    const previewGraphNodes = mData?.graph?.nodes || [];

    const fallbackSurface = (
      <>
        <div>
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <span className="flex h-8 w-8 items-center justify-center rounded-xl bg-[#eff4ff] text-[#3f76ff]">
                <BlueprintIcon name={bp?.icon} className="h-4 w-4" />
              </span>
              <div className="min-w-0">
                <div className="truncate text-[13.5px] font-semibold text-[#0f172a]">
                  {node.title}
                </div>
                <div className="font-studio-mono truncate text-[10px] text-[#94a3b8]">
                  {node.subtitle || bp?.dataModelKind || node.type}
                </div>
              </div>
            </div>
            {renderLiveDot(node)}
          </div>

          <div className="mt-3.5 space-y-1.5">
            {previewItems.length > 0 ? (
              previewItems.slice(0, 3).map((item) => (
                <div
                  key={item.id}
                  className="flex items-center justify-between gap-2 rounded-lg bg-[#f8fafc] px-2.5 py-1.5 text-[11px]"
                >
                  <span className="truncate text-[#334155]">{item.title}</span>
                  <span className="shrink-0 text-[10px] text-[#64748b]">{item.status}</span>
                </div>
              ))
            ) : previewEntries.length > 0 ? (
              previewEntries.slice(0, 2).map((ent) => (
                <div
                  key={ent.id}
                  className="truncate rounded-lg bg-[#f8fafc] px-2.5 py-1.5 text-[11px] text-[#475569]"
                >
                  {ent.title}
                </div>
              ))
            ) : previewGraphNodes.length > 0 ? (
              <div className="rounded-lg bg-[#f8fafc] px-3 py-2 text-[11px] text-[#64748b]">
                {previewGraphNodes.length} 个内部节点
              </div>
            ) : (
              <div className="line-clamp-2 rounded-lg bg-[#f8fafc] px-3 py-2.5 text-[11px] leading-relaxed text-[#64748b]">
                {bp?.description || '双击进入分子空间，底部直接对话驱动内容'}
              </div>
            )}
          </div>
        </div>

        <div className="mt-4 flex items-center justify-between border-t border-[#f1f5f9] pt-3 text-[11px]">
          <span className="font-studio-mono text-[#64748b]">
            {records.length > 0
              ? `${records.length} 条记录`
              : previewItems.length > 0
              ? `${previewItems.length} 项`
              : bp?.dataModelKind || '自定义组件'}
          </span>
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              onEnterView({ kind: 'molecule', nodeId: node.id });
            }}
            className="inline-flex items-center gap-0.5 font-medium text-[#3f76ff] hover:underline"
          >
            进入空间
            <ArrowUpRight className="h-3.5 w-3.5" />
          </button>
        </div>
      </>
    );

    if (bp?.surfaceCode) {
      return (
        <div className="relative h-full w-full">
          <SandboxedSpatialRenderer
            code={bp.surfaceCode}
            props={{
              node,
              blueprint: bp,
              records,
              connector: snapshot.connectorData?.[node.id],
              stats: computeRecordStats(records),
              mode: 'surface',
              onEnter: () => onEnterView({ kind: 'molecule', nodeId: node.id }),
            }}
            fallback={fallbackSurface}
          />
          {renderLiveDot(node) && (
            <div className="pointer-events-none absolute right-1 top-1">{renderLiveDot(node)}</div>
          )}
        </div>
      );
    }

    return fallbackSurface;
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
      {/* Whisper-Quiet Top Center Indicator */}
      <div className="pointer-events-none absolute left-1/2 top-4 z-20 -translate-x-1/2">
        <div className="inline-flex items-center gap-2 rounded-full border border-[#e4e7ef]/85 bg-white/80 px-3.5 py-1 text-[11px] text-[#64748b] shadow-2xs backdrop-blur-md">
          <span className="h-1.5 w-1.5 rounded-full bg-[#3f76ff]" />
          <span>全局动态数据流</span>
          <span className="text-[#cbd5e1]">·</span>
          <span>{nodes.length} 节点 · 双击深入</span>
        </div>
      </div>

      {/* Infinite Pan & Zoom Stage */}
      <div
        className="absolute inset-0 origin-top-left"
        style={{ transform: `translate(${pan.x}px, ${pan.y}px) scale(${zoom})` }}
      >
        {/* Dynamic Animated SVG Data-Flow Pipelines */}
        <svg className="pointer-events-none absolute inset-0 z-10 h-[1400px] w-[2400px] overflow-visible">
          <defs>
            {markerColors.map((col) => (
              <marker
                key={col}
                id={`sp-dyn-arr-${col.slice(1)}`}
                viewBox="0 0 10 10"
                refX="8"
                refY="5"
                markerWidth="6"
                markerHeight="6"
                orient="auto"
              >
                <path d="M 0 1.2 L 8.5 5 L 0 8.8 z" fill={col} />
              </marker>
            ))}
            <filter id="particle-glow" x="-50%" y="-50%" width="200%" height="200%">
              <feGaussianBlur stdDeviation="2.4" result="blur" />
              <feMerge>
                <feMergeNode in="blur" />
                <feMergeNode in="SourceGraphic" />
              </feMerge>
            </filter>
          </defs>

          {routedEdges.map((r) => {
            const srcNode = nodes.find((n) => n.id === r.edge.from);
            const dstNode = nodes.find((n) => n.id === r.edge.to);
            const working =
              (srcNode && isNodeWorking(srcNode)) || (dstNode && isNodeWorking(dstNode));
            const updated =
              (srcNode && isNodeUpdated(srcNode)) || (dstNode && isNodeUpdated(dstNode));
            const active =
              working ||
              updated ||
              hoveredNodeId === r.edge.from ||
              hoveredNodeId === r.edge.to ||
              selectedNodeId === r.edge.from ||
              selectedNodeId === r.edge.to;

            return (
              <g key={r.edge.id}>
                {active && (
                  <path
                    d={r.path}
                    fill="none"
                    stroke={r.color}
                    strokeWidth={7}
                    strokeOpacity={working ? 0.22 : 0.12}
                    strokeLinecap="round"
                  />
                )}
                <path
                  d={r.path}
                  fill="none"
                  stroke={r.color}
                  strokeWidth={active ? 2.1 : 1.5}
                  strokeOpacity={active ? 0.34 : 0.22}
                />
                <path
                  d={r.path}
                  fill="none"
                  stroke={r.color}
                  strokeWidth={active ? 2.1 : 1.6}
                  strokeDasharray={r.dashed ? '6 6' : '8 10'}
                  strokeOpacity={active ? 0.95 : 0.7}
                  markerEnd={`url(#sp-dyn-arr-${r.color.slice(1)})`}
                  className={working || updated ? 'spatial-flow-dash-fast' : 'spatial-flow-dash'}
                />
                <circle
                  r={active ? 3.8 : 2.9}
                  fill={r.color}
                  filter="url(#particle-glow)"
                  opacity={active ? 1 : 0.85}
                >
                  <animateMotion
                    dur={working ? '1.3s' : r.dur}
                    repeatCount="indefinite"
                    path={r.path}
                  />
                </circle>
              </g>
            );
          })}
        </svg>

        {/* Dynamic Pipeline Floating Labels */}
        {routedEdges.map((r) => (
          <div
            key={`lbl-${r.edge.id}`}
            style={{ left: r.labelX, top: r.labelY }}
            className="pointer-events-none absolute z-20 -translate-x-1/2 -translate-y-1/2 whitespace-nowrap rounded-full border border-[#e4e7ef] bg-white/92 px-2.5 py-0.5 text-[10.5px] font-medium text-[#64748b] shadow-2xs"
          >
            {r.edge.label}
          </div>
        ))}

        {/* Dynamically Rendered Typed Spatial Flow Nodes */}
        {nodes.map((node) => {
          const dim = nodeDims(node);
          const accent = ACCENT_GRADIENT[node.accent || 'blue'] || ACCENT_GRADIENT.blue;
          const working = isNodeWorking(node);
          const updated = isNodeUpdated(node);
          const selected = selectedNodeId === node.id;

          return (
            <div
              key={node.id}
              role="button"
              tabIndex={0}
              data-spatial-interactive="true"
              data-spatial-stage={node.type}
              data-spatial-node-id={node.id}
              data-working={working ? 'true' : 'false'}
              onMouseEnter={() => setHoveredNodeId(node.id)}
              onMouseLeave={() => setHoveredNodeId(null)}
              onClick={() => onSelectNode(node)}
              onDoubleClick={() => onEnterView(viewForNode(node))}
              onKeyDown={(e) => {
                if (e.key === 'Enter') onEnterView(viewForNode(node));
              }}
              style={{
                left: node.position.x,
                top: node.position.y,
                width: dim.w,
                minHeight: dim.h,
              }}
              className={`spatial-card group absolute z-20 flex cursor-pointer flex-col justify-between rounded-2xl p-5 text-left ${
                working
                  ? 'spatial-node-working'
                  : updated
                  ? 'spatial-node-updated'
                  : selected
                  ? 'ring-2 ring-[#3f76ff] ring-offset-2 ring-offset-[#f7f8fc] border-[#3f76ff]'
                  : ''
              }`}
            >
              <div
                className={`absolute inset-x-0 top-0 h-[3px] rounded-t-2xl bg-gradient-to-r ${accent}`}
              />
              {renderNodeContent(node)}
            </div>
          );
        })}
      </div>
    </div>
  );
}
