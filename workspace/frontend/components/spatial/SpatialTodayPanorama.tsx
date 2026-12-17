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
type FilterMode = 'all' | 'active' | 'mine';

const DOMAIN_ACCENT: Record<DomainColorToken, { dot: string; tint: string; border: string }> = {
  amber: { dot: '#3f76ff', tint: 'rgba(239, 244, 255, 0.42)', border: 'rgba(199, 216, 255, 0.72)' },
  sage: { dot: '#10b981', tint: 'rgba(240, 253, 244, 0.42)', border: 'rgba(187, 247, 208, 0.72)' },
  terracotta: { dot: '#f59e0b', tint: 'rgba(255, 251, 235, 0.44)', border: 'rgba(253, 230, 138, 0.72)' },
  slate: { dot: '#6366f1', tint: 'rgba(238, 242, 255, 0.44)', border: 'rgba(199, 210, 254, 0.72)' },
  ochre: { dot: '#0891b2', tint: 'rgba(236, 254, 255, 0.44)', border: 'rgba(165, 243, 252, 0.72)' },
  linen: { dot: '#64748b', tint: 'rgba(248, 250, 252, 0.56)', border: 'rgba(226, 232, 240, 0.85)' },
};

const LAYER_ORDER: Record<string, number> = {
  experience: 0,
  orchestration: 1,
  domain: 2,
  foundation: 3,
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
  x: number; // center X
  y: number; // center Y
  wave: number;
  domainId: string;
  isMine: boolean;
  isActive: boolean;
  hasConflict: boolean;
  avatarColor: string;
}

interface PositionedPr {
  id: string; // `pr-${pr.id}`
  pr: BitbucketPullRequest;
  primaryTaskId: string;
  linkedTaskIds: string[];
  x: number; // center X
  y: number; // center Y
  isOpen: boolean;
  isMine: boolean;
  evalRun?: PrEvalRunSummary;
}

interface DomainBand {
  domain: ArchitectureDomain;
  y: number;
  h: number;
  accent: { dot: string; tint: string; border: string };
  people: Array<{ name: string; fullName: string; color: string; isActive: boolean; isMine: boolean }>;
  taskCount: number;
  activeCount: number;
}

const DOMAIN_HEADER_W = 240;
const COL_START_X = 324;
const BASE_WAVE_PITCH = 208;
const PR_WAVE_PITCH = 336;
const PR_OFFSET_X = 166;
const ROW_PITCH = 140;
const BAND_GAP = 18;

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
  const [filterMode, setFilterMode] = useState<FilterMode>('all');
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

  // Build deterministic Architecture-Band × Dependency-Wave Living Panorama
  const layout = useMemo(() => {
    const tasks = snapshot.tasks || [];
    const conflicts = snapshot.conflicts || [];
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

    // 1. Order architecture domains top-to-bottom by layer
    const orderedDomains: ArchitectureDomain[] = [...(snapshot.architecture.domains || [])].sort(
      (a, b) => (LAYER_ORDER[a.layer || ''] ?? 9) - (LAYER_ORDER[b.layer || ''] ?? 9)
    );
    const domainIds = new Set(orderedDomains.map((d) => d.id));
    const orphanTasks = tasks.filter((t) => !domainIds.has(t.domain_id));
    if (orphanTasks.length > 0) {
      orderedDomains.push({
        id: '__unassigned__',
        name: '全局协作任务',
        layer: 'foundation',
        owner: '团队',
        responsibility: '尚未归属到具体架构领域的协作任务',
        code_roots: [],
        prd_refs: [],
        position: { x: 0, y: 0 },
        color_token: 'linen',
        components: [],
        internal_edges: [],
      });
    }

    // 2. Compute longest-path dependency wave for every task (strictly left-to-right arrows!)
    const taskById = new Map(tasks.map((t) => [t.id, t]));
    const waveMemo = new Map<string, number>();
    const visiting = new Set<string>();
    const computeWave = (id: string): number => {
      if (waveMemo.has(id)) return waveMemo.get(id)!;
      if (visiting.has(id)) return 0;
      visiting.add(id);
      const t = taskById.get(id);
      let maxDep = -1;
      for (const depId of t?.depends_on || []) {
        if (taskById.has(depId)) {
          maxDep = Math.max(maxDep, computeWave(depId));
        }
      }
      visiting.delete(id);
      const w = maxDep + 1;
      waveMemo.set(id, w);
      return w;
    };
    for (const t of tasks) computeWave(t.id);

    // Dense wave compression
    const uniqueWaves = Array.from(new Set(waveMemo.values())).sort((a, b) => a - b);
    const waveToCol = new Map(uniqueWaves.map((w, idx) => [w, idx]));
    const maxCol = Math.max(uniqueWaves.length - 1, 0);

    // 3. Link PRs to tasks (real linkedTaskIds + regex + smart-link for active OPEN PRs)
    const rawPrs = (bbSync?.pullRequests || [])
      .filter((p) => String(p.state || '').toUpperCase() !== 'DECLINED')
      .sort((a, b) => {
        const ao = String(a.state).toUpperCase() === 'OPEN' ? 0 : 1;
        const bo = String(b.state).toUpperCase() === 'OPEN' ? 0 : 1;
        if (ao !== bo) return ao - bo;
        return Number(b.id) - Number(a.id);
      })
      .slice(0, 12);

    const prsByPrimaryTask = new Map<string, Array<{ pr: BitbucketPullRequest; linkedTaskIds: string[] }>>();
    for (const pr of rawPrs) {
      const explicitIds = new Set<string>();
      for (const tid of pr.linkedTaskIds || []) {
        if (taskById.has(tid)) explicitIds.add(tid);
      }
      const rxMatches = `${pr.title} ${pr.sourceBranch || ''}`.match(/\bT-\d+\b/gi) || [];
      for (const m of rxMatches) {
        const up = m.toUpperCase();
        if (taskById.has(up)) explicitIds.add(up);
      }

      const isOpen = String(pr.state || '').toUpperCase() === 'OPEN';
      // Smart-link OPEN PRs (e.g. spec/runtime PRs without T-xxx in title) to author's active task
      if (explicitIds.size === 0 && isOpen) {
        const authorTasks = tasks.filter((t) => matchPerson(t.assignee, pr.author));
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
          authorTasks[authorTasks.length - 1];
        if (best) explicitIds.add(best.id);
      }

      const linked = Array.from(explicitIds);
      if (linked.length === 0) continue;

      // Choose primary anchor task: prefer in_progress/review, then highest wave
      const primary = [...linked].sort((a, b) => {
        const ta = taskById.get(a)!;
        const tb = taskById.get(b)!;
        const score = (t: TaskMemo) =>
          t.status === 'in_progress' ? 0 : t.status === 'review_or_blocked' ? 1 : t.status === 'ready' ? 2 : 3;
        const ds = score(ta) - score(tb);
        if (ds !== 0) return ds;
        return (waveMemo.get(b) ?? 0) - (waveMemo.get(a) ?? 0);
      })[0];

      const list = prsByPrimaryTask.get(primary) || [];
      // Cap satellites per task to 2 (keep OPEN first) to preserve gallery serenity
      if (list.length < 2) {
        list.push({ pr, linkedTaskIds: linked });
        prsByPrimaryTask.set(primary, list);
      }
    }

    // 4. Compute adaptive X positions per wave column (compact when no PRs, spacious when PR satellites exist!)
    const colsWithPr = new Set<number>();
    for (const [taskId] of prsByPrimaryTask.entries()) {
      const w = waveMemo.get(taskId);
      if (w !== undefined) {
        const col = waveToCol.get(w);
        if (col !== undefined) colsWithPr.add(col);
      }
    }
    const colXPositions: number[] = [];
    let curX = COL_START_X;
    for (let c = 0; c <= maxCol; c++) {
      colXPositions.push(curX);
      curX += colsWithPr.has(c) ? PR_WAVE_PITCH : BASE_WAVE_PITCH;
    }

    // 5. Layout bands vertically & place tasks + PR satellites with ZERO overlap
    const bands: DomainBand[] = [];
    const positionedTasks: PositionedTask[] = [];
    const positionedPrs: PositionedPr[] = [];
    const taskPosMap = new Map<string, PositionedTask>();

    let cursorY = 0;
    let maxRightX = curX + 90;

    for (const domain of orderedDomains) {
      const domTasks = tasks.filter((t) =>
        domain.id === '__unassigned__' ? !domainIds.has(t.domain_id) : t.domain_id === domain.id
      );

      // Group tasks in this domain by wave column
      const colBuckets = new Map<number, TaskMemo[]>();
      for (const t of domTasks) {
        const col = waveToCol.get(waveMemo.get(t.id) ?? 0) ?? 0;
        const arr = colBuckets.get(col) || [];
        arr.push(t);
        colBuckets.set(col, arr);
      }

      const maxRows = Math.max(1, ...Array.from(colBuckets.values()).map((arr) => arr.length));
      const bandH = Math.max(146, maxRows * ROW_PITCH + 28);

      // Collect people working in this domain (active first!)
      const peopleMap = new Map<
        string,
        { name: string; fullName: string; color: string; isActive: boolean; isMine: boolean }
      >();
      const registerPerson = (fullName: string, isActive: boolean) => {
        const s = shortName(fullName);
        if (!s || s === '未分配') return;
        const prev = peopleMap.get(s);
        const isMine = matchPerson(fullName, currentUserName);
        if (prev) {
          prev.isActive = prev.isActive || isActive;
          prev.isMine = prev.isMine || isMine;
        } else {
          peopleMap.set(s, {
            name: s,
            fullName,
            color: colorOf(fullName),
            isActive,
            isMine,
          });
        }
      };
      for (const t of domTasks) {
        registerPerson(t.assignee, t.status === 'in_progress' || t.status === 'review_or_blocked');
      }
      if (peopleMap.size === 0 && domain.owner) {
        registerPerson(domain.owner, false);
      }
      const people = Array.from(peopleMap.values()).sort((a, b) => {
        if (a.isMine !== b.isMine) return a.isMine ? -1 : 1;
        if (a.isActive !== b.isActive) return a.isActive ? -1 : 1;
        return a.name.localeCompare(b.name);
      });

      const accent = (domain.color_token && DOMAIN_ACCENT[domain.color_token]) || DOMAIN_ACCENT.linen;
      bands.push({
        domain,
        y: cursorY,
        h: bandH,
        accent,
        people,
        taskCount: domTasks.length,
        activeCount: domTasks.filter(
          (t) => t.status === 'in_progress' || t.status === 'review_or_blocked'
        ).length,
      });

      // Position tasks inside band
      for (const [col, list] of colBuckets.entries()) {
        const totalStackH = (list.length - 1) * ROW_PITCH;
        const startY = cursorY + bandH / 2 - totalStackH / 2;
        list.forEach((t, rowIdx) => {
          const tx = colXPositions[col] ?? COL_START_X;
          const ty = Math.round(startY + rowIdx * ROW_PITCH);
          const pt: PositionedTask = {
            id: t.id,
            task: t,
            x: tx,
            y: ty,
            wave: col,
            domainId: domain.id,
            isMine: matchPerson(t.assignee, currentUserName),
            isActive: t.status === 'in_progress' || t.status === 'review_or_blocked',
            hasConflict: conflictTaskSet.has(t.id),
            avatarColor: colorOf(t.assignee),
          };
          positionedTasks.push(pt);
          taskPosMap.set(t.id, pt);

          // Attach linked PR special satellite nodes right beside this task
          const attachedPrs = prsByPrimaryTask.get(t.id) || [];
          attachedPrs.forEach((item, prIdx) => {
            const prYOffset =
              attachedPrs.length === 1 ? 0 : prIdx === 0 ? -34 : 34;
            const prX = tx + PR_OFFSET_X;
            const prY = ty + prYOffset;
            maxRightX = Math.max(maxRightX, prX + 150);
            positionedPrs.push({
              id: `pr-${item.pr.id}`,
              pr: item.pr,
              primaryTaskId: t.id,
              linkedTaskIds: item.linkedTaskIds,
              x: prX,
              y: prY,
              isOpen: String(item.pr.state || '').toUpperCase() === 'OPEN',
              isMine: matchPerson(item.pr.author, currentUserName),
              evalRun: evalByPr[item.pr.id],
            });
          });
        });
      }

      cursorY += bandH + BAND_GAP;
    }

    const totalW = Math.max(maxRightX, 1180);
    const totalH = Math.max(cursorY - BAND_GAP, 420);

    // 5. Build Task → Task dependency edges, Task → PR delivery beams, and Conflict arcs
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
        paths: c.overlappingPaths,
      }));

    // Collect global teammate roster for the quiet top filter pill
    const rosterMap = new Map<string, { name: string; color: string; activeCount: number; isMine: boolean }>();
    for (const pt of positionedTasks) {
      const s = shortName(pt.task.assignee);
      if (!s || s === '未分配') continue;
      const cur = rosterMap.get(s);
      if (cur) {
        if (pt.isActive) cur.activeCount += 1;
      } else {
        rosterMap.set(s, {
          name: s,
          color: pt.avatarColor,
          activeCount: pt.isActive ? 1 : 0,
          isMine: pt.isMine,
        });
      }
    }
    const roster = Array.from(rosterMap.values()).sort((a, b) => {
      if (a.isMine !== b.isMine) return a.isMine ? -1 : 1;
      if (b.activeCount !== a.activeCount) return b.activeCount - a.activeCount;
      return a.name.localeCompare(b.name);
    });

    return {
      bands,
      positionedTasks,
      positionedPrs,
      taskPosMap,
      depEdges,
      prEdges,
      conflictEdges,
      roster,
      width: totalW,
      height: totalH,
    };
  }, [snapshot, bbSync, evalByPr, currentUserName]);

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
      padX: 72,
      padTop: 118,
      padBottom: 118,
      minScale: 0.36,
      maxScale: 0.74, // Opens in crisp Macro Constellation mode by default!
    }),
    [layout.width, layout.height],
    fitSignal,
    onViewportModifiedChange
  );

  // Continuous 3-tier Semantic Zoom Level of Detail (LOD)
  const lod: LodLevel = zoom < 0.76 ? 'macro' : zoom < 1.12 ? 'meso' : 'micro';

  // Compute highlighted lineage set (when hovering/clicking a node, filtering by person, or filter mode)
  const focusSet = useMemo(() => {
    const activeAnchor = hoveredId || selectedId;
    if (activeAnchor) {
      const set = new Set<string>([activeAnchor]);
      // Traverse task dependencies both ways + attached PRs + conflicts
      const q = [activeAnchor];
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

    if (filterMode === 'mine') {
      const set = new Set<string>();
      for (const pt of layout.positionedTasks) {
        if (pt.isMine) set.add(pt.id);
      }
      for (const pp of layout.positionedPrs) {
        if (pp.isMine || pp.linkedTaskIds.some((id) => set.has(id))) set.add(pp.id);
      }
      return set;
    }

    if (filterMode === 'active') {
      const set = new Set<string>();
      for (const pt of layout.positionedTasks) {
        if (pt.isActive) set.add(pt.id);
      }
      for (const pp of layout.positionedPrs) {
        if (pp.isOpen || pp.linkedTaskIds.some((id) => set.has(id))) set.add(pp.id);
      }
      return set;
    }

    return null;
  }, [hoveredId, selectedId, focusedPerson, filterMode, layout]);

  const prPosMap = useMemo(
    () => new Map(layout.positionedPrs.map((p) => [p.id, p])),
    [layout.positionedPrs]
  );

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

  // Focus camera gently on my active tasks when user clicks "定位我的任务"
  const focusOnMyTasks = () => {
    const mine = layout.positionedTasks.filter((t) => t.isMine && t.isActive);
    const list = mine.length > 0 ? mine : layout.positionedTasks.filter((t) => t.isMine);
    if (list.length === 0) return;
    const avgX = list.reduce((acc, t) => acc + t.x, 0) / list.length;
    const avgY = list.reduce((acc, t) => acc + t.y, 0) / list.length;
    zoomTo(1.05, { x: avgX, y: avgY });
  };

  return (
    <div
      ref={containerRef}
      data-testid="today-panorama-stage"
      data-lod={lod}
      onMouseDown={(e) => handleStageMouseDown(e, () => setSelectedId(null))}
      onMouseMove={handleStageMouseMove}
      onMouseUp={handleStageMouseUp}
      onMouseLeave={handleStageMouseUp}
      className={`spatial-universe relative h-full w-full overflow-hidden select-none ${
        dragging ? 'cursor-grabbing' : 'cursor-grab'
      }`}
    >
      {/* Whisper-Minimal Floating Sub-Header: Filter + Teammate Presence + Visual Legend */}
      <div
        data-spatial-interactive="true"
        data-testid="panorama-control-bar"
        className="fixed left-1/2 top-[62px] z-20 flex max-w-[calc(100vw-32px)] -translate-x-1/2 items-center gap-2 rounded-full border border-[#e2e8f0]/90 bg-white/88 px-2.5 py-1 shadow-2xs backdrop-blur-xl"
      >
        <div className="flex items-center gap-0.5 rounded-full bg-[#f1f5f9] p-0.5 text-[10.5px]">
          {(
            [
              { k: 'all', label: '全景' },
              { k: 'active', label: '进行中' },
              { k: 'mine', label: '我的' },
            ] as const
          ).map((tab) => (
            <button
              key={tab.k}
              type="button"
              data-testid={`panorama-filter-${tab.k}`}
              onClick={() => {
                setFilterMode(tab.k);
                setFocusedPerson(null);
                if (tab.k === 'mine') focusOnMyTasks();
              }}
              className={`rounded-full px-2.5 py-0.5 font-medium transition ${
                filterMode === tab.k && !focusedPerson
                  ? 'bg-white text-[#0f172a] shadow-2xs'
                  : 'text-[#64748b] hover:text-[#0f172a]'
              }`}
            >
              {tab.label}
            </button>
          ))}
        </div>

        {layout.roster.length > 0 && (
          <>
            <span className="h-3.5 w-px bg-[#e2e8f0]" />
            <div className="flex items-center gap-1 overflow-x-auto">
              {layout.roster.map((person) => {
                const isFocused = focusedPerson === person.name;
                return (
                  <button
                    key={person.name}
                    type="button"
                    title={`${person.name}${person.activeCount > 0 ? ` · ${person.activeCount} 项进行中` : ''}`}
                    onClick={() =>
                      setFocusedPerson((prev) => (prev === person.name ? null : person.name))
                    }
                    className={`inline-flex items-center gap-1 rounded-full py-0.5 pl-0.5 pr-2 text-[10.5px] transition ${
                      isFocused
                        ? 'bg-[#0f172a] text-white'
                        : person.isMine
                        ? 'bg-[#eff4ff] text-[#2557d6] hover:bg-[#dbe7ff]'
                        : 'text-[#475569] hover:bg-[#f1f5f9]'
                    }`}
                  >
                    <span
                      className={`relative flex h-4 w-4 items-center justify-center rounded-full text-[9px] font-bold text-white ${
                        person.activeCount > 0 ? 'ring-1 ring-emerald-400 ring-offset-1' : ''
                      }`}
                      style={{ backgroundColor: person.color }}
                    >
                      {person.name.slice(0, 1).toUpperCase()}
                    </span>
                    <span className="hidden sm:inline">{person.name}</span>
                  </button>
                );
              })}
            </div>
          </>
        )}

        <span className="hidden h-3.5 w-px bg-[#e2e8f0] lg:inline-block" />
        <div className="hidden items-center gap-2.5 pr-1 text-[10px] text-[#64748b] lg:flex">
          <span className="inline-flex items-center gap-1">
            <span className="h-2 w-2 rounded-full bg-[#3f76ff] ring-2 ring-[#3f76ff]/25" />
            我的
          </span>
          <span className="inline-flex items-center gap-1">
            <span className="h-2 w-2 rounded-full bg-[#10b981] ring-2 ring-[#10b981]/25" />
            进行中
          </span>
          <span className="inline-flex items-center gap-1">
            <span className="inline-block h-2 w-2 rotate-45 rounded-[2px] bg-[#0f172a]" />
            PR
          </span>
        </div>
      </div>

      {/* Pure Visual Semantic-Zoom Constellation Stage */}
      <div
        style={{
          transform: `translate3d(${pan.x}px, ${pan.y}px, 0) scale(${zoom})`,
          transformOrigin: '0 0',
          width: layout.width,
          height: layout.height,
        }}
        className="relative will-change-transform"
      >
        {/* LAYER 1: Serene Architecture Domain Territory Bands + Teammates in Each Domain */}
        {layout.bands.map((band) => (
          <div
            key={band.domain.id}
            data-domain-band={band.domain.id}
            style={{
              left: 0,
              top: band.y,
              width: layout.width,
              height: band.h,
              backgroundColor: band.accent.tint,
              borderColor: band.accent.border,
            }}
            className="absolute rounded-[28px] border backdrop-blur-[2px] transition-colors"
          >
            {/* Left Architecture Domain Anchor + Teammate Presence */}
            <div
              data-spatial-interactive="true"
              style={{ width: DOMAIN_HEADER_W }}
              className="flex h-full flex-col justify-center px-5 py-3"
            >
              <button
                type="button"
                onClick={() => {
                  if (band.domain.id !== '__unassigned__') {
                    onEnterView({ kind: 'domain', domainId: band.domain.id });
                  }
                }}
                className="group flex items-center gap-2 text-left"
              >
                <span
                  className="h-2.5 w-2.5 shrink-0 rounded-full"
                  style={{ backgroundColor: band.accent.dot }}
                />
                <span className="truncate text-[14px] font-semibold tracking-[-0.015em] text-[#0f172a] transition group-hover:text-[#2557d6]">
                  {band.domain.name}
                </span>
              </button>

              {/* People currently stationed inside this Architecture Domain */}
              <div className="mt-2.5 flex flex-wrap items-center gap-1.5 pl-4">
                {band.people.map((p) => (
                  <button
                    key={p.name}
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      setFocusedPerson((prev) => (prev === p.name ? null : p.name));
                    }}
                    className={`inline-flex items-center gap-1 rounded-full border bg-white/90 py-0.5 pl-1 pr-2 text-[11px] font-medium transition ${
                      focusedPerson === p.name
                        ? 'border-[#0f172a] bg-[#0f172a] text-white'
                        : p.isMine
                        ? 'border-[#93b4ff] text-[#2557d6]'
                        : 'border-[#e2e8f0] text-[#475569] hover:border-[#94a3b8]'
                    }`}
                  >
                    <span
                      className={`flex h-4 w-4 items-center justify-center rounded-full text-[9px] font-bold text-white ${
                        p.isActive ? 'ring-2 ring-emerald-400/75' : ''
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

        {/* LAYER 2: Crisp SVG Relationship Arrows (Task → Task, Task → PR, Conflict Arcs) */}
        <svg
          width={layout.width}
          height={layout.height}
          className="pointer-events-none absolute inset-0 overflow-visible"
        >
          <defs>
            <marker
              id="pano-arr-muted"
              viewBox="0 0 10 10"
              refX="8.5"
              refY="5"
              markerWidth="6.5"
              markerHeight="6.5"
              orient="auto"
            >
              <path d="M 0 1.4 L 8.5 5 L 0 8.6 z" fill="#94a3b8" />
            </marker>
            <marker
              id="pano-arr-active"
              viewBox="0 0 10 10"
              refX="8.5"
              refY="5"
              markerWidth="7"
              markerHeight="7"
              orient="auto"
            >
              <path d="M 0 1.2 L 8.5 5 L 0 8.8 z" fill="#3f76ff" />
            </marker>
            <marker
              id="pano-arr-pr-open"
              viewBox="0 0 10 10"
              refX="8.5"
              refY="5"
              markerWidth="6.5"
              markerHeight="6.5"
              orient="auto"
            >
              <path d="M 0 1.4 L 8.5 5 L 0 8.6 z" fill="#10b981" />
            </marker>
            <marker
              id="pano-arr-pr-merged"
              viewBox="0 0 10 10"
              refX="8.5"
              refY="5"
              markerWidth="6.5"
              markerHeight="6.5"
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

            const halfSrc = lod === 'macro' ? (src.isMine || src.isActive ? 32 : 25) : 98;
            const halfDst = lod === 'macro' ? (dst.isMine || dst.isActive ? 34 : 27) : 100;
            const x1 = src.x + halfSrc;
            const y1 = src.y;
            const x2 = dst.x - halfDst;
            const y2 = dst.y;
            const dx = Math.max(48, Math.abs(x2 - x1) * 0.48);
            const d = `M ${x1} ${y1} C ${x1 + dx} ${y1}, ${x2 - dx} ${y2}, ${x2} ${y2}`;

            const vivid = isFocused || (!focusSet && edge.touchesMine && edge.touchesActive);
            const stroke = vivid
              ? '#3f76ff'
              : !focusSet && (edge.touchesMine || edge.touchesActive)
              ? '#60a5fa'
              : '#cbd5e1';
            const opacity = isDimmed ? 0.08 : vivid ? 0.92 : !focusSet && (edge.touchesMine || edge.touchesActive) ? 0.68 : 0.48;

            return (
              <g key={edge.id} style={{ opacity }} className="transition-opacity duration-200">
                <path
                  d={d}
                  fill="none"
                  stroke={stroke}
                  strokeWidth={vivid ? 2.4 : 1.5}
                  markerEnd={vivid ? 'url(#pano-arr-active)' : 'url(#pano-arr-muted)'}
                />
                {vivid && (
                  <circle r="3.2" fill="#3f76ff">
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

            // Only show secondary PR links on focus so resting map stays razor-clean
            if (!edge.isPrimary && !isFocused) return null;

            const halfSrc = lod === 'macro' ? (src.isMine || src.isActive ? 32 : 25) : 98;
            const halfDst = lod === 'macro' ? 30 : 72;
            const x1 = src.x + halfSrc;
            const y1 = src.y;
            const x2 = dst.x - halfDst;
            const y2 = dst.y;
            const mx = (x1 + x2) / 2;
            const d = `M ${x1} ${y1} C ${mx} ${y1}, ${mx} ${y2}, ${x2} ${y2}`;

            const stroke = edge.isOpen ? '#10b981' : '#8b5cf6';
            const opacity = isDimmed ? 0.08 : edge.isOpen || isFocused ? 0.9 : 0.56;

            return (
              <g key={edge.id} style={{ opacity }} className="transition-opacity duration-200">
                <path
                  d={d}
                  fill="none"
                  stroke={stroke}
                  strokeWidth={edge.isOpen || isFocused ? 2.2 : 1.5}
                  strokeDasharray="6 4"
                  markerEnd={edge.isOpen ? 'url(#pano-arr-pr-open)' : 'url(#pano-arr-pr-merged)'}
                />
                {(edge.isOpen || isFocused) && (
                  <circle r="3" fill={stroke}>
                    <animateMotion dur="1.8s" repeatCount="indefinite" path={d} />
                  </circle>
                )}
              </g>
            );
          })}

          {/* Path Conflict Warning Arcs */}
          {layout.conflictEdges.map((ce) => {
            const a = layout.taskPosMap.get(ce.from);
            const b = layout.taskPosMap.get(ce.to);
            if (!a || !b) return null;
            const isDimmed = Boolean(
              focusSet && !(focusSet.has(ce.from) || focusSet.has(ce.to))
            );
            const mx = (a.x + b.x) / 2 - 48;
            const my = (a.y + b.y) / 2;
            const d = `M ${a.x} ${a.y} Q ${mx} ${my} ${b.x} ${b.y}`;
            return (
              <g
                key={ce.id}
                style={{ opacity: isDimmed ? 0.12 : 0.88 }}
                className="transition-opacity duration-200"
              >
                <path
                  d={d}
                  fill="none"
                  stroke="#f59e0b"
                  strokeWidth={2.2}
                  strokeDasharray="6 5"
                />
              </g>
            );
          })}
        </svg>

        {/* LAYER 3: Task Nodes — Morph Smoothly from Macro Glowing Orbs -> Meso Cards -> Micro Engineering Cards */}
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

          const restingOpacity = !isHighlighted ? 0.2 : isDone && !pt.isMine && !focusSet ? 0.68 : 1;

          // --- MACRO LOD: Pure Glowing Constellation Orbs / Dots ---
          if (lod === 'macro') {
            const orbSize = isMineActive ? 58 : pt.isMine || pt.isActive ? 50 : 40;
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
                style={{
                  left: pt.x,
                  top: pt.y,
                  opacity: restingOpacity,
                }}
                className="group absolute -translate-x-1/2 -translate-y-1/2 flex cursor-pointer flex-col items-center transition-all duration-200"
              >
                {/* Luminous Orb */}
                <div
                  style={{ width: orbSize, height: orbSize }}
                  className={`relative flex items-center justify-center rounded-full border transition-transform duration-200 group-hover:scale-110 ${haloClass} ${
                    isMineActive
                      ? 'border-[#3f76ff] bg-gradient-to-br from-[#3f76ff] to-[#2563eb] text-white'
                      : pt.isMine
                      ? 'border-[#3f76ff] bg-white text-[#2557d6]'
                      : pt.isActive
                      ? 'border-[#10b981] bg-white text-[#0f172a]'
                      : isDone
                      ? 'border-[#cbd5e1] bg-[#f8fafc] text-[#94a3b8]'
                      : 'border-[#cbd5e1] bg-white text-[#334155]'
                  } ${isSelected ? 'scale-110 ring-4 ring-[#3f76ff]/25' : ''}`}
                >
                  {/* Assignee Avatar Dot inside Orb */}
                  <span
                    className={`flex items-center justify-center rounded-full font-bold ${
                      isMineActive
                        ? 'h-8 w-8 bg-white/20 text-[15px] text-white'
                        : 'h-7 w-7 text-[13px] text-white'
                    }`}
                    style={isMineActive ? undefined : { backgroundColor: pt.avatarColor }}
                  >
                    {shortName(pt.task.assignee).slice(0, 1).toUpperCase()}
                  </span>

                  {/* Status / Conflict Corner Micro-Bead */}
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

                {/* Minimal Crisp Macro Label (Generously sized so 0.6x zoom stays razor-sharp!) */}
                <div className="mt-1.5 flex items-center gap-1 rounded-full bg-white/85 px-2 py-0.5 shadow-2xs backdrop-blur-xs">
                  <span
                    className={`font-studio-mono text-[13px] font-semibold leading-none ${
                      pt.isMine ? 'text-[#2557d6]' : isDone ? 'text-[#94a3b8]' : 'text-[#0f172a]'
                    }`}
                  >
                    {pt.id}
                  </span>
                  <span className="text-[11px] leading-none text-[#64748b]">
                    {shortName(pt.task.assignee)}
                  </span>
                </div>
              </div>
            );
          }

          // --- MESO & MICRO LOD: Floating Paper Cards with Progressive Engineering Detail ---
          const action = currentUserName ? nextQuickStatus(pt.task.status) : null;
          const cardW = lod === 'micro' ? 196 : 180;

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
              style={{
                left: pt.x,
                top: pt.y,
                width: cardW,
                opacity: restingOpacity,
              }}
              className={`spatial-card-swan absolute -translate-x-1/2 -translate-y-1/2 cursor-pointer rounded-2xl px-3 py-2.5 text-left transition-all duration-200 ${haloClass} ${
                pt.isMine
                  ? 'border-[#3f76ff] bg-white'
                  : pt.isActive
                  ? 'border-[#6ee7b7] bg-white'
                  : isDone
                  ? 'border-[#e2e8f0] bg-[#fcfcfd]'
                  : 'border-[#e2e8f0] bg-white'
              } ${isSelected ? 'ring-2 ring-[#3f76ff]/30' : ''}`}
            >
              <div className="flex items-center justify-between gap-1.5">
                <span className="inline-flex items-center gap-1">
                  <PlaneStatusIcon status={pt.task.status} className="h-3.5 w-3.5 shrink-0" />
                  <span
                    className={`font-studio-mono text-[11px] font-semibold ${
                      pt.isMine ? 'text-[#2557d6]' : 'text-[#475569]'
                    }`}
                  >
                    {pt.id}
                  </span>
                  {pt.isMine && (
                    <span className="rounded-full bg-[#eff4ff] px-1.5 py-0.2 text-[9px] font-semibold text-[#2557d6]">
                      我
                    </span>
                  )}
                </span>

                <span className="inline-flex items-center gap-1 text-[10px] text-[#64748b]">
                  <span
                    className="flex h-4 w-4 items-center justify-center rounded-full text-[8.5px] font-bold text-white"
                    style={{ backgroundColor: pt.avatarColor }}
                  >
                    {shortName(pt.task.assignee).slice(0, 1).toUpperCase()}
                  </span>
                  <span className="max-w-[56px] truncate">{shortName(pt.task.assignee)}</span>
                </span>
              </div>

              <div
                className={`mt-1.5 line-clamp-2 text-[11.5px] font-medium leading-snug ${
                  isDone ? 'text-[#64748b]' : 'text-[#0f172a]'
                }`}
              >
                {pt.task.handwritten_summary}
              </div>

              {/* MICRO LOD EXTRAS: Owned Paths, Conflict Pill & Direct Quick Actions */}
              {lod === 'micro' && (
                <div className="mt-2 space-y-1.5 border-t border-[#f1f5f9] pt-1.5">
                  {pt.task.owned_paths?.[0] && (
                    <div className="font-studio-mono truncate rounded bg-[#f8fafc] px-1.5 py-0.5 text-[9.5px] text-[#475569]">
                      {pt.task.owned_paths[0]}
                    </div>
                  )}
                  <div className="flex items-center justify-between gap-1">
                    {pt.hasConflict ? (
                      <span className="inline-flex items-center gap-0.5 text-[9.5px] font-medium text-[#d97706]">
                        <AlertTriangle className="h-2.5 w-2.5" />
                        路径重叠
                      </span>
                    ) : (
                      <span className="text-[9.5px] text-[#94a3b8]">
                        {pt.task.depends_on.length > 0
                          ? `依赖 ${pt.task.depends_on.length}`
                          : '根任务'}
                      </span>
                    )}

                    <div className="flex items-center gap-1">
                      {action && onQuickUpdateTaskStatus && (
                        <button
                          type="button"
                          disabled={updatingTaskId === pt.id}
                          onClick={(e) => void handleQuickAdvance(e, pt.task, action.next)}
                          className="rounded-full border border-[#e2e8f0] bg-white px-2 py-0.5 text-[9.5px] font-medium text-[#0f172a] hover:bg-[#0f172a] hover:text-white"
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
                        className="inline-flex items-center text-[9.5px] font-medium text-[#3f76ff] hover:underline"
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

        {/* LAYER 4: Special PR Delivery Nodes (Distinct Diamond/Obsidian-Emerald Silhouette!) */}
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

          // --- MACRO LOD: Special Rotated-Diamond Delivery Beacon ---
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
                  opacity: isHighlighted ? (pp.isOpen ? 1 : 0.78) : 0.16,
                }}
                className="group absolute -translate-x-1/2 -translate-y-1/2 flex cursor-pointer flex-col items-center transition-all duration-200"
              >
                {/* Distinct Rotated Diamond Crystal Node for PRs */}
                <div
                  className={`flex h-10 w-10 rotate-45 items-center justify-center rounded-xl border transition-transform duration-200 group-hover:scale-110 ${
                    pp.isOpen
                      ? 'panorama-halo-pr-open border-[#10b981] bg-[#0f172a] text-[#34d399]'
                      : 'border-[#8b5cf6]/65 bg-[#1e1b4b] text-[#c4b5fd]'
                  }`}
                >
                  <GitPullRequest className="-rotate-45 h-4 w-4" strokeWidth={2} />
                </div>

                <div className="mt-2 inline-flex items-center gap-1 rounded-full bg-[#0f172a]/90 px-2 py-0.5 text-[11px] font-semibold text-white shadow-xs">
                  <span className="font-studio-mono">PR #{pp.pr.id}</span>
                  {evalPassed && <CheckCircle2 className="h-3 w-3 text-[#34d399]" />}
                  {evalFailed && <XCircle className="h-3 w-3 text-[#fb7185]" />}
                  {evalRunning && <Loader2 className="h-3 w-3 animate-spin text-[#60a5fa]" />}
                </div>
              </div>
            );
          }

          // --- MESO & MICRO LOD: Sleek Dark-Glass Special PR Delivery Card ---
          const cardW = lod === 'micro' ? 148 : 128;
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
                <span className="inline-flex items-center gap-1 font-studio-mono text-[10.5px] font-semibold">
                  <GitPullRequest
                    className={`h-3 w-3 ${pp.isOpen ? 'text-[#34d399]' : 'text-[#c4b5fd]'}`}
                  />
                  PR #{pp.pr.id}
                </span>
                <span
                  className={`rounded-full px-1.5 py-0.5 text-[8.5px] font-semibold ${
                    pp.isOpen
                      ? 'bg-[#10b981]/20 text-[#34d399]'
                      : 'bg-[#8b5cf6]/25 text-[#ddd6fe]'
                  }`}
                >
                  {pp.isOpen ? 'OPEN' : 'MERGED'}
                </span>
              </div>

              <div className="mt-1 line-clamp-2 text-[10.5px] leading-snug text-white/85">
                {pp.pr.title}
              </div>

              {lod === 'micro' && (
                <div className="mt-1.5 flex items-center justify-between border-t border-white/10 pt-1 text-[9.5px]">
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
                        <span className="text-[#fb7185]">E2E 失败</span>
                      </>
                    ) : evalRunning ? (
                      <>
                        <Loader2 className="h-2.5 w-2.5 animate-spin text-[#60a5fa]" />
                        <span className="text-[#93c5fd]">E2E 运行中</span>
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

      {/* Bottom-Right Whisper-Minimal Semantic Zoom LOD Controller */}
      <div
        data-spatial-interactive="true"
        data-testid="panorama-zoom-controls"
        className="fixed bottom-6 right-5 z-30 flex items-center gap-1 rounded-full border border-[#e2e8f0]/90 bg-white/90 p-1 text-[10.5px] shadow-sm backdrop-blur-xl"
      >
        <button
          type="button"
          aria-label="缩小"
          onClick={() => zoomTo(zoom * 0.8)}
          className="flex h-6 w-6 items-center justify-center rounded-full text-[#475569] transition hover:bg-[#f1f5f9] hover:text-[#0f172a]"
        >
          <Minus className="h-3 w-3" />
        </button>

        {(
          [
            { k: 'macro', label: '宏观', z: null },
            { k: 'meso', label: '中景', z: 0.94 },
            { k: 'micro', label: '细节', z: 1.32 },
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
            className={`rounded-full px-2 py-0.5 font-medium transition ${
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
          onClick={() => zoomTo(zoom * 1.25)}
          className="flex h-6 w-6 items-center justify-center rounded-full text-[#475569] transition hover:bg-[#f1f5f9] hover:text-[#0f172a]"
        >
          <Plus className="h-3 w-3" />
        </button>

        <span className="font-studio-mono px-1.5 text-[10px] text-[#94a3b8] tabular-nums">
          {Math.round(zoom * 100)}%
        </span>
      </div>
    </div>
  );
}
