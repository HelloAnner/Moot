'use client';

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  GitMerge,
  Loader2,
  Play,
  RotateCcw,
  Sparkles,
  Square,
  Terminal,
  X,
  XCircle,
} from 'lucide-react';
import { toast } from 'sonner';
import type {
  BitbucketPullRequest,
  EvalRunnerStatus,
  PrEvalCaseSummary,
  PrEvalRunSummary,
  PrEvalStepRecord,
} from '@/lib/moot-studio-types';
import { getStoredAuthToken, studioApi } from '@/lib/moot-studio-api';
import { useStageViewport } from './useStageViewport';

interface SpatialEvalRunTheaterProps {
  slug: string;
  nodeId: string;
  prId: string;
  initialRunId?: string;
  prInfo?: BitbucketPullRequest | null;
  fitSignal?: number;
  onViewportModifiedChange?: (modified: boolean) => void;
  onTriggerMootPrompt?: (prompt: string) => void;
}

const NODE_W = 204;
const NODE_H = 62;
const COL_GAP = 104;
const ROW_GAP = 16;

function formatDuration(ms?: number | null): string {
  if (ms === null || ms === undefined || ms < 0) return '';
  if (ms < 1000) return `${Math.round(ms)}ms`;
  const sec = ms / 1000;
  return sec < 60 ? `${sec.toFixed(1)}s` : `${Math.floor(sec / 60)}m${Math.round(sec % 60)}s`;
}

function isRunActive(status?: string): boolean {
  return status === 'queued' || status === 'merging' || status === 'preparing' || status === 'running';
}

const STAGE_TITLES: Record<number, string> = {
  0: '01 · 合并准入',
  1: '02 · 底座契约',
  2: '03 · 引擎闭环',
  3: '04 · 场景特性',
};

export function SpatialEvalRunTheater({
  slug,
  nodeId,
  prId,
  initialRunId,
  prInfo,
  fitSignal = 0,
  onViewportModifiedChange,
  onTriggerMootPrompt,
}: SpatialEvalRunTheaterProps) {
  const containerRef = useRef<HTMLDivElement>(null);

  const [run, setRun] = useState<PrEvalRunSummary | null>(null);
  const [stepsByCase, setStepsByCase] = useState<Record<string, PrEvalStepRecord[]>>({});
  const [runnerStatus, setRunnerStatus] = useState<EvalRunnerStatus | null>(null);
  const [loading, setLoading] = useState(true);
  const [launching, setLaunching] = useState(false);
  const [canceling, setCanceling] = useState(false);

  // Floating glass inspector opens ONLY when user clicks a specific case node
  const [inspectedCaseId, setInspectedCaseId] = useState<string | null>(null);
  const [hoveredCaseId, setHoveredCaseId] = useState<string | null>(null);

  const loadRunById = useCallback(
    async (rid: string, silent = false) => {
      if (!silent) setLoading(true);
      try {
        const res = await studioApi.getEvalRunDetail(slug, rid);
        setRun(res.run);
        setStepsByCase(res.stepsByCase || {});
        setRunnerStatus(res.runnerStatus || null);
      } catch (err: any) {
        if (!silent) toast.error(err?.message || '读取评测图谱失败');
      } finally {
        if (!silent) setLoading(false);
      }
    },
    [slug]
  );

  useEffect(() => {
    let cancelled = false;
    const init = async () => {
      setLoading(true);
      setInspectedCaseId(null);
      try {
        if (initialRunId) {
          await loadRunById(initialRunId, true);
          if (!cancelled) setLoading(false);
          return;
        }
        const overview = await studioApi.listNodeEvalRuns(slug, nodeId);
        if (cancelled) return;
        setRunnerStatus(overview.runnerStatus);
        const latest =
          prId && prId !== 'latest'
            ? overview.latestByPr?.[prId]
            : overview.recentRuns?.[0] || Object.values(overview.latestByPr || {})[0];
        if (latest) {
          await loadRunById(latest.id, true);
        } else {
          setRun(null);
          setStepsByCase({});
        }
      } catch (err: any) {
        if (!cancelled) toast.error(err?.message || '初始化评测画布失败');
      } finally {
        if (!cancelled) setLoading(false);
      }
    };
    void init();
    return () => {
      cancelled = true;
    };
  }, [slug, nodeId, prId, initialRunId, loadRunById]);

  const effectivePrId = run?.prId || (prId && prId !== 'latest' ? prId : '');

  // Real-time SSE listener: updates DAG nodes, edges & steps frame by frame
  useEffect(() => {
    const token = getStoredAuthToken();
    const url = `/v1/events/stream?slug=${encodeURIComponent(slug)}${
      token ? `&token=${encodeURIComponent(token)}` : ''
    }`;
    const es = new EventSource(url, { withCredentials: true });

    es.addEventListener('eval_run_updated', (ev) => {
      try {
        const data = JSON.parse((ev as MessageEvent).data);
        if (data.slug !== slug || !data.run) return;
        if (effectivePrId && data.prId !== effectivePrId) return;
        const incoming: PrEvalRunSummary = data.run;
        setRun((prev) => {
          if (!prev || prev.id === incoming.id || incoming.status === 'queued') {
            return incoming;
          }
          return prev;
        });
      } catch {
        // ignore
      }
    });

    es.addEventListener('eval_case_updated', (ev) => {
      try {
        const data = JSON.parse((ev as MessageEvent).data);
        if (data.slug !== slug || !data.caseItem) return;
        if (effectivePrId && data.prId !== effectivePrId) return;
        const item: PrEvalCaseSummary = data.caseItem;
        setRun((prev) => {
          if (!prev || prev.id !== data.runId) return prev;
          const idx = prev.cases.findIndex((c) => c.caseId === item.caseId);
          const nextCases =
            idx >= 0
              ? prev.cases.map((c, i) => (i === idx ? item : c))
              : [...prev.cases, item].sort((a, b) => a.ord - b.ord);
          return { ...prev, cases: nextCases, summary: data.summary || prev.summary };
        });
      } catch {
        // ignore
      }
    });

    es.addEventListener('eval_step_appended', (ev) => {
      try {
        const data = JSON.parse((ev as MessageEvent).data);
        if (data.slug !== slug || !data.step) return;
        if (effectivePrId && data.prId !== effectivePrId) return;
        const step: PrEvalStepRecord = data.step;
        setStepsByCase((prev) => {
          const list = prev[step.caseId] || [];
          if (list.some((s) => s.id === step.id)) return prev;
          return { ...prev, [step.caseId]: [...list, step] };
        });
      } catch {
        // ignore
      }
    });

    return () => es.close();
  }, [slug, effectivePrId]);

  const handleLaunch = async () => {
    const targetPr = effectivePrId;
    if (!targetPr) {
      toast.error('请先选择一个 PR');
      return;
    }
    setLaunching(true);
    setInspectedCaseId(null);
    try {
      const res = await studioApi.triggerPrEvalRun(slug, nodeId, targetPr, { tierMode: 'diff' });
      setRun(res.run);
      setStepsByCase({});
      setRunnerStatus(res.runnerStatus);
      toast.success(`已启动 PR #${targetPr} 分阶段 DAG 自动化评测`);
    } catch (err: any) {
      toast.error(err?.message || '启动评测失败');
    } finally {
      setLaunching(false);
    }
  };

  const handleCancel = async () => {
    if (!run) return;
    setCanceling(true);
    try {
      const res = await studioApi.cancelEvalRun(slug, run.id);
      setRun(res.run);
    } catch (err: any) {
      toast.error(err?.message || '中止失败');
    } finally {
      setCanceling(false);
    }
  };

  // Compute deterministic multi-stage DAG layout
  const dagLayout = useMemo(() => {
    const cases = run?.cases || [];
    if (!cases.length) {
      return {
        columns: [] as Array<{ stage: number; label: string; x: number; nodes: PrEvalCaseSummary[] }>,
        posMap: new Map<string, { x: number; y: number; item: PrEvalCaseSummary }>(),
        edges: [] as Array<{ from: string; to: string }>,
        width: 800,
        height: 400,
      };
    }

    // Group by stage (backward-compatible with older flat runs where all stage=0)
    const stageBuckets = new Map<number, PrEvalCaseSummary[]>();
    const hasStages = cases.some((c) => (c.stage ?? 0) > 0 || (c.dependsOn?.length || 0) > 0);

    for (const c of cases) {
      const st = hasStages ? Number(c.stage ?? 0) : c.category === 'compile' ? 0 : c.category === 'governance' || c.category === 'contract' ? 1 : 2;
      if (!stageBuckets.has(st)) stageBuckets.set(st, []);
      stageBuckets.get(st)!.push(c);
    }

    const sortedStages = Array.from(stageBuckets.keys()).sort((a, b) => a - b);
    const maxCount = Math.max(...sortedStages.map((s) => stageBuckets.get(s)!.length), 1);
    const totalH = Math.max(NODE_H, maxCount * NODE_H + Math.max(0, maxCount - 1) * ROW_GAP);

    const columns: Array<{ stage: number; label: string; x: number; nodes: PrEvalCaseSummary[] }> = [];
    const posMap = new Map<string, { x: number; y: number; item: PrEvalCaseSummary }>();

    sortedStages.forEach((stageNum, colIdx) => {
      const list = stageBuckets.get(stageNum)!;
      const colX = colIdx * (NODE_W + COL_GAP);
      const colH = list.length * NODE_H + Math.max(0, list.length - 1) * ROW_GAP;
      const startY = Math.round((totalH - colH) / 2);

      list.forEach((item, rowIdx) => {
        posMap.set(item.caseId, {
          x: colX,
          y: startY + rowIdx * (NODE_H + ROW_GAP),
          item,
        });
      });

      const customLabel = list.find((c) => c.stageLabel)?.stageLabel;
      columns.push({
        stage: stageNum,
        label: customLabel
          ? `0${colIdx + 1} · ${customLabel}`
          : STAGE_TITLES[stageNum] || `0${colIdx + 1} · 阶段 ${stageNum + 1}`,
        x: colX,
        nodes: list,
      });
    });

    // Build directed dependency edges
    const edges: Array<{ from: string; to: string }> = [];
    const edgeSet = new Set<string>();
    for (const c of cases) {
      const deps =
        c.dependsOn && c.dependsOn.length > 0
          ? c.dependsOn
          : !hasStages && columns.length > 1
          ? (() => {
              const myCol = columns.findIndex((col) => col.nodes.some((n) => n.caseId === c.caseId));
              return myCol > 0 ? [columns[myCol - 1].nodes[0].caseId] : [];
            })()
          : [];
      for (const dep of deps) {
        if (posMap.has(dep) && posMap.has(c.caseId)) {
          const key = `${dep}->${c.caseId}`;
          if (!edgeSet.has(key)) {
            edgeSet.add(key);
            edges.push({ from: dep, to: c.caseId });
          }
        }
      }
    }

    const totalW = Math.max(
      NODE_W,
      sortedStages.length * NODE_W + Math.max(0, sortedStages.length - 1) * COL_GAP
    );

    return { columns, posMap, edges, width: totalW, height: totalH };
  }, [run?.cases]);

  // Compute lineage set for hover focus (all ancestors + direct descendants)
  const focusLineage = useMemo(() => {
    const anchor = hoveredCaseId || inspectedCaseId;
    if (!anchor) return null;
    const set = new Set<string>([anchor]);
    const backQueue = [anchor];
    while (backQueue.length) {
      const cur = backQueue.shift()!;
      for (const e of dagLayout.edges) {
        if (e.to === cur && !set.has(e.from)) {
          set.add(e.from);
          backQueue.push(e.from);
        }
      }
    }
    const fwdQueue = [anchor];
    while (fwdQueue.length) {
      const cur = fwdQueue.shift()!;
      for (const e of dagLayout.edges) {
        if (e.from === cur && !set.has(e.to)) {
          set.add(e.to);
          fwdQueue.push(e.to);
        }
      }
    }
    return set;
  }, [hoveredCaseId, inspectedCaseId, dagLayout.edges]);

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
      contentW: dagLayout.width,
      contentH: dagLayout.height,
      padX: 120,
      padTop: 132,
      padBottom: 132,
      minScale: 0.42,
      maxScale: 1.05,
    }),
    [dagLayout.width, dagLayout.height, run?.id],
    fitSignal,
    onViewportModifiedChange
  );

  const inspectedCase = useMemo(
    () => (run?.cases || []).find((c) => c.caseId === inspectedCaseId) || null,
    [run?.cases, inspectedCaseId]
  );
  const inspectedSteps = useMemo(
    () => (inspectedCase ? stepsByCase[inspectedCase.caseId] || [] : []),
    [inspectedCase, stepsByCase]
  );

  const totalCases = run?.summary?.total ?? run?.cases?.length ?? 0;
  const passedCases =
    run?.summary?.passed ?? (run?.cases || []).filter((c) => c.status === 'passed').length;
  const failedCases =
    run?.summary?.failed ?? (run?.cases || []).filter((c) => c.status === 'failed').length;
  const active = isRunActive(run?.status);

  return (
    <div
      ref={containerRef}
      onMouseDown={(e) => handleStageMouseDown(e, () => setInspectedCaseId(null))}
      onMouseMove={handleStageMouseMove}
      onMouseUp={handleStageMouseUp}
      onMouseLeave={handleStageMouseUp}
      className={`spatial-universe relative h-full w-full overflow-hidden select-none ${
        dragging ? 'cursor-grabbing' : 'cursor-grab'
      }`}
    >
      {/* Sub-Header Whisper-Minimal Floating Pill (cleanly below global space switcher!) */}
      <div
        data-spatial-interactive="true"
        className="pointer-events-auto fixed left-1/2 top-[62px] z-20 flex -translate-x-1/2 items-center gap-2.5 rounded-full border border-[#e2e8f0]/90 bg-white/92 px-4 py-1.5 shadow-sm backdrop-blur-xl"
      >
        <span className="font-studio-mono text-xs font-semibold text-[#0f172a]">
          PR #{effectivePrId || '—'}
        </span>
        {run?.mergeCommit && (
          <span className="inline-flex items-center gap-1 font-studio-mono text-[11px] text-[#059669]">
            <GitMerge className="h-3 w-3" />
            {run.mergeCommit.slice(0, 7)}
          </span>
        )}

        <span className="h-3 w-px bg-[#e2e8f0]" />

        <span className="inline-flex items-center gap-1.5 text-xs font-medium tabular-nums">
          {active ? (
            <Loader2 className="h-3.5 w-3.5 animate-spin text-[#3f76ff]" />
          ) : run?.status === 'passed' ? (
            <CheckCircle2 className="h-3.5 w-3.5 text-[#10b981]" />
          ) : run?.status === 'failed' || run?.status === 'error' ? (
            <XCircle className="h-3.5 w-3.5 text-[#e11d48]" />
          ) : run?.status === 'conflict' ? (
            <AlertTriangle className="h-3.5 w-3.5 text-[#f59e0b]" />
          ) : (
            <span className="h-2 w-2 rounded-full bg-[#cbd5e1]" />
          )}
          <span className="font-studio-mono text-[#0f172a]">
            {passedCases}/{totalCases}
          </span>
          {failedCases > 0 && (
            <span className="font-studio-mono text-[#e11d48]">· {failedCases} 失败</span>
          )}
          {run?.summary?.durationMs ? (
            <span className="font-studio-mono text-[11px] text-[#94a3b8]">
              · {formatDuration(run.summary.durationMs)}
            </span>
          ) : null}
        </span>

        <span className="h-3 w-px bg-[#e2e8f0]" />

        {active ? (
          <button
            type="button"
            disabled={canceling}
            onClick={() => void handleCancel()}
            title="中止运行"
            className="flex h-6 w-6 items-center justify-center rounded-full bg-[#fff1f2] text-[#e11d48] transition hover:bg-[#ffe4e6]"
          >
            <Square className="h-2.5 w-2.5 fill-current" />
          </button>
        ) : (
          <button
            type="button"
            disabled={launching}
            onClick={() => void handleLaunch()}
            title={run ? '重跑全部阶段 DAG' : '启动合并态 E2E'}
            className="flex h-6 w-6 items-center justify-center rounded-full bg-[#0f172a] text-white transition hover:bg-[#1e293b] disabled:opacity-45"
          >
            {launching ? (
              <Loader2 className="h-3 w-3 animate-spin" />
            ) : run ? (
              <RotateCcw className="h-3 w-3" />
            ) : (
              <Play className="h-3 w-3 fill-current" />
            )}
          </button>
        )}
      </div>

      {/* Main Spatial Multi-Stage DAG Canvas */}
      {loading ? (
        <div className="flex h-full items-center justify-center gap-2 text-xs text-[#94a3b8]">
          <Loader2 className="h-4 w-4 animate-spin text-[#3f76ff]" />
          加载用例图谱…
        </div>
      ) : !run ? (
        <div className="flex h-full flex-col items-center justify-center gap-3">
          <div className="text-xs font-medium text-[#64748b]">
            PR #{prId} · {prInfo?.title || '尚未执行合并态 E2E'}
          </div>
          <button
            type="button"
            data-spatial-interactive="true"
            disabled={launching}
            onClick={() => void handleLaunch()}
            className="inline-flex items-center gap-1.5 rounded-full bg-[#0f172a] px-5 py-2 text-xs font-medium text-white shadow-sm transition hover:bg-[#1e293b]"
          >
            <Play className="h-3.5 w-3.5 fill-current" />
            启动合并态 E2E DAG
          </button>
        </div>
      ) : run.cases.length === 0 ? (
        <div className="flex h-full flex-col items-center justify-center gap-3 px-6 text-center">
          {active ? (
            <>
              <div className="spatial-node-working flex h-14 w-14 items-center justify-center rounded-2xl border border-[#3f76ff]/40 bg-white text-[#3f76ff]">
                <Loader2 className="h-5 w-5 animate-spin" />
              </div>
              <div className="text-xs text-[#475569]">{run.phaseMessage || '正在合成合并态代码…'}</div>
            </>
          ) : (
            <>
              <div className="flex h-12 w-12 items-center justify-center rounded-2xl border border-[#fecdd3] bg-[#fff1f2] text-[#e11d48]">
                <AlertTriangle className="h-5 w-5" />
              </div>
              <div className="max-w-md text-xs text-[#9f1239]">
                {run.errorMessage || run.phaseMessage || '未生成用例图谱'}
              </div>
              <button
                type="button"
                data-spatial-interactive="true"
                onClick={() => void handleLaunch()}
                className="rounded-full bg-[#0f172a] px-4 py-1.5 text-xs font-medium text-white"
              >
                重试
              </button>
            </>
          )}
        </div>
      ) : (
        <div
          style={{
            transform: `translate(${pan.x}px, ${pan.y}px) scale(${zoom})`,
            transformOrigin: '0 0',
            width: dagLayout.width,
            height: dagLayout.height,
            transition: dragging ? 'none' : 'transform 220ms cubic-bezier(0.22, 1, 0.36, 1)',
          }}
          className="relative"
        >
          {/* Floating Stage Column Headers */}
          {dagLayout.columns.map((col) => {
            const colPassed = col.nodes.filter((n) => n.status === 'passed').length;
            const colRunning = col.nodes.some((n) => n.status === 'running');
            const colFailed = col.nodes.some((n) => n.status === 'failed');
            return (
              <div
                key={col.stage}
                style={{ left: col.x, top: -38, width: NODE_W }}
                className="pointer-events-none absolute flex items-center justify-between px-1 text-[10.5px] font-medium tracking-wide"
              >
                <span
                  className={
                    colRunning
                      ? 'text-[#2563eb]'
                      : colFailed
                      ? 'text-[#e11d48]'
                      : colPassed === col.nodes.length && col.nodes.length > 0
                      ? 'text-[#059669]'
                      : 'text-[#94a3b8]'
                  }
                >
                  {col.label}
                </span>
                <span className="font-studio-mono text-[10px] text-[#94a3b8] tabular-nums">
                  {colPassed}/{col.nodes.length}
                </span>
              </div>
            );
          })}

          {/* SVG Directed Dependency Edges Between Stages & Cases */}
          <svg
            width={dagLayout.width}
            height={dagLayout.height}
            className="pointer-events-none absolute inset-0 overflow-visible"
          >
            <defs>
              <filter id="case-dag-glow" x="-30%" y="-30%" width="160%" height="160%">
                <feGaussianBlur stdDeviation="2.2" result="blur" />
                <feMerge>
                  <feMergeNode in="blur" />
                  <feMergeNode in="SourceGraphic" />
                </feMerge>
              </filter>
            </defs>

            {dagLayout.edges.map((edge) => {
              const src = dagLayout.posMap.get(edge.from);
              const dst = dagLayout.posMap.get(edge.to);
              if (!src || !dst) return null;

              const x1 = src.x + NODE_W;
              const y1 = src.y + NODE_H / 2;
              const x2 = dst.x;
              const y2 = dst.y + NODE_H / 2;
              const ctrl = Math.max(42, (x2 - x1) * 0.48);
              const d = `M ${x1} ${y1} C ${x1 + ctrl} ${y1}, ${x2 - ctrl} ${y2}, ${x2} ${y2}`;

              const srcSt = src.item.status;
              const dstSt = dst.item.status;
              const isFlowing = srcSt === 'passed' && dstSt === 'running';
              const isGreen = srcSt === 'passed' && dstSt === 'passed';
              const isBlocked = srcSt === 'failed' || dstSt === 'failed' || dstSt === 'skipped';

              const inLineage =
                !focusLineage || (focusLineage.has(edge.from) && focusLineage.has(edge.to));

              const stroke = isFlowing
                ? '#3f76ff'
                : isBlocked
                ? '#e11d48'
                : isGreen
                ? '#10b981'
                : '#cbd5e1';

              const opacity = !inLineage
                ? 0.08
                : isFlowing
                ? 0.92
                : focusLineage
                ? 0.85
                : isGreen
                ? 0.36
                : isBlocked
                ? 0.45
                : 0.42;

              return (
                <g key={`${edge.from}->${edge.to}`}>
                  <path
                    d={d}
                    fill="none"
                    stroke={stroke}
                    strokeWidth={isFlowing || (focusLineage && inLineage) ? 2 : 1.25}
                    strokeOpacity={opacity}
                    strokeDasharray={isFlowing ? '5 4' : isBlocked ? '3 3' : undefined}
                    filter={isFlowing ? 'url(#case-dag-glow)' : undefined}
                  />
                  {isFlowing && (
                    <circle r="3" fill="#3f76ff" filter="url(#case-dag-glow)">
                      <animateMotion dur="1.15s" repeatCount="indefinite" path={d} />
                    </circle>
                  )}
                </g>
              );
            })}
          </svg>

          {/* Floating Jewel-Like Case Nodes */}
          {Array.from(dagLayout.posMap.values()).map(({ x, y, item }) => {
            const st = item.status;
            const isSel = inspectedCaseId === item.caseId;
            const inLineage = !focusLineage || focusLineage.has(item.caseId);
            const aPass = item.assertions.filter((a) => a.status === 'pass').length;
            const aFail = item.assertions.filter((a) => a.status === 'fail').length;
            const aTotal = aPass + aFail;

            const auraShadow =
              st === 'running'
                ? '0 0 28px rgba(63, 118, 255, 0.30), 0 4px 14px rgba(15, 23, 42, 0.06)'
                : st === 'passed'
                ? '0 4px 18px rgba(16, 185, 129, 0.14), 0 1px 4px rgba(15, 23, 42, 0.04)'
                : st === 'failed'
                ? '0 0 24px rgba(225, 29, 72, 0.24), 0 4px 14px rgba(15, 23, 42, 0.06)'
                : undefined;

            return (
              <button
                key={item.caseId}
                type="button"
                data-spatial-interactive="true"
                data-testid={`dag-case-node-${item.caseId}`}
                onMouseEnter={() => setHoveredCaseId(item.caseId)}
                onMouseLeave={() => setHoveredCaseId(null)}
                onClick={(e) => {
                  e.stopPropagation();
                  setInspectedCaseId(item.caseId);
                }}
                style={{
                  left: x,
                  top: y,
                  width: NODE_W,
                  height: NODE_H,
                  boxShadow: auraShadow,
                  opacity: inLineage ? (st === 'skipped' ? 0.55 : 1) : 0.28,
                }}
                className={`spatial-card-swan absolute flex flex-col justify-between rounded-xl px-3.5 py-2.5 text-left transition-all duration-200 hover:-translate-y-0.5 ${
                  st === 'running'
                    ? 'spatial-node-working border-[#3f76ff]/60 bg-[#f8fbff]'
                    : st === 'passed'
                    ? 'border-[#10b981]/45 bg-white'
                    : st === 'failed'
                    ? 'border-[#e11d48]/60 bg-[#fff9fa]'
                    : st === 'skipped'
                    ? 'border-dashed border-[#cbd5e1] bg-[#f8fafc]'
                    : 'border-[#e2e8f0] bg-white'
                } ${isSel ? 'ring-2 ring-[#0f172a]/25' : ''}`}
              >
                <div className="flex items-center justify-between gap-1.5">
                  <div className="flex min-w-0 items-center gap-1.5">
                    {st === 'running' ? (
                      <span className="h-2.5 w-2.5 shrink-0 rounded-full bg-[#3f76ff] shadow-[0_0_10px_rgba(63,118,255,0.9)] animate-pulse" />
                    ) : st === 'passed' ? (
                      <span className="h-2 w-2 shrink-0 rounded-full bg-[#10b981] shadow-[0_0_7px_rgba(16,185,129,0.65)]" />
                    ) : st === 'failed' ? (
                      <span className="h-2.5 w-2.5 shrink-0 rounded-full bg-[#e11d48] shadow-[0_0_9px_rgba(225,29,72,0.8)] animate-pulse" />
                    ) : st === 'skipped' ? (
                      <span className="h-2 w-2 shrink-0 rounded-full border border-dashed border-[#94a3b8]" />
                    ) : (
                      <span className="h-2 w-2 shrink-0 rounded-full border border-[#cbd5e1] bg-[#f8fafc]" />
                    )}
                    <span className="font-studio-mono text-[10px] font-semibold text-[#64748b]">
                      {item.caseId}
                    </span>
                  </div>

                  <span className="font-studio-mono text-[9.5px] text-[#94a3b8] tabular-nums">
                    {st === 'running'
                      ? '运行中'
                      : st === 'skipped'
                      ? '已阻断'
                      : formatDuration(item.durationMs) || (aTotal > 0 ? `${aPass}/${aTotal}` : '')}
                  </span>
                </div>

                <div className="flex items-center justify-between gap-1.5">
                  <span className="truncate text-[12px] font-medium text-[#0f172a]">
                    {item.title}
                  </span>
                  {aTotal > 0 && (
                    <span
                      className={`font-studio-mono shrink-0 text-[9.5px] tabular-nums ${
                        aFail > 0 ? 'text-[#e11d48]' : 'text-[#059669]'
                      }`}
                    >
                      {aPass}/{aTotal}
                    </span>
                  )}
                </div>
              </button>
            );
          })}
        </div>
      )}

      {/* Quiet Translucent Floating Inspector Drawer (Opens ONLY on Node Click!) */}
      {inspectedCase && (
        <aside
          data-spatial-interactive="true"
          className="fixed bottom-24 right-5 top-20 z-40 flex w-[min(410px,calc(100vw-32px))] flex-col overflow-hidden rounded-2xl border border-[#e2e8f0] bg-white/95 shadow-2xl backdrop-blur-xl"
        >
          <div className="flex items-start justify-between gap-3 border-b border-[#f1f5f9] px-5 py-4">
            <div className="min-w-0 flex-1">
              <div className="flex items-center gap-2">
                <span className="font-studio-mono text-[11px] font-semibold text-[#3f76ff]">
                  {inspectedCase.caseId}
                </span>
                <span
                  className={`rounded-full px-2 py-0.5 text-[10px] font-medium ${
                    inspectedCase.status === 'passed'
                      ? 'bg-[#ecfdf5] text-[#047857]'
                      : inspectedCase.status === 'failed'
                      ? 'bg-[#fff1f2] text-[#be123c]'
                      : inspectedCase.status === 'running'
                      ? 'bg-[#eff6ff] text-[#1d4ed8]'
                      : 'bg-[#f1f5f9] text-[#64748b]'
                  }`}
                >
                  {inspectedCase.status === 'passed'
                    ? '通过'
                    : inspectedCase.status === 'failed'
                    ? '失败'
                    : inspectedCase.status === 'running'
                    ? '运行中'
                    : inspectedCase.status === 'skipped'
                    ? '上游阻断'
                    : '排队中'}
                </span>
                {inspectedCase.durationMs !== null && (
                  <span className="font-studio-mono text-[10.5px] text-[#94a3b8]">
                    {formatDuration(inspectedCase.durationMs)}
                  </span>
                )}
              </div>
              <h3 className="mt-1 text-sm font-semibold text-[#0f172a]">{inspectedCase.title}</h3>
              {inspectedCase.dependsOn?.length > 0 && (
                <div className="mt-1 font-studio-mono text-[10px] text-[#94a3b8]">
                  依赖前置: {inspectedCase.dependsOn.join(' · ')}
                </div>
              )}
            </div>

            <button
              type="button"
              onClick={() => setInspectedCaseId(null)}
              className="rounded-full p-1 text-[#94a3b8] hover:bg-[#f1f5f9] hover:text-[#0f172a]"
            >
              <X className="h-4 w-4" />
            </button>
          </div>

          <div className="moot-scroll flex-1 space-y-3 overflow-y-auto px-5 py-4">
            {inspectedCase.command && (
              <div
                title={inspectedCase.command}
                className="flex items-center gap-1.5 overflow-hidden rounded-lg bg-[#f8fafc] px-2.5 py-1.5 font-studio-mono text-[10.5px] text-[#475569]"
              >
                <Terminal className="h-3 w-3 shrink-0 text-[#94a3b8]" />
                <span className="truncate">{inspectedCase.command}</span>
              </div>
            )}

            {inspectedCase.errorSummary && (
              <div className="rounded-xl border-l-2 border-[#e11d48] bg-[#fff1f2]/70 px-3 py-2.5 font-studio-mono text-[11px] leading-relaxed text-[#9f1239] whitespace-pre-wrap">
                {inspectedCase.errorSummary}
              </div>
            )}

            {inspectedCase.status === 'failed' && onTriggerMootPrompt && (
              <button
                type="button"
                onClick={() =>
                  onTriggerMootPrompt(
                    `分析 PR #${prId} 失败节点 ${inspectedCase.caseId}「${inspectedCase.title}」的根因并给出修复建议：${inspectedCase.errorSummary || ''}`
                  )
                }
                className="inline-flex w-full items-center justify-center gap-1.5 rounded-xl border border-[#dbeafe] bg-[#eff6ff] py-2 text-xs font-medium text-[#1d4ed8] transition hover:bg-[#dbeafe]"
              >
                <Sparkles className="h-3.5 w-3.5" />
                让 Moot 定位失败根因
              </button>
            )}

            <div className="space-y-1.5">
              {inspectedSteps.length > 0 ? (
                inspectedSteps.map((st) => {
                  const eff =
                    st.status === 'running' && inspectedCase.status !== 'running' ? 'ok' : st.status;
                  const isPass = eff === 'pass' || eff === 'ok';
                  const isFail = eff === 'fail' || eff === 'error';
                  return (
                    <div
                      key={st.id}
                      className={`rounded-xl border px-3 py-2 text-xs ${
                        isFail
                          ? 'border-[#fecdd3] bg-[#fff1f2]/45'
                          : 'border-[#f1f5f9] bg-[#fafbfc]/75'
                      }`}
                    >
                      <div className="flex items-start justify-between gap-2">
                        <div className="flex min-w-0 flex-1 items-start gap-2">
                          {isPass ? (
                            <CheckCircle2 className="mt-0.5 h-3.5 w-3.5 shrink-0 text-[#10b981]" />
                          ) : isFail ? (
                            <XCircle className="mt-0.5 h-3.5 w-3.5 shrink-0 text-[#e11d48]" />
                          ) : (
                            <span className="mt-1.5 h-2 w-2 shrink-0 rounded-full bg-[#cbd5e1]" />
                          )}
                          <div className="min-w-0 flex-1">
                            <div className="break-words font-medium text-[#0f172a]">{st.label}</div>
                            {st.detail?.error && (
                              <pre className="mt-1 max-h-32 overflow-auto rounded bg-white p-2 font-studio-mono text-[10px] text-[#9f1239] whitespace-pre-wrap">
                                {st.detail.error}
                              </pre>
                            )}
                          </div>
                        </div>
                        {st.durationMs !== null && st.durationMs !== undefined && (
                          <span className="font-studio-mono shrink-0 text-[10px] text-[#94a3b8]">
                            {formatDuration(st.durationMs)}
                          </span>
                        )}
                      </div>
                    </div>
                  );
                })
              ) : inspectedCase.assertions.length > 0 ? (
                inspectedCase.assertions.map((a, idx) => (
                  <div
                    key={`${a.name}-${idx}`}
                    className={`rounded-xl border px-3 py-2 text-xs ${
                      a.status === 'fail'
                        ? 'border-[#fecdd3] bg-[#fff1f2]/45'
                        : 'border-[#f1f5f9] bg-[#fafbfc]/75'
                    }`}
                  >
                    <div className="flex items-start gap-2">
                      {a.status === 'pass' ? (
                        <CheckCircle2 className="mt-0.5 h-3.5 w-3.5 shrink-0 text-[#10b981]" />
                      ) : (
                        <XCircle className="mt-0.5 h-3.5 w-3.5 shrink-0 text-[#e11d48]" />
                      )}
                      <span className="break-words font-medium text-[#0f172a]">{a.name}</span>
                    </div>
                  </div>
                ))
              ) : (
                <div className="py-10 text-center text-xs text-[#94a3b8]">
                  {inspectedCase.status === 'running' ? '正在执行该节点…' : '暂无断言记录'}
                </div>
              )}
            </div>
          </div>
        </aside>
      )}
    </div>
  );
}
