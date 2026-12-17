'use client';

import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  ArrowUpRight,
  CheckCircle2,
  GitPullRequest,
  Loader2,
  Minus,
  Plus,
  XCircle,
} from 'lucide-react';
import type {
  ArchitectureDomain,
  BitbucketPullRequest,
  BitbucketSyncData,
  DomainColorToken,
  PrEvalRunSummary,
  ProjectSnapshot,
  SpatialView,
  TaskMemo,
  TaskStatus,
} from '@/lib/moot-studio-types';
import { studioApi } from '@/lib/moot-studio-api';
import { PlaneStatusIcon } from '../studio/PlaneStatusIcon';
import { useStageViewport } from './useStageViewport';

interface SpatialTodayPanoramaProps {
  slug: string;
  snapshot: ProjectSnapshot;
  currentUserName: string | null;
  fitSignal: number;
  workingEntityIds: Set<string>;
  updatedEntityIds: Set<string>;
  onViewportModifiedChange?: (modified: boolean) => void;
  onEnterView: (view: SpatialView) => void;
  onQuickUpdateTaskStatus?: (taskId: string, status: TaskStatus) => Promise<void>;
}

type LodLevel = 'macro' | 'meso' | 'micro';
type ScopeFilter = 'live' | 'all' | 'mine';

const DOMAIN_DOT: Record<DomainColorToken, string> = {
  amber: '#3f76ff',
  sage: '#10b981',
  terracotta: '#f59e0b',
  slate: '#6366f1',
  ochre: '#0891b2',
  linen: '#64748b',
};

const AVATAR_PALETTE = ['#3f76ff', '#10b981', '#d97706', '#7c3aed', '#0891b2', '#e11d48', '#4f46e5'];

function shortName(raw?: string | null): string {
  if (!raw) return '未分配';
  const clean = raw.replace(/[（(][^）)]*[）)]/g, '').trim();
  return clean || raw.trim();
}

function normPerson(raw?: string | null): string {
  if (!raw) return '';
  return raw
    .replace(/[（(][^）)]*[）)]/g, '')
    .replace(/[-_.\s]+/g, '')
    .trim()
    .toLowerCase();
}

function matchPerson(a?: string | null, b?: string | null): boolean {
  if (!a || !b) return false;
  const na = a.trim().toLowerCase();
  const nb = b.trim().toLowerCase();
  if (!na || !nb) return false;
  if (na === nb || na.includes(nb) || nb.includes(na)) return true;
  const sa = normPerson(a);
  const sb = normPerson(b);
  return Boolean(sa && sb && (sa === sb || sa.includes(sb) || sb.includes(sa)));
}

function personColor(name: string): string {
  let h = 0;
  const key = shortName(name);
  for (let i = 0; i < key.length; i++) h = (h * 31 + key.charCodeAt(i)) % 997;
  return AVATAR_PALETTE[h % AVATAR_PALETTE.length];
}

function nextQuickStatus(status: TaskStatus): { next: TaskStatus; label: string } | null {
  if (status === 'backlog' || status === 'ready') return { next: 'in_progress', label: '开始' };
  if (status === 'in_progress' || status === 'review_or_blocked') return { next: 'done', label: '完成' };
  return null;
}

interface PositionedTask {
  id: string;
  task: TaskMemo;
  x: number;
  y: number;
  domainId: string;
  isMine: boolean;
  isActive: boolean;
  hasConflict: boolean;
  avatarColor: string;
}

interface PositionedPr {
  id: string;
  pr: BitbucketPullRequest;
  primaryTaskId: string;
  linkedTaskIds: string[];
  x: number;
  y: number;
  isOpen: boolean;
  isMine: boolean;
  evalRun?: PrEvalRunSummary;
}

interface DomainIsland {
  domain: ArchitectureDomain;
  x: number;
  y: number;
  w: number;
  h: number;
  dotColor: string;
  people: Array<{ name: string; color: string; isActive: boolean; isMine: boolean }>;
  activeCount: number;
  totalCount: number;
}

// Clean spatial proportions: crisp at ~85-95% macro default, zero overlap even at 135% micro!
const ISLAND_PAD_X = 32;
const ISLAND_HEADER_H = 54;
const ISLAND_PAD_BOTTOM = 28;
const SLOT_W = 198;
const PR_SLOT_W = 152;
const SLOT_H = 124;
const COL_GAP = 104;
const ISLAND_GAP_Y = 30;

export function SpatialTodayPanorama({
  slug,
  snapshot,
  currentUserName,
  fitSignal,
  workingEntityIds,
  updatedEntityIds,
  onViewportModifiedChange,
  onEnterView,
  onQuickUpdateTaskStatus,
}: SpatialTodayPanoramaProps) {
  const containerRef = useRef<HTMLDivElement>(null);
  const [evalByPr, setEvalByPr] = useState<Record<string, PrEvalRunSummary>>({});
  // Default to 'live' (active + upcoming tasks & open PRs) so the canvas stays ultra-clean & calm!
  const [scopeFilter, setScopeFilter] = useState<ScopeFilter>('live');
  const [focusedPerson, setFocusedPerson] = useState<string | null>(null);
  const [hoveredId, setHoveredId] = useState<string | null>(null);
  const [selectedId, setSelectedId] = useState<string | null>(null);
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

  // Build airy Floating Architecture Domain Islands arranged naturally by dependency flow!
  const layout = useMemo(() => {
    const allTasks = snapshot.tasks || [];
    const liveTasks = allTasks.filter((t) => t.status !== 'done');
    const doneCount = allTasks.length - liveTasks.length;

    // Choose visible tasks: 'live' falls back to allTasks if every task is already done
    const visibleTasks =
      scopeFilter === 'all'
        ? allTasks
        : scopeFilter === 'mine'
        ? (() => {
            const mine = allTasks.filter((t) => matchPerson(t.assignee, currentUserName));
            return mine.length > 0 ? mine : liveTasks.length > 0 ? liveTasks : allTasks;
          })()
        : liveTasks.length > 0
        ? liveTasks
        : allTasks;

    const visibleTaskMap = new Map(visibleTasks.map((t) => [t.id, t]));
    const conflicts = (snapshot.conflicts || []).filter(
      (c) => visibleTaskMap.has(c.taskA) && visibleTaskMap.has(c.taskB)
    );
    const conflictTaskSet = new Set<string>();
    for (const c of conflicts) {
      conflictTaskSet.add(c.taskA);
      conflictTaskSet.add(c.taskB);
    }

    const memberColorMap = new Map<string, string>();
    for (const m of snapshot.meta.members || []) {
      if (m.avatarColor) {
        memberColorMap.set(shortName(m.name), m.avatarColor);
        memberColorMap.set(m.name, m.avatarColor);
      }
    }
    const colorOf = (name: string) =>
      memberColorMap.get(name) || memberColorMap.get(shortName(name)) || personColor(name);

    // 1. Compute topological wave among VISIBLE tasks only (compact 0..3 waves in live mode!)
    const waveMemo = new Map<string, number>();
    const visiting = new Set<string>();
    const computeWave = (id: string): number => {
      if (waveMemo.has(id)) return waveMemo.get(id)!;
      if (visiting.has(id)) return 0;
      visiting.add(id);
      const t = visibleTaskMap.get(id);
      let maxDep = -1;
      for (const depId of t?.depends_on || []) {
        if (visibleTaskMap.has(depId)) {
          maxDep = Math.max(maxDep, computeWave(depId));
        }
      }
      visiting.delete(id);
      const w = maxDep + 1;
      waveMemo.set(id, w);
      return w;
    };
    for (const t of visibleTasks) computeWave(t.id);

    // 2. Link PRs cleanly (in 'live' mode prioritize OPEN PRs + PRs directly linked to visible tasks!)
    const rawPrs = (bbSync?.pullRequests || [])
      .filter((p) => {
        const st = String(p.state || '').toUpperCase();
        if (st === 'DECLINED') return false;
        if (scopeFilter === 'live') return st === 'OPEN' || (p.linkedTaskIds || []).some((id) => visibleTaskMap.has(id));
        return true;
      })
      .sort((a, b) => {
        const ao = String(a.state).toUpperCase() === 'OPEN' ? 0 : 1;
        const bo = String(b.state).toUpperCase() === 'OPEN' ? 0 : 1;
        if (ao !== bo) return ao - bo;
        return Number(b.id) - Number(a.id);
      })
      .slice(0, scopeFilter === 'live' ? 6 : 10);

    const prsByTask = new Map<string, Array<{ pr: BitbucketPullRequest; linkedTaskIds: string[] }>>();
    for (const pr of rawPrs) {
      const explicit = new Set<string>();
      for (const tid of pr.linkedTaskIds || []) {
        if (visibleTaskMap.has(tid)) explicit.add(tid);
      }
      const rxMatches = `${pr.title} ${pr.sourceBranch || ''}`.match(/\bT-\d+\b/gi) || [];
      for (const m of rxMatches) {
        const up = m.toUpperCase();
        if (visibleTaskMap.has(up)) explicit.add(up);
      }

      const isOpen = String(pr.state || '').toUpperCase() === 'OPEN';
      if (explicit.size === 0 && isOpen) {
        const authorTasks = visibleTasks.filter((t) => matchPerson(t.assignee, pr.author));
        const activeAuthorTasks = authorTasks.filter(
          (t) => t.status === 'in_progress' || t.status === 'review_or_blocked'
        );
        const titleLower = `${pr.title} ${pr.sourceBranch || ''}`.toLowerCase();
        const best =
          activeAuthorTasks.find((t) =>
            titleLower.includes('l3')
              ? t.domain_id.includes('l3')
              : titleLower.includes('l4')
              ? t.domain_id.includes('l4')
              : false
          ) ||
          activeAuthorTasks[0] ||
          authorTasks[0];
        if (best) explicit.add(best.id);
      }

      const linked = Array.from(explicit);
      if (linked.length === 0) continue;

      const primary = [...linked].sort((a, b) => {
        const ta = visibleTaskMap.get(a)!;
        const tb = visibleTaskMap.get(b)!;
        const score = (t: TaskMemo) =>
          t.status === 'in_progress' ? 0 : t.status === 'review_or_blocked' ? 1 : t.status === 'ready' ? 2 : 3;
        return score(ta) - score(tb);
      })[0];

      const list = prsByTask.get(primary) || [];
      // Keep 1 most relevant PR per task in live mode for crystal-clear serenity
      const cap = scopeFilter === 'live' ? 1 : 2;
      if (list.length < cap) {
        list.push({ pr, linkedTaskIds: linked });
        prsByTask.set(primary, list);
      }
    }

    // 3. Group visible tasks into active Architecture Domain Islands
    const domainById = new Map((snapshot.architecture.domains || []).map((d) => [d.id, d]));
    const domainBuckets = new Map<string, TaskMemo[]>();
    for (const t of visibleTasks) {
      const domId = domainById.has(t.domain_id) ? t.domain_id : '__unassigned__';
      const arr = domainBuckets.get(domId) || [];
      arr.push(t);
      domainBuckets.set(domId, arr);
    }

    // Compute each domain island's internal layout & natural column rank (0..2/3)
    interface RawIsland {
      domain: ArchitectureDomain;
      tasks: TaskMemo[];
      minWave: number;
      avgWave: number;
      hasActive: boolean;
      hasMine: boolean;
      colRank: number;
      w: number;
      h: number;
      localTasks: Array<{ task: TaskMemo; lx: number; ly: number }>;
      localPrs: Array<{ pr: BitbucketPullRequest; primaryTaskId: string; linkedTaskIds: string[]; lx: number; ly: number }>;
      people: Array<{ name: string; color: string; isActive: boolean; isMine: boolean }>;
    }

    const rawIslands: RawIsland[] = [];
    for (const [domId, domTasks] of domainBuckets.entries()) {
      const domain: ArchitectureDomain = domainById.get(domId) || {
        id: '__unassigned__',
        name: '全局协作任务',
        layer: 'foundation',
        owner: '团队',
        responsibility: '',
        code_roots: [],
        prd_refs: [],
        position: { x: 0, y: 0 },
        color_token: 'linen',
        components: [],
        internal_edges: [],
      };

      // Sort tasks inside this island by wave then status
      const sorted = [...domTasks].sort((a, b) => {
        const dw = (waveMemo.get(a.id) ?? 0) - (waveMemo.get(b.id) ?? 0);
        if (dw !== 0) return dw;
        return a.id.localeCompare(b.id);
      });

      // In live mode give each task its own unobstructed horizontal lane so PR satellites never sit in front of sibling tasks
      const maxPerRow = scopeFilter === 'live' ? 1 : 2;
      const localTasks: Array<{ task: TaskMemo; lx: number; ly: number }> = [];
      const localPrs: Array<{ pr: BitbucketPullRequest; primaryTaskId: string; linkedTaskIds: string[]; lx: number; ly: number }> = [];

      let rowIdx = 0;
      let colCursorX = ISLAND_PAD_X;
      let itemsInRow = 0;
      let maxIslandW = 246;

      for (const t of sorted) {
        const attached = prsByTask.get(t.id) || [];
        const unitW = SLOT_W + (attached.length > 0 ? PR_SLOT_W : 0);

        if (itemsInRow >= maxPerRow) {
          rowIdx += 1;
          colCursorX = ISLAND_PAD_X;
          itemsInRow = 0;
        }

        const tx = colCursorX + SLOT_W / 2;
        const ty = ISLAND_HEADER_H + rowIdx * SLOT_H + SLOT_H / 2;
        localTasks.push({ task: t, lx: tx, ly: ty });

        attached.forEach((item, pIdx) => {
          const px = colCursorX + SLOT_W + PR_SLOT_W / 2 - 14;
          const py = ty + (attached.length === 1 ? 0 : pIdx === 0 ? -30 : 30);
          localPrs.push({
            pr: item.pr,
            primaryTaskId: t.id,
            linkedTaskIds: item.linkedTaskIds,
            lx: px,
            ly: py,
          });
        });

        colCursorX += unitW + 12;
        maxIslandW = Math.max(maxIslandW, colCursorX - 12 + ISLAND_PAD_X);
        itemsInRow += 1;
      }

      const numRows = rowIdx + 1;
      const h = ISLAND_HEADER_H + numRows * SLOT_H + ISLAND_PAD_BOTTOM;

      // People inside this island
      const pMap = new Map<string, { name: string; color: string; isActive: boolean; isMine: boolean }>();
      for (const t of sorted) {
        const s = shortName(t.assignee);
        if (!s || s === '未分配') continue;
        const isAct = t.status === 'in_progress' || t.status === 'review_or_blocked';
        const isMe = matchPerson(t.assignee, currentUserName);
        const cur = pMap.get(s);
        if (cur) {
          cur.isActive = cur.isActive || isAct;
          cur.isMine = cur.isMine || isMe;
        } else {
          pMap.set(s, { name: s, color: colorOf(t.assignee), isActive: isAct, isMine: isMe });
        }
      }

      const waves = sorted.map((t) => waveMemo.get(t.id) ?? 0);
      const minWave = Math.min(...waves);
      const avgWave = waves.reduce((a, b) => a + b, 0) / waves.length;

      rawIslands.push({
        domain,
        tasks: sorted,
        minWave,
        avgWave,
        hasActive: sorted.some((t) => t.status === 'in_progress' || t.status === 'review_or_blocked'),
        hasMine: sorted.some((t) => matchPerson(t.assignee, currentUserName)),
        colRank: Math.min(3, Math.round(minWave)),
        w: Math.round(maxIslandW),
        h: Math.round(h),
        localTasks,
        localPrs,
        people: Array.from(pMap.values()).sort((a, b) =>
          a.isMine !== b.isMine ? (a.isMine ? -1 : 1) : a.isActive !== b.isActive ? (a.isActive ? -1 : 1) : 0
        ),
      });
    }

    // Group domain islands into clean left-to-right flow columns (0, 1, 2...)
    const uniqueCols = Array.from(new Set(rawIslands.map((r) => r.colRank))).sort((a, b) => a - b);
    const colMap = new Map(uniqueCols.map((c, idx) => [c, idx]));
    const columns: RawIsland[][] = uniqueCols.map(() => []);
    for (const isl of rawIslands) {
      columns[colMap.get(isl.colRank) ?? 0].push(isl);
    }

    // Sort islands vertically inside each column so conflicting domains sit RIGHT next to each other!
    for (const col of columns) {
      col.sort((a, b) => {
        const aHasConflict = a.tasks.some((t) => conflictTaskSet.has(t.id));
        const bHasConflict = b.tasks.some((t) => conflictTaskSet.has(t.id));
        if (aHasConflict !== bHasConflict) return aHasConflict ? -1 : 1;
        if (a.hasActive !== b.hasActive) return a.hasActive ? -1 : 1;
        if (a.hasMine !== b.hasMine) return a.hasMine ? -1 : 1;
        return a.avgWave - b.avgWave;
      });
    }

    // Compute exact column widths & optically centered vertical stacks
    const colWidths = columns.map((col) => Math.max(...col.map((i) => i.w), 240));
    const colHeights = columns.map(
      (col) => col.reduce((sum, i) => sum + i.h, 0) + Math.max(0, col.length - 1) * ISLAND_GAP_Y
    );
    const totalH = Math.max(...colHeights, 360);

    const islands: DomainIsland[] = [];
    const positionedTasks: PositionedTask[] = [];
    const positionedPrs: PositionedPr[] = [];
    const taskPosMap = new Map<string, PositionedTask>();

    let curColX = 0;
    columns.forEach((col, cIdx) => {
      const colW = colWidths[cIdx];
      const colH = colHeights[cIdx];
      let curY = Math.round((totalH - colH) / 2);

      for (const raw of col) {
        const ix = curColX;
        const iy = curY;
        islands.push({
          domain: raw.domain,
          x: ix,
          y: iy,
          w: raw.w,
          h: raw.h,
          dotColor: (raw.domain.color_token && DOMAIN_DOT[raw.domain.color_token]) || '#64748b',
          people: raw.people,
          activeCount: raw.tasks.filter(
            (t) => t.status === 'in_progress' || t.status === 'review_or_blocked'
          ).length,
          totalCount: raw.tasks.length,
        });

        for (const lt of raw.localTasks) {
          const pt: PositionedTask = {
            id: lt.task.id,
            task: lt.task,
            x: Math.round(ix + lt.lx),
            y: Math.round(iy + lt.ly),
            domainId: raw.domain.id,
            isMine: matchPerson(lt.task.assignee, currentUserName),
            isActive: lt.task.status === 'in_progress' || lt.task.status === 'review_or_blocked',
            hasConflict: conflictTaskSet.has(lt.task.id),
            avatarColor: colorOf(lt.task.assignee),
          };
          positionedTasks.push(pt);
          taskPosMap.set(pt.id, pt);
        }

        for (const lp of raw.localPrs) {
          positionedPrs.push({
            id: `pr-${lp.pr.id}`,
            pr: lp.pr,
            primaryTaskId: lp.primaryTaskId,
            linkedTaskIds: lp.linkedTaskIds,
            x: Math.round(ix + lp.lx),
            y: Math.round(iy + lp.ly),
            isOpen: String(lp.pr.state || '').toUpperCase() === 'OPEN',
            isMine: matchPerson(lp.pr.author, currentUserName),
            evalRun: evalByPr[lp.pr.id],
          });
        }

        curY += raw.h + ISLAND_GAP_Y;
      }

      curColX += colW + COL_GAP;
    });

    const totalW = Math.max(curColX - COL_GAP, 520);

    // 4. Clean Task → Task Dependency Arrows, Task → PR Delivery Beams & Conflict Sparks
    const depEdges: Array<{ id: string; from: string; to: string; touchesMine: boolean; touchesActive: boolean }> = [];
    for (const pt of positionedTasks) {
      for (const depId of pt.task.depends_on || []) {
        const src = taskPosMap.get(depId);
        if (!src) continue;
        depEdges.push({
          id: `dep:${depId}->${pt.id}`,
          from: depId,
          to: pt.id,
          touchesMine: src.isMine || pt.isMine,
          touchesActive: src.isActive || pt.isActive,
        });
      }
    }

    const prEdges: Array<{ id: string; from: string; to: string; isOpen: boolean; isPrimary: boolean }> = [];
    for (const pp of positionedPrs) {
      for (const tid of pp.linkedTaskIds) {
        if (!taskPosMap.has(tid)) continue;
        prEdges.push({
          id: `pr:${tid}->${pp.id}`,
          from: tid,
          to: pp.id,
          isOpen: pp.isOpen,
          isPrimary: tid === pp.primaryTaskId,
        });
      }
    }

    const conflictEdges = conflicts
      .filter((c) => taskPosMap.has(c.taskA) && taskPosMap.has(c.taskB))
      .map((c) => ({
        id: c.id,
        from: c.taskA,
        to: c.taskB,
        reason: c.reason,
      }));

    return {
      islands,
      positionedTasks,
      positionedPrs,
      taskPosMap,
      depEdges,
      prEdges,
      conflictEdges,
      liveCount: liveTasks.length,
      allCount: allTasks.length,
      doneCount,
      width: totalW,
      height: totalH,
    };
  }, [snapshot, bbSync, evalByPr, currentUserName, scopeFilter]);

  const {
    zoom,
    pan,
    dragging,
    fitToOptimal,
    zoomTo,
    handleStageMouseDown,
    handleStageMouseMove,
    handleStageMouseUp,
  } = useStageViewport(
    containerRef,
    () => ({
      minX: 0,
      minY: 0,
      contentW: layout.width,
      contentH: layout.height,
      padX: 110,
      padTop: 94,
      padBottom: 124,
      minScale: 0.44,
      maxScale: 0.92, // Lands cleanly in crisp Macro Constellation (~85-92%)!
    }),
    [layout.width, layout.height, scopeFilter],
    fitSignal,
    onViewportModifiedChange
  );

  // Smooth 3-tier Semantic Zoom LOD:
  // - Default initial fit (~0.85-0.92) = Macro (sculptural glowing orbs + diamond PRs)
  // - Zoom in (>= 0.98) = Meso (crisp floating Chinese summary cards)
  // - Zoom deeper (>= 1.24) = Micro (code paths, conflict tags, 1-click actions)
  const lod: LodLevel = zoom < 0.98 ? 'macro' : zoom < 1.24 ? 'meso' : 'micro';

  const prPosMap = useMemo(
    () => new Map(layout.positionedPrs.map((p) => [p.id, p])),
    [layout.positionedPrs]
  );

  // Focus lineage highlight on hover, click, or person filter
  const focusSet = useMemo(() => {
    const anchor = hoveredId || selectedId;
    if (anchor) {
      const set = new Set<string>([anchor]);
      const q = [anchor];
      while (q.length) {
        const cur = q.shift()!;
        for (const e of layout.depEdges) {
          if (e.from === cur && !set.has(e.to)) {
            set.add(e.to);
            q.push(e.to);
          } else if (e.to === cur && !set.has(e.from)) {
            set.add(e.from);
            q.push(e.from);
          }
        }
        for (const pe of layout.prEdges) {
          if (pe.from === cur && !set.has(pe.to)) {
            set.add(pe.to);
            q.push(pe.to);
          } else if (pe.to === cur && !set.has(pe.from)) {
            set.add(pe.from);
            q.push(pe.from);
          }
        }
        for (const ce of layout.conflictEdges) {
          if (ce.from === cur && !set.has(ce.to)) set.add(ce.to);
          if (ce.to === cur && !set.has(ce.from)) set.add(ce.from);
        }
      }
      return set;
    }

    if (focusedPerson) {
      const set = new Set<string>();
      for (const pt of layout.positionedTasks) {
        if (shortName(pt.task.assignee) === focusedPerson) set.add(pt.id);
      }
      for (const pp of layout.positionedPrs) {
        if (matchPerson(pp.pr.author, focusedPerson) || pp.linkedTaskIds.some((id) => set.has(id))) {
          set.add(pp.id);
        }
      }
      return set;
    }

    return null;
  }, [hoveredId, selectedId, focusedPerson, layout]);

  const handleQuickAdvance = async (
    e: React.MouseEvent,
    task: TaskMemo,
    next: TaskStatus
  ) => {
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
    <div
      ref={containerRef}
      data-testid="today-panorama-stage"
      data-lod={lod}
      onMouseDown={(e) =>
        handleStageMouseDown(e, () => {
          setSelectedId(null);
          setFocusedPerson(null);
        })
      }
      onMouseMove={handleStageMouseMove}
      onMouseUp={handleStageMouseUp}
      onMouseLeave={handleStageMouseUp}
      className={`spatial-universe relative h-full w-full overflow-hidden select-none ${
        dragging ? 'cursor-grabbing' : 'cursor-grab'
      }`}
    >
      {/* Pure Open Visual Stage — ZERO Second Top Toolbar! */}
      <div
        style={{
          transform: `translate3d(${pan.x}px, ${pan.y}px, 0) scale(${zoom})`,
          transformOrigin: '0 0',
          width: layout.width,
          height: layout.height,
        }}
        className="relative will-change-transform"
      >
        {/* LAYER 1: Serene Pure-White Floating Architecture Domain Islands */}
        {layout.islands.map((island) => (
          <div
            key={island.domain.id}
            data-domain-band={island.domain.id}
            style={{
              left: island.x,
              top: island.y,
              width: island.w,
              height: island.h,
            }}
            className="absolute rounded-[26px] border border-[#e5eaf3]/90 bg-white/72 shadow-[0_12px_34px_-22px_rgba(15,23,42,0.12)] backdrop-blur-xs transition-colors"
          >
            {/* Clean Domain Header + Teammates Inside This Architecture Domain */}
            <div
              data-spatial-interactive="true"
              className="flex items-center justify-between gap-2 px-4 pt-3.5"
            >
              <button
                type="button"
                onClick={() => {
                  if (island.domain.id !== '__unassigned__') {
                    onEnterView({ kind: 'domain', domainId: island.domain.id });
                  }
                }}
                className="group flex min-w-0 items-center gap-2 text-left"
              >
                <span
                  className="h-2 w-2 shrink-0 rounded-full"
                  style={{ backgroundColor: island.dotColor }}
                />
                <span className="truncate text-[12.5px] font-semibold tracking-[-0.015em] text-[#0f172a] transition group-hover:text-[#2557d6]">
                  {island.domain.name}
                </span>
              </button>

              {/* Active Teammate Presence Avatars Right on the Domain */}
              <div className="flex shrink-0 items-center gap-1">
                {island.people.map((p) => (
                  <button
                    key={p.name}
                    type="button"
                    title={`聚焦 ${p.name} 的任务`}
                    onClick={(e) => {
                      e.stopPropagation();
                      setFocusedPerson((prev) => (prev === p.name ? null : p.name));
                    }}
                    className={`inline-flex items-center gap-1 rounded-full py-0.5 pl-0.5 pr-1.5 text-[10px] font-medium transition ${
                      focusedPerson === p.name
                        ? 'bg-[#0f172a] text-white'
                        : p.isMine
                        ? 'bg-[#eff4ff] text-[#2557d6]'
                        : 'bg-[#f8fafc] text-[#64748b] hover:bg-[#f1f5f9] hover:text-[#0f172a]'
                    }`}
                  >
                    <span
                      className={`flex h-4 w-4 items-center justify-center rounded-full text-[8.5px] font-bold text-white ${
                        p.isActive ? 'ring-1 ring-emerald-400 ring-offset-1' : ''
                      }`}
                      style={{ backgroundColor: p.color }}
                    >
                      {p.name.slice(0, 1).toUpperCase()}
                    </span>
                    <span>{p.name}</span>
                  </button>
                ))}
              </div>
            </div>
          </div>
        ))}

        {/* LAYER 2: Crisp, Quiet SVG Dependency Arrows, PR Delivery Beams & Conflict Sparks */}
        <svg
          width={layout.width}
          height={layout.height}
          className="pointer-events-none absolute inset-0 overflow-visible"
        >
          <defs>
            <marker
              id="pano-arr-soft"
              viewBox="0 0 10 10"
              refX="8.5"
              refY="5"
              markerWidth="5.5"
              markerHeight="5.5"
              orient="auto"
            >
              <path d="M 0 1.4 L 8.5 5 L 0 8.6 z" fill="#94a3b8" />
            </marker>
            <marker
              id="pano-arr-vivid"
              viewBox="0 0 10 10"
              refX="8.5"
              refY="5"
              markerWidth="6"
              markerHeight="6"
              orient="auto"
            >
              <path d="M 0 1.2 L 8.5 5 L 0 8.8 z" fill="#3f76ff" />
            </marker>
            <marker
              id="pano-arr-pr-open"
              viewBox="0 0 10 10"
              refX="8.5"
              refY="5"
              markerWidth="5.5"
              markerHeight="5.5"
              orient="auto"
            >
              <path d="M 0 1.4 L 8.5 5 L 0 8.6 z" fill="#10b981" />
            </marker>
            <marker
              id="pano-arr-pr-merged"
              viewBox="0 0 10 10"
              refX="8.5"
              refY="5"
              markerWidth="5.5"
              markerHeight="5.5"
              orient="auto"
            >
              <path d="M 0 1.4 L 8.5 5 L 0 8.6 z" fill="#8b5cf6" />
            </marker>
          </defs>

          {/* Task -> Task Dependency Arrows */}
          {layout.depEdges.map((edge) => {
            const src = layout.taskPosMap.get(edge.from);
            const dst = layout.taskPosMap.get(edge.to);
            if (!src || !dst) return null;

            const isFocused = focusSet
              ? focusSet.has(edge.from) && focusSet.has(edge.to)
              : false;
            const isDimmed = Boolean(focusSet && !isFocused);

            const forward = dst.x >= src.x - 16;
            const halfSrc = lod === 'macro' ? (src.isMine || src.isActive ? 34 : 26) : 90;
            const halfDst = lod === 'macro' ? (dst.isMine || dst.isActive ? 36 : 28) : 92;

            const x1 = forward ? src.x + halfSrc : src.x - halfSrc;
            const y1 = src.y;
            const x2 = forward ? dst.x - halfDst : dst.x + halfDst;
            const y2 = dst.y;
            const bend = Math.max(44, Math.abs(x2 - x1) * 0.44);
            const d = forward
              ? `M ${x1} ${y1} C ${x1 + bend} ${y1}, ${x2 - bend} ${y2}, ${x2} ${y2}`
              : `M ${x1} ${y1} C ${x1 - bend} ${y1}, ${x2 + bend} ${y2}, ${x2} ${y2}`;

            const highlight = isFocused || (!focusSet && edge.touchesMine && edge.touchesActive);
            const stroke = highlight ? '#3f76ff' : '#cbd5e1';
            const opacity = isDimmed ? 0.08 : highlight ? 0.88 : 0.58;

            return (
              <g key={edge.id} style={{ opacity }} className="transition-opacity duration-200">
                <path
                  d={d}
                  fill="none"
                  stroke={stroke}
                  strokeWidth={highlight ? 2 : 1.35}
                  markerEnd={highlight ? 'url(#pano-arr-vivid)' : 'url(#pano-arr-soft)'}
                />
                {highlight && (
                  <circle r="2.8" fill="#3f76ff">
                    <animateMotion dur="2.2s" repeatCount="indefinite" path={d} />
                  </circle>
                )}
              </g>
            );
          })}

          {/* Task -> Special PR Node Delivery Beams */}
          {layout.prEdges.map((edge) => {
            const src = layout.taskPosMap.get(edge.from);
            const dst = prPosMap.get(edge.to);
            if (!src || !dst) return null;

            const isFocused = focusSet
              ? focusSet.has(edge.from) && focusSet.has(edge.to)
              : false;
            const isDimmed = Boolean(focusSet && !isFocused);
            if (!edge.isPrimary && !isFocused) return null;

            const halfSrc = lod === 'macro' ? (src.isMine || src.isActive ? 34 : 26) : 90;
            const halfDst = lod === 'macro' ? 28 : 66;
            const x1 = src.x + halfSrc;
            const y1 = src.y;
            const x2 = dst.x - halfDst;
            const y2 = dst.y;
            const mx = (x1 + x2) / 2;
            const d = `M ${x1} ${y1} C ${mx} ${y1}, ${mx} ${y2}, ${x2} ${y2}`;
            const stroke = edge.isOpen ? '#10b981' : '#8b5cf6';

            return (
              <g
                key={edge.id}
                style={{ opacity: isDimmed ? 0.1 : edge.isOpen || isFocused ? 0.92 : 0.65 }}
                className="transition-opacity duration-200"
              >
                <path
                  d={d}
                  fill="none"
                  stroke={stroke}
                  strokeWidth={edge.isOpen || isFocused ? 2 : 1.4}
                  strokeDasharray="5 4"
                  markerEnd={edge.isOpen ? 'url(#pano-arr-pr-open)' : 'url(#pano-arr-pr-merged)'}
                />
                {(edge.isOpen || isFocused) && (
                  <circle r="2.8" fill={stroke}>
                    <animateMotion dur="1.7s" repeatCount="indefinite" path={d} />
                  </circle>
                )}
              </g>
            );
          })}

          {/* Path Conflict Spark Arcs */}
          {layout.conflictEdges.map((ce) => {
            const a = layout.taskPosMap.get(ce.from);
            const b = layout.taskPosMap.get(ce.to);
            if (!a || !b) return null;
            const isDimmed = Boolean(
              focusSet && !(focusSet.has(ce.from) || focusSet.has(ce.to))
            );
            const mx = (a.x + b.x) / 2 - 36;
            const my = (a.y + b.y) / 2;
            const d = `M ${a.x} ${a.y} Q ${mx} ${my} ${b.x} ${b.y}`;
            return (
              <g key={ce.id} style={{ opacity: isDimmed ? 0.12 : 0.9 }}>
                <path
                  d={d}
                  fill="none"
                  stroke="#f59e0b"
                  strokeWidth={2}
                  strokeDasharray="5 4"
                />
              </g>
            );
          })}
        </svg>

        {/* LAYER 3: Task Nodes — Macro Glowing Orbs -> Meso Cards -> Micro Engineering Cards */}
        {layout.positionedTasks.map((pt) => {
          const isHighlighted = !focusSet || focusSet.has(pt.id);
          const isSelected = selectedId === pt.id;
          const isWorking = workingEntityIds.has(pt.id);
          const isUpdated = updatedEntityIds.has(pt.id);
          const isDone = pt.task.status === 'done';
          const isMineActive = pt.isMine && pt.isActive;

          const haloClass = isWorking
            ? 'spatial-node-working'
            : isUpdated
            ? 'spatial-node-updated'
            : isMineActive
            ? 'panorama-halo-mine-active'
            : pt.isMine
            ? 'panorama-halo-mine'
            : pt.isActive
            ? 'panorama-halo-active'
            : '';

          const restingOpacity = !isHighlighted ? 0.2 : isDone && !pt.isMine && !focusSet ? 0.62 : 1;

          // --- MACRO LOD (Default): Sculptural Glowing Orbs / Constellation Points ---
          if (lod === 'macro') {
            const orbSize = isMineActive ? 56 : pt.isMine || pt.isActive ? 48 : 40;
            return (
              <div
                key={pt.id}
                role="button"
                tabIndex={0}
                data-spatial-interactive="true"
                data-panorama-task={pt.id}
                data-mine={pt.isMine ? 'true' : 'false'}
                data-active={pt.isActive ? 'true' : 'false'}
                onMouseEnter={() => setHoveredId(pt.id)}
                onMouseLeave={() => setHoveredId(null)}
                onClick={(e) => {
                  e.stopPropagation();
                  setSelectedId((prev) => (prev === pt.id ? null : pt.id));
                }}
                onDoubleClick={(e) => {
                  e.stopPropagation();
                  onEnterView({ kind: 'task', taskId: pt.id });
                }}
                style={{ left: pt.x, top: pt.y, opacity: restingOpacity }}
                className="group absolute -translate-x-1/2 -translate-y-1/2 flex cursor-pointer flex-col items-center transition-all duration-200"
              >
                <div
                  style={{ width: orbSize, height: orbSize }}
                  className={`relative flex items-center justify-center rounded-full border transition-transform duration-200 group-hover:scale-108 ${haloClass} ${
                    isMineActive
                      ? 'border-[#3f76ff] bg-gradient-to-br from-[#3f76ff] to-[#2563eb] text-white'
                      : pt.isMine
                      ? 'border-[#3f76ff] bg-white text-[#2557d6]'
                      : pt.isActive
                      ? 'border-[#10b981] bg-white text-[#0f172a]'
                      : isDone
                      ? 'border-[#cbd5e1] bg-[#f8fafc] text-[#94a3b8]'
                      : 'border-[#d8e0ec] bg-white text-[#334155] shadow-xs'
                  } ${isSelected ? 'scale-110 ring-4 ring-[#3f76ff]/25' : ''}`}
                >
                  <span
                    className={`flex items-center justify-center rounded-full font-bold ${
                      isMineActive
                        ? 'h-8 w-8 bg-white/22 text-[14px] text-white'
                        : 'h-7 w-7 text-[12px] text-white'
                    }`}
                    style={isMineActive ? undefined : { backgroundColor: pt.avatarColor }}
                  >
                    {shortName(pt.task.assignee).slice(0, 1).toUpperCase()}
                  </span>

                  {pt.hasConflict && (
                    <span
                      title="存在代码路径重叠"
                      className="absolute -right-1 -top-1 flex h-4 w-4 items-center justify-center rounded-full bg-[#f59e0b] text-white shadow-xs"
                    >
                      <AlertTriangle className="h-2.5 w-2.5" />
                    </span>
                  )}
                  {pt.isMine && !pt.hasConflict && (
                    <span className="absolute -right-1.5 -top-1.5 rounded-full bg-[#0f172a] px-1.5 py-0.5 text-[9px] font-bold leading-none text-white shadow-xs">
                      我
                    </span>
                  )}
                </div>

                {/* Crisp Readable Label */}
                <div className="mt-2 flex items-center gap-1 rounded-full bg-white/90 px-2 py-0.5 shadow-2xs ring-1 ring-[#eef2f6]">
                  <span
                    className={`font-studio-mono text-[11.5px] font-semibold leading-none ${
                      pt.isMine ? 'text-[#2557d6]' : isDone ? 'text-[#94a3b8]' : 'text-[#0f172a]'
                    }`}
                  >
                    {pt.id}
                  </span>
                  <span className="text-[10.5px] leading-none text-[#64748b]">
                    {shortName(pt.task.assignee)}
                  </span>
                </div>
              </div>
            );
          }

          // --- MESO & MICRO LOD: Floating Paper Cards with Progressive Detail ---
          const action = currentUserName ? nextQuickStatus(pt.task.status) : null;
          const cardW = lod === 'micro' ? 184 : 172;

          return (
            <div
              key={pt.id}
              role="button"
              tabIndex={0}
              data-spatial-interactive="true"
              data-panorama-task={pt.id}
              data-mine={pt.isMine ? 'true' : 'false'}
              data-active={pt.isActive ? 'true' : 'false'}
              onMouseEnter={() => setHoveredId(pt.id)}
              onMouseLeave={() => setHoveredId(null)}
              onClick={(e) => {
                e.stopPropagation();
                setSelectedId((prev) => (prev === pt.id ? null : pt.id));
              }}
              onDoubleClick={(e) => {
                e.stopPropagation();
                onEnterView({ kind: 'task', taskId: pt.id });
              }}
              style={{ left: pt.x, top: pt.y, width: cardW, opacity: restingOpacity }}
              className={`spatial-card-swan absolute -translate-x-1/2 -translate-y-1/2 cursor-pointer rounded-2xl px-3 py-2 text-left transition-all duration-200 ${haloClass} ${
                pt.isMine
                  ? 'border-[#3f76ff] bg-white'
                  : pt.isActive
                  ? 'border-[#6ee7b7] bg-white'
                  : 'border-[#e2e8f0] bg-white'
              } ${isSelected ? 'ring-2 ring-[#3f76ff]/30' : ''}`}
            >
              <div className="flex items-center justify-between gap-1">
                <span className="inline-flex items-center gap-1">
                  <PlaneStatusIcon status={pt.task.status} className="h-3 w-3 shrink-0" />
                  <span
                    className={`font-studio-mono text-[10.5px] font-semibold ${
                      pt.isMine ? 'text-[#2557d6]' : 'text-[#475569]'
                    }`}
                  >
                    {pt.id}
                  </span>
                  {pt.isMine && (
                    <span className="rounded-full bg-[#eff4ff] px-1.5 text-[8.5px] font-semibold text-[#2557d6]">
                      我
                    </span>
                  )}
                </span>
                <span className="text-[9.5px] text-[#64748b]">{shortName(pt.task.assignee)}</span>
              </div>

              <div className="mt-1 line-clamp-2 text-[11px] font-medium leading-snug text-[#0f172a]">
                {pt.task.handwritten_summary}
              </div>

              {lod === 'micro' && (
                <div className="mt-1.5 space-y-1 border-t border-[#f1f5f9] pt-1.5">
                  {pt.task.owned_paths?.[0] && (
                    <div className="font-studio-mono truncate rounded bg-[#f8fafc] px-1.5 py-0.5 text-[9px] text-[#475569]">
                      {pt.task.owned_paths[0]}
                    </div>
                  )}
                  <div className="flex items-center justify-between gap-1">
                    {pt.hasConflict ? (
                      <span className="inline-flex items-center gap-0.5 text-[9px] font-medium text-[#d97706]">
                        <AlertTriangle className="h-2.5 w-2.5" />
                        路径重叠
                      </span>
                    ) : (
                      <span className="text-[9px] text-[#94a3b8]">
                        {pt.task.depends_on.length > 0 ? `前置 ${pt.task.depends_on.length}` : '起点'}
                      </span>
                    )}
                    <div className="flex items-center gap-1">
                      {action && onQuickUpdateTaskStatus && (
                        <button
                          type="button"
                          disabled={updatingTaskId === pt.id}
                          onClick={(e) => void handleQuickAdvance(e, pt.task, action.next)}
                          className="rounded-full border border-[#e2e8f0] bg-white px-2 py-0.5 text-[9px] font-medium text-[#0f172a] hover:bg-[#0f172a] hover:text-white"
                        >
                          {updatingTaskId === pt.id ? '…' : action.label}
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          onEnterView({ kind: 'task', taskId: pt.id });
                        }}
                        className="inline-flex items-center text-[9px] font-medium text-[#3f76ff] hover:underline"
                      >
                        详情
                        <ArrowUpRight className="h-2.5 w-2.5" />
                      </button>
                    </div>
                  </div>
                </div>
              )}
            </div>
          );
        })}

        {/* LAYER 4: Special PR Delivery Nodes (Distinct Rotated-Diamond / Dark-Glass Silhouette) */}
        {layout.positionedPrs.map((pp) => {
          const isHighlighted = !focusSet || focusSet.has(pp.id);
          const evalStatus = pp.evalRun?.status;
          const evalPassed = evalStatus === 'passed';
          const evalFailed = evalStatus === 'failed' || evalStatus === 'error';
          const evalRunning = evalStatus === 'running' || evalStatus === 'queued';

          const openTarget = () => {
            if (bbNode?.id) {
              onEnterView({
                kind: 'bitbucket_eval',
                nodeId: bbNode.id,
                prId: pp.pr.id,
                runId: pp.evalRun?.id,
              });
            }
          };

          if (lod === 'macro') {
            return (
              <div
                key={pp.id}
                role="button"
                tabIndex={0}
                data-spatial-interactive="true"
                data-panorama-pr={pp.pr.id}
                onMouseEnter={() => setHoveredId(pp.id)}
                onMouseLeave={() => setHoveredId(null)}
                onClick={(e) => {
                  e.stopPropagation();
                  openTarget();
                }}
                style={{
                  left: pp.x,
                  top: pp.y,
                  opacity: isHighlighted ? (pp.isOpen ? 1 : 0.82) : 0.16,
                }}
                className="group absolute -translate-x-1/2 -translate-y-1/2 flex cursor-pointer flex-col items-center transition-all duration-200"
              >
                <div
                  className={`flex h-10 w-10 rotate-45 items-center justify-center rounded-xl border transition-transform duration-200 group-hover:scale-110 ${
                    pp.isOpen
                      ? 'panorama-halo-pr-open border-[#10b981] bg-[#0f172a] text-[#34d399]'
                      : 'border-[#8b5cf6]/65 bg-[#1e1b4b] text-[#c4b5fd]'
                  }`}
                >
                  <GitPullRequest className="-rotate-45 h-4 w-4" strokeWidth={2} />
                </div>

                <div className="mt-2 inline-flex items-center gap-1 rounded-full bg-[#0f172a]/92 px-2 py-0.5 text-[10.5px] font-semibold text-white shadow-xs">
                  <span className="font-studio-mono">PR #{pp.pr.id}</span>
                  {evalPassed && <CheckCircle2 className="h-3 w-3 text-[#34d399]" />}
                  {evalFailed && <XCircle className="h-3 w-3 text-[#fb7185]" />}
                  {evalRunning && <Loader2 className="h-3 w-3 animate-spin text-[#60a5fa]" />}
                </div>
              </div>
            );
          }

          const cardW = lod === 'micro' ? 136 : 122;
          return (
            <button
              key={pp.id}
              type="button"
              data-spatial-interactive="true"
              data-panorama-pr={pp.pr.id}
              onMouseEnter={() => setHoveredId(pp.id)}
              onMouseLeave={() => setHoveredId(null)}
              onClick={(e) => {
                e.stopPropagation();
                openTarget();
              }}
              style={{
                left: pp.x,
                top: pp.y,
                width: cardW,
                opacity: isHighlighted ? 1 : 0.18,
              }}
              className={`absolute -translate-x-1/2 -translate-y-1/2 cursor-pointer rounded-xl border px-2.5 py-2 text-left text-white transition-all duration-200 hover:-translate-y-[54%] ${
                pp.isOpen
                  ? 'panorama-halo-pr-open border-[#10b981]/80 bg-[#0f172a]/95'
                  : 'border-[#8b5cf6]/55 bg-[#1e1b4b]/92 shadow-md'
              }`}
            >
              <div className="flex items-center justify-between gap-1">
                <span className="inline-flex items-center gap-1 font-studio-mono text-[10px] font-semibold">
                  <GitPullRequest
                    className={`h-3 w-3 ${pp.isOpen ? 'text-[#34d399]' : 'text-[#c4b5fd]'}`}
                  />
                  PR #{pp.pr.id}
                </span>
                <span
                  className={`rounded-full px-1.5 py-0.5 text-[8px] font-semibold ${
                    pp.isOpen
                      ? 'bg-[#10b981]/20 text-[#34d399]'
                      : 'bg-[#8b5cf6]/25 text-[#ddd6fe]'
                  }`}
                >
                  {pp.isOpen ? 'OPEN' : 'MERGED'}
                </span>
              </div>

              <div className="mt-1 line-clamp-2 text-[10px] leading-snug text-white/85">
                {pp.pr.title}
              </div>

              {lod === 'micro' && (
                <div className="mt-1.5 flex items-center justify-between border-t border-white/10 pt-1 text-[9px]">
                  <span className="inline-flex items-center gap-1">
                    {evalPassed ? (
                      <>
                        <CheckCircle2 className="h-2.5 w-2.5 text-[#34d399]" />
                        <span className="text-[#34d399]">
                          E2E {pp.evalRun?.summary?.passed}/{pp.evalRun?.summary?.total}
                        </span>
                      </>
                    ) : evalFailed ? (
                      <>
                        <XCircle className="h-2.5 w-2.5 text-[#fb7185]" />
                        <span className="text-[#fb7185]">失败</span>
                      </>
                    ) : evalRunning ? (
                      <>
                        <Loader2 className="h-2.5 w-2.5 animate-spin text-[#60a5fa]" />
                        <span className="text-[#93c5fd]">运行中</span>
                      </>
                    ) : (
                      <span className="text-white/55">{shortName(pp.pr.author)}</span>
                    )}
                  </span>
                  <span className="inline-flex items-center text-white/75">
                    DAG
                    <ArrowUpRight className="h-2.5 w-2.5" />
                  </span>
                </div>
              )}
            </button>
          );
        })}
      </div>

      {/* Bottom-Left Whisper Scope Capsule (Single-Line, Never Wraps, Zero Top Clutter!) */}
      <div
        data-spatial-interactive="true"
        data-testid="panorama-scope-capsule"
        className="fixed bottom-6 left-5 z-30 flex items-center gap-1 rounded-full border border-[#e2e8f0]/90 bg-white/90 p-1 text-[11px] shadow-sm backdrop-blur-xl"
      >
        {(
          [
            { k: 'live', label: `当前 ${layout.liveCount}` },
            { k: 'mine', label: '我的' },
            { k: 'all', label: `全部 ${layout.allCount}` },
          ] as const
        ).map((tab) => (
          <button
            key={tab.k}
            type="button"
            data-testid={`panorama-filter-${tab.k}`}
            onClick={() => {
              setScopeFilter(tab.k);
              setFocusedPerson(null);
            }}
            className={`whitespace-nowrap rounded-full px-2.5 py-1 font-medium transition ${
              scopeFilter === tab.k
                ? 'bg-[#0f172a] text-white'
                : 'text-[#64748b] hover:bg-[#f1f5f9] hover:text-[#0f172a]'
            }`}
          >
            {tab.label}
          </button>
        ))}

        {focusedPerson && (
          <button
            type="button"
            onClick={() => setFocusedPerson(null)}
            className="ml-0.5 whitespace-nowrap rounded-full bg-[#eff4ff] px-2.5 py-1 text-[10.5px] font-medium text-[#2557d6] hover:bg-[#dbe7ff]"
          >
            {focusedPerson} ×
          </button>
        )}
      </div>

      {/* Bottom-Right Whisper Semantic Zoom LOD Controller */}
      <div
        data-spatial-interactive="true"
        data-testid="panorama-zoom-controls"
        className="fixed bottom-6 right-5 z-30 flex items-center gap-1 rounded-full border border-[#e2e8f0]/90 bg-white/90 p-1 text-[11px] shadow-sm backdrop-blur-xl"
      >
        <button
          type="button"
          aria-label="缩小"
          onClick={() => zoomTo(zoom * 0.82)}
          className="flex h-6 w-6 items-center justify-center rounded-full text-[#475569] transition hover:bg-[#f1f5f9] hover:text-[#0f172a]"
        >
          <Minus className="h-3 w-3" />
        </button>

        {(
          [
            { k: 'macro', label: '宏观', z: null },
            { k: 'meso', label: '中景', z: 1.06 },
            { k: 'micro', label: '细节', z: 1.34 },
          ] as const
        ).map((step) => (
          <button
            key={step.k}
            type="button"
            data-testid={`panorama-lod-${step.k}`}
            onClick={() => {
              if (step.z === null) fitToOptimal();
              else zoomTo(step.z);
            }}
            className={`whitespace-nowrap rounded-full px-2 py-0.5 font-medium transition ${
              lod === step.k
                ? 'bg-[#0f172a] text-white'
                : 'text-[#64748b] hover:bg-[#f1f5f9] hover:text-[#0f172a]'
            }`}
          >
            {step.label}
          </button>
        ))}

        <button
          type="button"
          aria-label="放大"
          onClick={() => zoomTo(zoom * 1.22)}
          className="flex h-6 w-6 items-center justify-center rounded-full text-[#475569] transition hover:bg-[#f1f5f9] hover:text-[#0f172a]"
        >
          <Plus className="h-3 w-3" />
        </button>

        <span className="font-studio-mono whitespace-nowrap px-1.5 text-[10px] text-[#94a3b8] tabular-nums">
          {Math.round(zoom * 100)}%
        </span>
      </div>
    </div>
  );
}
