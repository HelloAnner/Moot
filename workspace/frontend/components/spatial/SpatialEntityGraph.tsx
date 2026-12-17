'use client';

import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  BookOpen,
  Compass,
  GitPullRequest,
  Search,
  Sparkles,
  X,
} from 'lucide-react';
import type {
  BitbucketSyncData,
  PrEvalRunSummary,
  ProjectSnapshot,
  SpatialView,
} from '@/lib/moot-studio-types';
import { studioApi } from '@/lib/moot-studio-api';
import { PlaneStatusIcon } from '../studio/PlaneStatusIcon';
import { useStageViewport } from './useStageViewport';

interface SpatialEntityGraphProps {
  slug: string;
  snapshot: ProjectSnapshot;
  currentUserName: string | null;
  fitSignal: number;
  onViewportModifiedChange?: (modified: boolean) => void;
  onEnterView: (view: SpatialView) => void;
}

type EntityKind = 'domain' | 'document' | 'task' | 'pr';

interface GraphEntity {
  id: string;
  kind: EntityKind;
  col: number;
  title: string;
  subtitle: string;
  searchText: string;
  isMine: boolean;
  hasConflict: boolean;
  status?: string;
  evalStatus?: string;
  targetView: SpatialView;
}

interface GraphEdge {
  from: string;
  to: string;
  kind: 'belongs' | 'depends' | 'conflict' | 'delivers';
}

const NODE_W = 204;
const NODE_H = 56;
const COL_GAP = 104;
const ROW_GAP = 14;

function matchPerson(a?: string, b?: string | null): boolean {
  if (!a || !b) return false;
  const na = a.trim().toLowerCase();
  const nb = b.trim().toLowerCase();
  return Boolean(na && nb && (na === nb || na.includes(nb) || nb.includes(na)));
}

const COL_LABELS = ['01 · 架构领域', '02 · 文档与规格', '03 · 任务分工', '04 · 代码交付与 E2E'];

export function SpatialEntityGraph({
  slug,
  snapshot,
  currentUserName,
  fitSignal,
  onViewportModifiedChange,
  onEnterView,
}: SpatialEntityGraphProps) {
  const containerRef = useRef<HTMLDivElement>(null);
  const [filterMode, setFilterMode] = useState<'all' | 'mine' | 'conflicts'>('all');
  const [query, setQuery] = useState('');
  const [hoveredId, setHoveredId] = useState<string | null>(null);
  const [pinnedId, setPinnedId] = useState<string | null>(null);
  const [evalByPr, setEvalByPr] = useState<Record<string, PrEvalRunSummary>>({});

  const bbNode = useMemo(
    () => (snapshot.topology?.nodes || []).find((n) => n.type === 'bitbucket') || null,
    [snapshot.topology?.nodes]
  );
  const bbSync = (bbNode ? (snapshot.connectorData?.[bbNode.id] as BitbucketSyncData) : null) || null;

  useEffect(() => {
    if (!bbNode?.id) return;
    studioApi
      .listNodeEvalRuns(slug, bbNode.id)
      .then((res) => setEvalByPr(res.latestByPr || {}))
      .catch(() => {});
  }, [slug, bbNode?.id]);

  // Build real entity-level graph (Domains <-> Docs <-> Tasks <-> PRs + Conflicts)
  const graph = useMemo(() => {
    const entities: GraphEntity[] = [];
    const edges: GraphEdge[] = [];
    const conflictTaskIds = new Set<string>();
    for (const c of snapshot.conflicts || []) {
      conflictTaskIds.add(c.taskA);
      conflictTaskIds.add(c.taskB);
    }

    // Col 0: Real Architecture Domains
    const domains = snapshot.architecture?.domains || [];
    for (const d of domains) {
      entities.push({
        id: `dom:${d.id}`,
        kind: 'domain',
        col: 0,
        title: d.name,
        subtitle: d.owner || '未指定负责',
        searchText: `${d.id} ${d.name} ${d.owner} ${(d.code_roots || []).join(' ')}`.toLowerCase(),
        isMine: matchPerson(d.owner, currentUserName),
        hasConflict: false,
        targetView: { kind: 'domain', domainId: d.id },
      });
    }

    // Col 1: Real Documents (PRD + mounted child docs)
    const allNodes = [
      ...(snapshot.topology?.nodes || []),
      ...(snapshot.topology?.childNodes || []),
    ];
    const docNodes = allNodes
      .filter((n) => n.type === 'prd' || n.type === 'document')
      .slice(0, 12);
    for (const dn of docNodes) {
      const sum = snapshot.documentSummaries?.[dn.id];
      const eid = `doc:${dn.id}`;
      entities.push({
        id: eid,
        kind: 'document',
        col: 1,
        title: dn.title || sum?.title || dn.id,
        subtitle: sum ? `${sum.sectionCount} 节` : '文档节点',
        searchText: `${dn.id} ${dn.title} ${dn.parentNodeId || ''}`.toLowerCase(),
        isMine: false,
        hasConflict: false,
        targetView: dn.type === 'prd' ? { kind: 'prd' } : { kind: 'document', nodeId: dn.id },
      });
      if (dn.parentNodeId && domains.some((d) => d.id === dn.parentNodeId)) {
        edges.push({ from: `dom:${dn.parentNodeId}`, to: eid, kind: 'belongs' });
      }
    }

    // Col 2: Real Tasks
    const tasks = (snapshot.tasks || []).slice(0, 14);
    for (const t of tasks) {
      const eid = `task:${t.id}`;
      const isConflict = conflictTaskIds.has(t.id);
      entities.push({
        id: eid,
        kind: 'task',
        col: 2,
        title: `${t.id} ${t.handwritten_summary}`,
        subtitle: t.assignee || '待认领',
        searchText: `${t.id} ${t.handwritten_summary} ${t.assignee} ${t.domain_id} ${(t.owned_paths || []).join(' ')} ${(t.shared_touchpoints || []).join(' ')}`.toLowerCase(),
        isMine: matchPerson(t.assignee, currentUserName),
        hasConflict: isConflict,
        status: t.status,
        targetView: { kind: 'task', taskId: t.id },
      });
      if (domains.some((d) => d.id === t.domain_id)) {
        // Connect via domain doc if one exists, else direct from domain
        const domDoc = docNodes.find((dn) => dn.parentNodeId === t.domain_id);
        edges.push({
          from: domDoc ? `doc:${domDoc.id}` : `dom:${t.domain_id}`,
          to: eid,
          kind: 'belongs',
        });
      }
      for (const dep of t.depends_on || []) {
        if (tasks.some((x) => x.id === dep)) {
          edges.push({ from: `task:${dep}`, to: eid, kind: 'depends' });
        }
      }
    }

    // Conflict edges between colliding tasks
    for (const c of snapshot.conflicts || []) {
      if (tasks.some((t) => t.id === c.taskA) && tasks.some((t) => t.id === c.taskB)) {
        edges.push({ from: `task:${c.taskA}`, to: `task:${c.taskB}`, kind: 'conflict' });
      }
    }

    // Col 3: Real PRs & Eval Gate Status
    const prs = (bbSync?.pullRequests || [])
      .filter((p) => String(p.state).toUpperCase() !== 'DECLINED')
      .slice(0, 8);
    for (const pr of prs) {
      const ev = evalByPr[pr.id];
      const eid = `pr:${pr.id}`;
      entities.push({
        id: eid,
        kind: 'pr',
        col: 3,
        title: `#${pr.id} ${pr.title}`,
        subtitle: ev?.status === 'passed' ? `E2E 通过` : ev?.status === 'failed' ? 'E2E 拦截' : pr.state,
        searchText: `pr #${pr.id} ${pr.title} ${pr.sourceBranch} ${pr.author} ${(pr.linkedTaskIds || []).join(' ')}`.toLowerCase(),
        isMine: matchPerson(pr.author, currentUserName),
        hasConflict: ev?.status === 'failed' || ev?.status === 'conflict',
        evalStatus: ev?.status,
        targetView: bbNode
          ? { kind: 'bitbucket_eval', nodeId: bbNode.id, prId: pr.id, runId: ev?.id }
          : { kind: 'root' },
      });
      for (const tid of pr.linkedTaskIds || []) {
        if (tasks.some((t) => t.id === tid)) {
          edges.push({ from: `task:${tid}`, to: eid, kind: 'delivers' });
        }
      }
    }

    // Layout columns cleanly with vertical centering
    const buckets: GraphEntity[][] = [[], [], [], []];
    for (const ent of entities) buckets[ent.col].push(ent);

    const activeCols = buckets
      .map((items, idx) => ({ idx, label: COL_LABELS[idx], items }))
      .filter((c) => c.items.length > 0);
    const maxRows = Math.max(...activeCols.map((c) => c.items.length), 1);
    const totalH = Math.max(NODE_H, maxRows * NODE_H + Math.max(0, maxRows - 1) * ROW_GAP);

    const posMap = new Map<string, { x: number; y: number; entity: GraphEntity }>();
    const columns = activeCols.map((c, renderIdx) => {
      const x = renderIdx * (NODE_W + COL_GAP);
      const colH = c.items.length * NODE_H + Math.max(0, c.items.length - 1) * ROW_GAP;
      const startY = Math.round((totalH - colH) / 2);
      c.items.forEach((ent, rowIdx) => {
        posMap.set(ent.id, { x, y: startY + rowIdx * (NODE_H + ROW_GAP), entity: ent });
      });
      return { ...c, x };
    });

    const totalW = Math.max(
      NODE_W,
      columns.length * NODE_W + Math.max(0, columns.length - 1) * COL_GAP
    );

    return { entities, edges, columns, posMap, width: totalW, height: totalH };
  }, [snapshot, bbSync, bbNode, evalByPr, currentUserName]);

  // Compute highlighted impact set (by hover/pin, filter mode, or search query!)
  const highlightedIds = useMemo(() => {
    const q = query.trim().toLowerCase();
    const seeds = new Set<string>();

    const focusNode = hoveredId || pinnedId;
    if (focusNode) {
      seeds.add(focusNode);
    } else if (q) {
      for (const e of graph.entities) {
        if (e.searchText.includes(q)) seeds.add(e.id);
      }
    } else if (filterMode === 'mine') {
      for (const e of graph.entities) {
        if (e.isMine) seeds.add(e.id);
      }
    } else if (filterMode === 'conflicts') {
      for (const e of graph.entities) {
        if (e.hasConflict) seeds.add(e.id);
      }
    } else {
      return null; // All visible calmly
    }

    if (seeds.size === 0) return new Set<string>();
    const visited = new Set<string>(seeds);
    const queue = Array.from(seeds);
    while (queue.length) {
      const cur = queue.shift()!;
      for (const edge of graph.edges) {
        if (edge.from === cur && !visited.has(edge.to)) {
          visited.add(edge.to);
          queue.push(edge.to);
        } else if (edge.to === cur && !visited.has(edge.from)) {
          visited.add(edge.from);
          queue.push(edge.from);
        }
      }
    }
    return visited;
  }, [hoveredId, pinnedId, filterMode, query, graph.entities, graph.edges]);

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
      contentW: graph.width,
      contentH: graph.height,
      padX: 110,
      padTop: 126,
      padBottom: 136,
      minScale: 0.42,
      maxScale: 1.05,
    }),
    [graph.width, graph.height],
    fitSignal,
    onViewportModifiedChange
  );

  return (
    <div
      ref={containerRef}
      onMouseDown={(e) => handleStageMouseDown(e, () => setPinnedId(null))}
      onMouseMove={handleStageMouseMove}
      onMouseUp={handleStageMouseUp}
      onMouseLeave={handleStageMouseUp}
      className={`spatial-universe relative h-full w-full overflow-hidden select-none ${
        dragging ? 'cursor-grabbing' : 'cursor-grab'
      }`}
    >
      {/* Sub-header Impact Radar Controls (cleanly below top-center nav pill!) */}
      <div
        data-spatial-interactive="true"
        className="fixed left-1/2 top-[62px] z-20 flex -translate-x-1/2 items-center gap-2 rounded-full border border-[#e2e8f0]/90 bg-white/90 px-3 py-1 shadow-2xs backdrop-blur-xl"
      >
        <div className="flex items-center gap-0.5 rounded-full bg-[#f1f5f9] p-0.5 text-[10.5px]">
          {(
            [
              { k: 'all', label: '全量关系' },
              { k: 'mine', label: '与我相关' },
              { k: 'conflicts', label: '冲突链路' },
            ] as const
          ).map((tab) => (
            <button
              key={tab.k}
              type="button"
              onClick={() => {
                setFilterMode(tab.k);
                setPinnedId(null);
              }}
              className={`rounded-full px-2.5 py-0.5 font-medium transition ${
                filterMode === tab.k
                  ? 'bg-white text-[#0f172a] shadow-2xs'
                  : 'text-[#64748b] hover:text-[#0f172a]'
              }`}
            >
              {tab.label}
            </button>
          ))}
        </div>

        <span className="h-3 w-px bg-[#e2e8f0]" />

        <div className="flex items-center gap-1.5 px-1">
          <Search className="h-3 w-3 text-[#94a3b8]" />
          <input
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="搜文件/任务/PR 追踪影响面…"
            className="w-[170px] bg-transparent text-[11px] text-[#0f172a] placeholder:text-[#94a3b8] focus:outline-none"
          />
          {query && (
            <button
              type="button"
              onClick={() => setQuery('')}
              className="text-[#94a3b8] hover:text-[#0f172a]"
            >
              <X className="h-3 w-3" />
            </button>
          )}
        </div>
      </div>

      {/* Pure Spatial Entity Relationship Canvas */}
      <div
        style={{
          transform: `translate(${pan.x}px, ${pan.y}px) scale(${zoom})`,
          transformOrigin: '0 0',
          width: graph.width,
          height: graph.height,
          transition: dragging ? 'none' : 'transform 220ms cubic-bezier(0.22, 1, 0.36, 1)',
        }}
        className="relative"
      >
        {/* Quiet Column Labels */}
        {graph.columns.map((col) => (
          <div
            key={col.idx}
            style={{ left: col.x, top: -34, width: NODE_W }}
            className="pointer-events-none absolute flex items-center justify-between px-1 text-[10.5px] font-medium tracking-wide text-[#94a3b8]"
          >
            <span>{col.label}</span>
            <span className="font-studio-mono text-[10px]">{col.items.length}</span>
          </div>
        ))}

        {/* SVG Causal & Conflict Relationship Edges */}
        <svg
          width={graph.width}
          height={graph.height}
          className="pointer-events-none absolute inset-0 overflow-visible"
        >
          {graph.edges.map((edge, idx) => {
            const src = graph.posMap.get(edge.from);
            const dst = graph.posMap.get(edge.to);
            if (!src || !dst) return null;

            const isConflict = edge.kind === 'conflict';
            const sameCol = src.entity.col === dst.entity.col;
            const x1 = sameCol ? src.x + NODE_W : src.x + NODE_W;
            const y1 = src.y + NODE_H / 2;
            const x2 = sameCol ? dst.x + NODE_W : dst.x;
            const y2 = dst.y + NODE_H / 2;

            const d = sameCol
              ? `M ${x1} ${y1} C ${x1 + 36} ${y1}, ${x2 + 36} ${y2}, ${x2} ${y2}`
              : `M ${x1} ${y1} C ${x1 + 48} ${y1}, ${x2 - 48} ${y2}, ${x2} ${y2}`;

            const inFocus =
              !highlightedIds || (highlightedIds.has(edge.from) && highlightedIds.has(edge.to));

            const stroke = isConflict
              ? '#e11d48'
              : edge.kind === 'delivers'
              ? '#0891b2'
              : edge.kind === 'depends'
              ? '#6366f1'
              : '#94a3b8';

            return (
              <path
                key={`${edge.from}-${edge.to}-${idx}`}
                d={d}
                fill="none"
                stroke={stroke}
                strokeWidth={isConflict ? 1.8 : highlightedIds && inFocus ? 1.8 : 1.15}
                strokeDasharray={isConflict ? '4 3' : edge.kind === 'depends' ? '3 3' : undefined}
                strokeOpacity={inFocus ? (highlightedIds ? 0.78 : isConflict ? 0.65 : 0.28) : 0.05}
              />
            );
          })}
        </svg>

        {/* Real Entity Nodes */}
        {Array.from(graph.posMap.values()).map(({ x, y, entity }) => {
          const inFocus = !highlightedIds || highlightedIds.has(entity.id);
          const isPinned = pinnedId === entity.id;

          return (
            <button
              key={entity.id}
              type="button"
              data-spatial-interactive="true"
              data-testid={`entity-node-${entity.id}`}
              onMouseEnter={() => setHoveredId(entity.id)}
              onMouseLeave={() => setHoveredId(null)}
              onClick={(e) => {
                e.stopPropagation();
                setPinnedId((prev) => (prev === entity.id ? null : entity.id));
              }}
              onDoubleClick={(e) => {
                e.stopPropagation();
                onEnterView(entity.targetView);
              }}
              style={{
                left: x,
                top: y,
                width: NODE_W,
                height: NODE_H,
                opacity: inFocus ? 1 : 0.16,
              }}
              className={`spatial-card-swan absolute flex flex-col justify-between rounded-xl px-3 py-2 text-left transition-all duration-200 hover:-translate-y-0.5 ${
                entity.hasConflict
                  ? 'border-[#fecdd3] bg-[#fff9fa]'
                  : entity.evalStatus === 'passed'
                  ? 'border-[#a7f3d0]'
                  : 'border-[#e2e8f0]'
              } ${isPinned ? 'ring-2 ring-[#3f76ff]/40' : ''}`}
            >
              <div className="flex items-center gap-1.5">
                {entity.kind === 'domain' ? (
                  <Compass className="h-3 w-3 shrink-0 text-[#3f76ff]" />
                ) : entity.kind === 'document' ? (
                  <BookOpen className="h-3 w-3 shrink-0 text-[#64748b]" />
                ) : entity.kind === 'pr' ? (
                  <GitPullRequest className="h-3 w-3 shrink-0 text-[#0891b2]" />
                ) : entity.status ? (
                  <PlaneStatusIcon status={entity.status as any} className="h-3 w-3 shrink-0" />
                ) : (
                  <Sparkles className="h-3 w-3 shrink-0 text-[#94a3b8]" />
                )}
                <span className="truncate text-[11.5px] font-semibold text-[#0f172a]">
                  {entity.title}
                </span>
              </div>

              <div className="flex items-center justify-between gap-1 text-[10px] text-[#94a3b8]">
                <span className="truncate">{entity.subtitle}</span>
                {entity.hasConflict && (
                  <AlertTriangle className="h-2.5 w-2.5 shrink-0 text-[#e11d48]" />
                )}
              </div>
            </button>
          );
        })}
      </div>
    </div>
  );
}
