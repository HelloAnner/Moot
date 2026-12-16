'use client';

import React, { useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  ArrowUpRight,
  BookOpen,
  Compass,
  FileArchive,
  FileCode2,
  FileText,
  GitBranch,
  GitPullRequest,
  Inbox,
  Kanban,
  Layers,
  Sparkles,
  Upload,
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
  onDropFiles?: (files: File[], worldPos?: { x: number; y: number }) => void;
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

const DOC_CATEGORY_META: Record<
  string,
  { label: string; bg: string; text: string; iconBg: string }
> = {
  prd: { label: '需求补充', bg: 'bg-[#eff4ff]', text: 'text-[#2557d6]', iconBg: 'bg-[#eff4ff] text-[#3f76ff]' },
  architecture: { label: '架构设计', bg: 'bg-[#f0fdf4]', text: 'text-[#15803d]', iconBg: 'bg-[#f0fdf4] text-[#16a34a]' },
  design: { label: '技术方案', bg: 'bg-[#eef2ff]', text: 'text-[#4338ca]', iconBg: 'bg-[#eef2ff] text-[#4f46e5]' },
  api_spec: { label: '接口规格', bg: 'bg-[#ecfeff]', text: 'text-[#0e7490]', iconBg: 'bg-[#ecfeff] text-[#0891b2]' },
  meeting: { label: '评审决策', bg: 'bg-[#fffbeb]', text: 'text-[#b45309]', iconBg: 'bg-[#fffbeb] text-[#d97706]' },
  reference: { label: '参考资料', bg: 'bg-[#f1f5f9]', text: 'text-[#475569]', iconBg: 'bg-[#f1f5f9] text-[#475569]' },
  dev_note: { label: '研发文档', bg: 'bg-[#eff4ff]', text: 'text-[#2557d6]', iconBg: 'bg-[#eff4ff] text-[#3f76ff]' },
};

const EDGE_DEFAULT_COLOR: Record<string, string> = {
  flow: '#3f76ff',
  sync: '#d97706',
  event: '#6366f1',
  feedback: '#16a34a',
  webhook: '#0891b2',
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
  if (n.size?.w && n.size?.h) return n.size;
  if (n.type === 'tasks') return { w: 332, h: 420 };
  if (n.type === 'architecture') return { w: 344, h: 268 };
  if (n.type === 'mailbox') return { w: 344, h: 232 };
  if (n.type === 'bitbucket') return { w: 304, h: 280 };
  if (n.type === 'document') return { w: 288, h: 218 };
  return { w: 292, h: 276 };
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
  if (chars >= 10000) return `${(chars / 10000).toFixed(1)}万字`;
  if (chars >= 1000) return `${(chars / 1000).toFixed(1)}k字`;
  return `${chars}字`;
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
  const minTopY = nodes.reduce((min, n) => Math.min(min, n.position.y), 12);
  let feedbackLane = 0;

  const routed = edges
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

      // Explicit feedback arcs route gracefully OVER the top of all nodes in staggered lanes
      if (edge.kind === 'feedback') {
        const lane = feedbackLane++;
        const startX = src.position.x + sDim.w / 2;
        const startY = src.position.y;
        const endX = dst.position.x + dDim.w / 2;
        const endY = dst.position.y;
        const apexY = minTopY - 46 - lane * 44;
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

      // Vertical neighbor connection (roughly aligned vertically, e.g., Arch <-> Mailbox or Doc below PRD)
      if (Math.abs(dx) < Math.max(sDim.w, dDim.w) * 0.52) {
        const x1 = sx;
        const y1 = dy >= 0 ? src.position.y + sDim.h : src.position.y;
        const x2 = tx;
        const y2 = dy >= 0 ? dst.position.y : dst.position.y + dDim.h;
        const cy1 = y1 + (y2 - y1) * 0.46;
        const cy2 = y2 - (y2 - y1) * 0.46;
        return {
          edge,
          path: `M ${x1} ${y1} C ${x1} ${cy1}, ${x2} ${cy2}, ${x2} ${y2}`,
          color,
          labelX: (x1 + x2) / 2,
          labelY: (y1 + y2) / 2,
          dur: '2.6s',
          dashed,
        };
      }

      // Smooth horizontal S-curve (works cleanly both left->right and right->left for dynamic nodes)
      const forward = dx >= 0;
      const x1 = forward ? src.position.x + sDim.w : src.position.x;
      const x2 = forward ? dst.position.x : dst.position.x + dDim.w;
      const y1 = sy + (dy > 70 ? 34 : dy < -70 ? -34 : 0);
      const y2 = ty + (dy > 70 ? -24 : dy < -70 ? 24 : 0);
      const span = Math.max(Math.abs(x2 - x1) * 0.46, 48);
      const c1 = forward ? x1 + span : x1 - span;
      const c2 = forward ? x2 - span : x2 + span;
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

  // Gentle vertical de-overlap for edge pills that land very close to each other
  for (let i = 0; i < routed.length; i++) {
    for (let j = 0; j < i; j++) {
      if (
        Math.abs(routed[i].labelX - routed[j].labelX) < 84 &&
        Math.abs(routed[i].labelY - routed[j].labelY) < 22
      ) {
        routed[i].labelY += 22;
      }
    }
  }
  return routed;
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
 * L0 Panoramic R&D Spatial Canvas:
 * - Static Pure-Code Hand-Crafted Components (PRD, Architecture, Mailbox, Tasks, Bitbucket, Document)
 * - 100% Dynamic PostgreSQL-Driven Multi-Layer DAG (nodes, positions, logical edges)
 * - Native Drag-and-Drop Local File -> Instant Document Node -> Async Moot Global DAG Integration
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

  const nodes = snapshot.topology?.nodes || [];
  const edges = snapshot.topology?.edges || [];

  const routedEdges = useMemo(() => routeDynamicEdges(nodes, edges), [nodes, edges]);

  const nodesLayoutKey = nodes.map((n) => `${n.id}:${n.position.x},${n.position.y}`).join('|');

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
      if (nodes.length === 0) return null;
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
        minY = Math.min(minY, r.labelY - 22);
        maxY = Math.max(maxY, r.labelY + 22);
      }
      return {
        minX,
        minY,
        contentW: Math.max(maxX - minX, 560),
        contentH: Math.max(maxY - minY, 360),
        padX: 76,
        padTop: 72,
        padBottom: 174,
      };
    },
    [nodesLayoutKey, edges.length],
    fitSignal,
    onViewportModifiedChange
  );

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

  const conflictAssignees = useMemo(() => {
    const s = new Set<string>();
    for (const c of snapshot.conflicts) {
      s.add(c.assigneeA);
      s.add(c.assigneeB);
    }
    return s;
  }, [snapshot.conflicts]);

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
    const inProgress = snapshot.tasks.filter((t) => t.status === 'in_progress').length;
    const ready = snapshot.tasks.filter((t) => t.status === 'ready').length;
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

    const preview = [
      ...snapshot.tasks.filter((t) => t.status === 'in_progress'),
      ...snapshot.tasks.filter((t) => t.status === 'ready'),
      ...snapshot.tasks.filter((t) => t.status === 'review_or_blocked'),
      ...snapshot.tasks.filter((t) => t.status === 'backlog'),
      ...snapshot.tasks.filter((t) => t.status === 'done'),
    ].slice(0, 4);
    return { total, done, inProgress, ready, blocked, byPerson, preview };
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

  const dynamicDocCount = useMemo(
    () => nodes.filter((n) => n.type === 'document').length,
    [nodes]
  );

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

  const handleStageDragOver = (e: React.DragEvent<HTMLDivElement>) => {
    if (!e.dataTransfer.types.includes('Files')) return;
    e.preventDefault();
    e.stopPropagation();
    e.dataTransfer.dropEffect = 'copy';
    const rect = containerRef.current?.getBoundingClientRect();
    if (!rect) return;
    const sx = e.clientX - rect.left;
    const sy = e.clientY - rect.top;
    const worldX = Math.round((sx - pan.x) / zoom - 144);
    const worldY = Math.round((sy - pan.y) / zoom - 109);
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
        x: Math.round((sx - pan.x) / zoom - 144),
        y: Math.round((sy - pan.y) / zoom - 109),
      };
    }
    setDropGhost(null);
    onDropFiles?.(files, worldPos);
  };

  const markerColors = Array.from(new Set(routedEdges.map((r) => r.color)));

  const renderNodeContent = (node: SpatialFlowNode) => {
    // Phase 1 invariant: built-in core node types ALWAYS render pure hand-crafted React components.
    // Sandboxed JSX overrides are reserved for Phase 2 frozen non-core custom blueprints only.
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
            {renderLiveDot(node) && (
              <div className="pointer-events-none absolute right-1 top-1">{renderLiveDot(node)}</div>
            )}
          </div>
        );
      }
    }

    // 1. Crafted Dynamic Document Node (dragged local .md / .txt / .pdf / .zip / .json / .yaml)
    if (node.type === 'document') {
      const docSummary = snapshot.documentSummaries?.[node.id] || null;
      const cfg = node.config || {};
      const catKey = String(cfg.docCategory || 'dev_note');
      const cat = DOC_CATEGORY_META[catKey] || DOC_CATEGORY_META.dev_note;
      const analyzing = node.status === 'analyzing' || workingEntityIds.has(node.id);
      const author = cfg.author ? String(cfg.author) : null;
      const domainId = cfg.domainId ? String(cfg.domainId) : null;
      const domainName = cfg.domainName ? String(cfg.domainName) : null;
      const summary = String(cfg.summary || docSummary?.summary || '').trim();
      const tags: string[] = Array.isArray(cfg.tags) ? cfg.tags.slice(0, 3) : [];
      const fileExt = String(cfg.fileExt || '').toLowerCase();
      const fileName = String(cfg.fileName || docSummary?.sourceFilename || '');
      const linkedEdgesCount = edges.filter((e) => e.from === node.id || e.to === node.id).length;

      const DocIcon =
        fileExt === '.zip'
          ? FileArchive
          : ['.json', '.yaml', '.yml', '.sql', '.ts', '.proto', '.graphql'].includes(fileExt)
          ? FileCode2
          : FileText;

      return (
        <>
          <div>
            <div className="flex items-start justify-between gap-2">
              <div className="flex min-w-0 items-center gap-2.5">
                <span
                  className={`flex h-8 w-8 shrink-0 items-center justify-center rounded-xl ${cat.iconBg}`}
                >
                  <DocIcon className="h-4 w-4" />
                </span>
                <div className="min-w-0">
                  <div className="truncate text-[13.5px] font-semibold leading-snug text-[#0f172a]">
                    {node.title}
                  </div>
                  <div className="mt-0.5 flex items-center gap-1.5 text-[10px] text-[#94a3b8]">
                    <span
                      className={`rounded-md px-1.5 py-px font-medium ${cat.bg} ${cat.text}`}
                    >
                      {cat.label}
                    </span>
                    {author && <span className="truncate text-[#64748b]">{author}</span>}
                  </div>
                </div>
              </div>
              {renderLiveDot(node)}
            </div>

            {analyzing ? (
              <div className="mt-3 flex items-center gap-1.5 rounded-xl border border-[#c7d8ff] bg-[#eff4ff]/85 px-2.5 py-2 text-[11px] font-medium text-[#2557d6]">
                <Sparkles className="h-3.5 w-3.5 shrink-0 animate-pulse text-[#3f76ff]" />
                <span className="truncate">Moot 正在理解内容并关联全局 DAG…</span>
              </div>
            ) : (
              <>
                {domainName && (
                  <div className="mt-2.5 flex flex-wrap items-center gap-1.5">
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        if (domainId) onEnterView({ kind: 'domain', domainId });
                      }}
                      className="inline-flex items-center gap-1 rounded-full border border-[#bbf7d0] bg-[#f0fdf4] px-2 py-0.5 text-[10px] font-medium text-[#15803d] transition hover:border-[#16a34a]"
                    >
                      <Layers className="h-2.5 w-2.5" />
                      {domainName}
                    </button>
                    {linkedEdgesCount > 0 && (
                      <span className="font-studio-mono rounded-full bg-[#f8fafc] px-2 py-0.5 text-[10px] text-[#64748b] ring-1 ring-[#e2e8f0]">
                        {linkedEdgesCount} 关联
                      </span>
                    )}
                  </div>
                )}

                {summary && (
                  <p className="mt-2.5 line-clamp-2 text-[11.5px] leading-relaxed text-[#475569]">
                    {summary}
                  </p>
                )}

                {tags.length > 0 ? (
                  <div className="mt-2.5 flex flex-wrap gap-1">
                    {tags.map((tag) => (
                      <span
                        key={tag}
                        className="rounded-md bg-[#f8fafc] px-2 py-0.5 text-[10px] text-[#64748b] ring-1 ring-[#e2e8f0]/80"
                      >
                        {tag}
                      </span>
                    ))}
                  </div>
                ) : docSummary && docSummary.toc.length > 1 ? (
                  <div className="mt-2.5 space-y-1">
                    {docSummary.toc.slice(0, 2).map((sec) => (
                      <div
                        key={sec.id}
                        className="flex items-center gap-1.5 rounded-lg bg-[#f8fafc] px-2 py-1 text-[10.5px] text-[#475569]"
                      >
                        <span className="h-1 w-1 shrink-0 rounded-full bg-[#3f76ff]" />
                        <span className="truncate">{sec.heading}</span>
                      </div>
                    ))}
                  </div>
                ) : null}
              </>
            )}
          </div>

          <div className="mt-3.5 flex items-center justify-between border-t border-[#f1f5f9] pt-2.5 text-[11px]">
            <span
              className="font-studio-mono max-w-[168px] truncate text-[#64748b]"
              title={fileName}
            >
              {docSummary
                ? `${docSummary.sectionCount} 节 · ${formatCharsShort(docSummary.totalChars)}`
                : fileName || '文档已入库'}
            </span>
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                onEnterView({ kind: 'document', nodeId: node.id });
              }}
              className="inline-flex shrink-0 items-center gap-0.5 font-medium text-[#3f76ff] hover:underline"
            >
              阅读
              <ArrowUpRight className="h-3.5 w-3.5" />
            </button>
          </div>
        </>
      );
    }

    // 2. Crafted Core Node: PRD Source Document
    if (node.type === 'prd') {
      return (
        <>
          <div>
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2.5">
                <span className="flex h-8 w-8 items-center justify-center rounded-xl bg-[#eff4ff] text-[#3f76ff]">
                  <BookOpen className="h-4 w-4" />
                </span>
                <div>
                  <div className="flex items-center gap-1.5">
                    <span className="text-[13.5px] font-semibold text-[#0f172a]">{node.title}</span>
                    <span className="font-studio-mono rounded-md bg-[#eff4ff] px-1.5 py-px text-[9.5px] font-medium text-[#2557d6]">
                      v{prdMeta.version}
                    </span>
                  </div>
                  <div className="font-studio-mono text-[10px] text-[#94a3b8]">
                    {node.subtitle || '需求真值 · 分层切片'}
                  </div>
                </div>
              </div>
              {renderLiveDot(node)}
            </div>

            <div className="mt-3.5 line-clamp-1 text-[12.5px] font-medium text-[#1e293b]">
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
                  拖入本地 PRD 或 .zip 图文包自动切片入库
                </div>
              )}
            </div>
          </div>

          <div className="mt-4 flex items-center justify-between border-t border-[#f1f5f9] pt-3 text-[11px]">
            <span className="font-studio-mono text-[#64748b]">
              {prdMeta.sectionCount} 节 · {formatCharsShort(prdMeta.chars)}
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
              进入阅读
              <ArrowUpRight className="h-3.5 w-3.5" />
            </button>
          </div>
        </>
      );
    }

    // 3. Crafted Core Node: System Architecture Design
    if (node.type === 'architecture') {
      return (
        <>
          <div>
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2.5">
                <span className="flex h-8 w-8 items-center justify-center rounded-xl bg-[#f0fdf4] text-[#16a34a]">
                  <Compass className="h-4 w-4" />
                </span>
                <div>
                  <div className="flex items-center gap-1.5">
                    <span className="text-[13.5px] font-semibold text-[#0f172a]">{node.title}</span>
                    <span className="font-studio-mono rounded-md bg-[#f0fdf4] px-1.5 py-px text-[9.5px] font-medium text-[#15803d]">
                      v{snapshot.architecture.version}
                    </span>
                  </div>
                  <div className="font-studio-mono text-[10px] text-[#94a3b8]">
                    {snapshot.architecture.domains.length} 领域 · {totalComponents} 子模块
                    {archChildDocCount > 0 ? ` · ${archChildDocCount} 文档` : ''}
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
                      <span className="truncate">{d.owner} · {d.components?.length || 0}模块</span>
                      <span className="font-studio-mono shrink-0">{dTasks.length}任务</span>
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
              进入架构拓扑
              <ArrowUpRight className="h-3.5 w-3.5" />
            </button>
          </div>
        </>
      );
    }

    // 4. Crafted Core Node: Collaboration Mailbox & Shared Contracts
    if (node.type === 'mailbox') {
      return (
        <>
          <div>
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2.5">
                <span className="flex h-8 w-8 items-center justify-center rounded-xl bg-[#fffbeb] text-[#d97706]">
                  <Inbox className="h-4 w-4" />
                </span>
                <div>
                  <div className="text-[13.5px] font-semibold text-[#0f172a]">{node.title}</div>
                  <div className="font-studio-mono text-[10px] text-[#94a3b8]">
                    {contractTitles.length} 份契约 · {snapshot.mailbox.length} 条协作决策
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
              进入信箱
              <ArrowUpRight className="h-3.5 w-3.5" />
            </button>
          </div>
        </>
      );
    }

    // 5. Crafted Core Node: Tasks & Member Ownership
    if (node.type === 'tasks') {
      return (
        <>
          <div>
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2.5">
                <span className="flex h-8 w-8 items-center justify-center rounded-xl bg-[#eef2ff] text-[#4f46e5]">
                  <Kanban className="h-4 w-4" />
                </span>
                <div>
                  <div className="text-[13.5px] font-semibold text-[#0f172a]">{node.title}</div>
                  <div className="font-studio-mono text-[10px] text-[#94a3b8]">
                    {taskStats.done}/{taskStats.total} 已完成 · {taskStats.byPerson.length} 人分工
                  </div>
                </div>
              </div>
              <div className="flex items-center gap-1.5">
                {snapshot.conflicts.length > 0 && (
                  <span
                    title="存在路径重叠预警"
                    className="inline-flex items-center gap-0.5 rounded-full bg-[#fef2f2] px-1.5 py-0.5 text-[10px] font-medium text-[#b91c1c] ring-1 ring-[#fecaca]"
                  >
                    <AlertTriangle className="h-2.5 w-2.5" />
                    {snapshot.conflicts.length}
                  </span>
                )}
                {renderLiveDot(node)}
              </div>
            </div>

            <div className="mt-3 h-1.5 w-full overflow-hidden rounded-full bg-[#eef2f6]">
              <div
                className="h-full rounded-full bg-gradient-to-r from-[#3f76ff] to-[#16a34a] transition-all duration-300"
                style={{
                  width: `${taskStats.total ? Math.round((taskStats.done / taskStats.total) * 100) : 0}%`,
                }}
              />
            </div>

            {/* Per-Person Ownership Pulse Strip */}
            {taskStats.byPerson.length > 0 && (
              <div className="mt-3 flex flex-wrap gap-1.5">
                {taskStats.byPerson.slice(0, 4).map((p) => {
                  const inConflict = conflictAssignees.has(p.name);
                  return (
                    <span
                      key={p.name}
                      className={`inline-flex items-center gap-1.5 rounded-full border px-2 py-0.5 text-[10.5px] ${
                        inConflict
                          ? 'border-[#fecaca] bg-[#fef2f2]/80 text-[#991b1b]'
                          : 'border-[#e2e8f0] bg-[#f8fafc] text-[#334155]'
                      }`}
                    >
                      <span
                        className="flex h-3.5 w-3.5 items-center justify-center rounded-full text-[8.5px] font-semibold text-white"
                        style={{ backgroundColor: p.color }}
                      >
                        {p.name.slice(0, 1).toUpperCase()}
                      </span>
                      <span className="font-medium">{p.name}</span>
                      <span className="font-studio-mono text-[9.5px] text-[#64748b]">
                        {p.active}在手/{p.total}
                      </span>
                    </span>
                  );
                })}
              </div>
            )}

            <div className="mt-3 space-y-1.5">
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

          <div className="mt-3.5 space-y-2 border-t border-[#f1f5f9] pt-3">
            <div className="flex items-center justify-between text-[10.5px] text-[#64748b]">
              <span>● {taskStats.inProgress} 进行中</span>
              <span>○ {taskStats.ready} 可认领</span>
              <span>! {taskStats.blocked} 阻塞</span>
            </div>
            <div className="flex items-center justify-between text-[11px]">
              <span className="inline-flex items-center gap-1 text-[#64748b]">
                <Layers className="h-3 w-3" />
                {taskStats.total} 张边界卡
              </span>
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  onEnterView({ kind: 'tasks' });
                }}
                className="inline-flex items-center gap-0.5 font-medium text-[#3f76ff] hover:underline"
              >
                进入分工空间
                <ArrowUpRight className="h-3.5 w-3.5" />
              </button>
            </div>
          </div>
        </>
      );
    }

    // 6. Crafted Core Node: Bitbucket Code Delivery
    if (node.type === 'bitbucket') {
      const bb = (snapshot.connectorData?.[node.id] || null) as BitbucketSyncData | null;
      const status = bb?.status || 'awaiting_config';
      const prs = bb?.pullRequests || [];
      const branches = bb?.branches || [];

      return (
        <>
          <div>
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2.5">
                <span className="flex h-8 w-8 items-center justify-center rounded-xl bg-[#ecfeff] text-[#0891b2]">
                  <GitBranch className="h-4 w-4" />
                </span>
                <div className="min-w-0">
                  <div className="truncate text-[13.5px] font-semibold text-[#0f172a]">
                    {node.title}
                  </div>
                  <div className="font-studio-mono truncate text-[10px] text-[#94a3b8]">
                    {bb?.repoDisplay || node.subtitle || '待绑定仓库'}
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
                  <div className="flex shrink-0 items-center gap-1">
                    {pr.linkedTaskIds?.[0] && (
                      <span className="font-studio-mono rounded bg-[#ecfeff] px-1 py-px text-[9.5px] font-medium text-[#0e7490]">
                        {pr.linkedTaskIds[0]}
                      </span>
                    )}
                    <span className="font-studio-mono text-[10px] text-[#94a3b8]">#{pr.id}</span>
                  </div>
                </div>
              ))}
              {prs.length === 0 && (
                <div className="rounded-lg bg-[#f8fafc] px-3 py-2.5 text-[11px] leading-relaxed text-[#64748b]">
                  {status === 'connected'
                    ? `已连接 · ${branches.length} 条分支 · 暂无开放 PR`
                    : '双击绑定 Bitbucket 仓库，实时回流分支、PR 与 T-xxx 任务进度'}
                </div>
              )}
            </div>
          </div>

          <div className="mt-4 flex items-center justify-between border-t border-[#f1f5f9] pt-3 text-[11px]">
            <span className="font-studio-mono text-[#64748b]">
              {prs.length} PR · {branches.length || 0} 分支
            </span>
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                onEnterView({ kind: 'bitbucket', nodeId: node.id });
              }}
              className="inline-flex items-center gap-0.5 font-medium text-[#0891b2] hover:underline"
            >
              进入交付
              <ArrowUpRight className="h-3.5 w-3.5" />
            </button>
          </div>
        </>
      );
    }

    // Legacy / Phase 2 Custom Molecule Blueprint Node fallback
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
                {bp?.description || '双击进入内部空间'}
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
              : bp?.dataModelKind || '扩展节点'}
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
      {/* Whisper-Quiet Top Center Indicator */}
      <div className="pointer-events-none absolute left-1/2 top-4 z-20 -translate-x-1/2">
        <div className="inline-flex items-center gap-2 rounded-full border border-[#e4e7ef]/85 bg-white/84 px-3.5 py-1 text-[11px] text-[#64748b] shadow-2xs backdrop-blur-md">
          <span className="h-1.5 w-1.5 rounded-full bg-[#3f76ff]" />
          <span className="font-medium text-[#334155]">产研全景画布</span>
          <span className="text-[#cbd5e1]">·</span>
          <span>
            {nodes.length} 节点
            {dynamicDocCount > 0 ? `（含 ${dynamicDocCount} 文档）` : ''}
          </span>
          <span className="text-[#cbd5e1]">·</span>
          <span>拖入文档自动接入 DAG</span>
        </div>
      </div>

      {/* Serene Swan-Song Spatial Drop Reticle (follows cursor with exact landing preview) */}
      {dropGhost && (
        <div className="pointer-events-none fixed inset-0 z-30">
          <div className="absolute inset-4 rounded-[28px] border border-dashed border-[#3f76ff]/45 bg-[#eff4ff]/22 backdrop-blur-[1px]" />
          <div
            style={{
              left: dropGhost.screenX,
              top: dropGhost.screenY,
            }}
            className="absolute -translate-x-1/2 -translate-y-1/2 flex w-[256px] flex-col items-center justify-center rounded-2xl border border-[#93b4ff] bg-white/92 px-5 py-5 text-center shadow-[0_20px_50px_-14px_rgba(63,118,255,0.28)] backdrop-blur-md"
          >
            <span className="flex h-9 w-9 items-center justify-center rounded-xl bg-[#eff4ff] text-[#3f76ff]">
              <Upload className="h-4 w-4" />
            </span>
            <div className="mt-2.5 text-[12.5px] font-semibold text-[#0f172a]">
              松手在此生成文档节点
            </div>
            <div className="mt-1 text-[11px] leading-snug text-[#64748b]">
              自动切片入库，Moot 将理解内容并更新全局 DAG
            </div>
          </div>
        </div>
      )}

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
              <g key={r.edge.id} data-spatial-edge={r.edge.id}>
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
              data-node-status={node.status || 'materialized'}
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
