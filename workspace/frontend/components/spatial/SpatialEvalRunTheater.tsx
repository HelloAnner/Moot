'use client';

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  Clock,
  FileCode2,
  GitBranch,
  GitMerge,
  Loader2,
  Play,
  RotateCcw,
  ShieldCheck,
  Sparkles,
  Square,
  Terminal,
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

interface SpatialEvalRunTheaterProps {
  slug: string;
  nodeId: string;
  prId: string;
  initialRunId?: string;
  prInfo?: BitbucketPullRequest | null;
  onTriggerMootPrompt?: (prompt: string) => void;
}

function formatDuration(ms?: number | null): string {
  if (ms === null || ms === undefined || ms < 0) return '—';
  if (ms < 1000) return `${Math.round(ms)}ms`;
  const sec = ms / 1000;
  if (sec < 60) return `${sec.toFixed(1)}s`;
  const min = Math.floor(sec / 60);
  const rem = Math.round(sec % 60);
  return `${min}m ${rem}s`;
}

function isRunActive(status?: string): boolean {
  return status === 'queued' || status === 'merging' || status === 'preparing' || status === 'running';
}

const CATEGORY_META: Record<string, { label: string; cls: string }> = {
  compile: { label: '编译契约', cls: 'bg-[#f1f5f9] text-[#475569]' },
  governance: { label: '架构防腐', cls: 'bg-[#eef2ff] text-[#4338ca]' },
  contract: { label: '协议契约', cls: 'bg-[#ecfeff] text-[#0e7490]' },
  e2e: { label: '端到端 E2E', cls: 'bg-[#eff6ff] text-[#1d4ed8]' },
};

export function SpatialEvalRunTheater({
  slug,
  nodeId,
  prId,
  initialRunId,
  prInfo,
  onTriggerMootPrompt,
}: SpatialEvalRunTheaterProps) {
  const [activeRunId, setActiveRunId] = useState<string | null>(initialRunId || null);
  const [run, setRun] = useState<PrEvalRunSummary | null>(null);
  const [stepsByCase, setStepsByCase] = useState<Record<string, PrEvalStepRecord[]>>({});
  const [history, setHistory] = useState<PrEvalRunSummary[]>([]);
  const [runnerStatus, setRunnerStatus] = useState<EvalRunnerStatus | null>(null);
  const [loading, setLoading] = useState(true);
  const [launching, setLaunching] = useState(false);
  const [canceling, setCanceling] = useState(false);

  const [selectedCaseId, setSelectedCaseId] = useState<string | null>(null);
  const [caseFilter, setCaseFilter] = useState<'all' | 'failed' | 'passed'>('all');
  const userPinnedCaseRef = useRef(false);

  const loadRunById = useCallback(
    async (rid: string, silent = false) => {
      if (!silent) setLoading(true);
      try {
        const res = await studioApi.getEvalRunDetail(slug, rid);
        setRun(res.run);
        setStepsByCase(res.stepsByCase || {});
        setHistory(res.history || []);
        setRunnerStatus(res.runnerStatus || null);
        setActiveRunId(res.run.id);
      } catch (err: any) {
        if (!silent) toast.error(err?.message || '读取评测详情失败');
      } finally {
        if (!silent) setLoading(false);
      }
    },
    [slug]
  );

  // Initial load: resolve initialRunId or latest run for this PR
  useEffect(() => {
    let cancelled = false;
    const init = async () => {
      setLoading(true);
      userPinnedCaseRef.current = false;
      try {
        if (initialRunId) {
          await loadRunById(initialRunId, true);
          if (!cancelled) setLoading(false);
          return;
        }
        const overview = await studioApi.listNodeEvalRuns(slug, nodeId);
        if (cancelled) return;
        setRunnerStatus(overview.runnerStatus);
        const latest = overview.latestByPr?.[prId];
        if (latest) {
          await loadRunById(latest.id, true);
        } else {
          setRun(null);
          setStepsByCase({});
          setHistory([]);
        }
      } catch (err: any) {
        if (!cancelled) toast.error(err?.message || '初始化 PR 评测视图失败');
      } finally {
        if (!cancelled) setLoading(false);
      }
    };
    void init();
    return () => {
      cancelled = true;
    };
  }, [slug, nodeId, prId, initialRunId, loadRunById]);

  // Real-time SSE listener for frame-by-frame case & step streaming
  useEffect(() => {
    const token = getStoredAuthToken();
    const url = `/v1/events/stream?slug=${encodeURIComponent(slug)}${
      token ? `&token=${encodeURIComponent(token)}` : ''
    }`;
    const es = new EventSource(url, { withCredentials: true });

    es.addEventListener('eval_run_updated', (ev) => {
      try {
        const data = JSON.parse((ev as MessageEvent).data);
        if (data.slug !== slug || data.prId !== prId) return;
        const incoming: PrEvalRunSummary | undefined = data.run;
        if (!incoming) return;
        setHistory((prev) => {
          const rest = prev.filter((r) => r.id !== incoming.id);
          return [incoming, ...rest].slice(0, 10);
        });
        setActiveRunId((cur) => {
          // Auto-follow if no active run or same run or a newer run superseded it
          if (!cur || cur === incoming.id || incoming.status === 'queued') {
            setRun(incoming);
            return incoming.id;
          }
          return cur;
        });
      } catch {
        // ignore
      }
    });

    es.addEventListener('eval_case_updated', (ev) => {
      try {
        const data = JSON.parse((ev as MessageEvent).data);
        if (data.slug !== slug || data.prId !== prId) return;
        const incomingCase: PrEvalCaseSummary | undefined = data.caseItem;
        if (!incomingCase) return;
        setRun((prev) => {
          if (!prev || prev.id !== data.runId) return prev;
          const idx = prev.cases.findIndex((c) => c.caseId === incomingCase.caseId);
          const nextCases =
            idx >= 0
              ? prev.cases.map((c, i) => (i === idx ? incomingCase : c))
              : [...prev.cases, incomingCase].sort((a, b) => a.ord - b.ord);
          return {
            ...prev,
            cases: nextCases,
            summary: data.summary || prev.summary,
          };
        });
        if (incomingCase.status === 'running' && !userPinnedCaseRef.current) {
          setSelectedCaseId(incomingCase.caseId);
        }
      } catch {
        // ignore
      }
    });

    es.addEventListener('eval_step_appended', (ev) => {
      try {
        const data = JSON.parse((ev as MessageEvent).data);
        if (data.slug !== slug || data.prId !== prId) return;
        const step: PrEvalStepRecord | undefined = data.step;
        if (!step) return;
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
  }, [slug, prId]);

  // Keep selected case focused sensibly
  useEffect(() => {
    if (!run || run.cases.length === 0) return;
    if (selectedCaseId && run.cases.some((c) => c.caseId === selectedCaseId)) {
      if (!userPinnedCaseRef.current) {
        const runningCase = run.cases.find((c) => c.status === 'running');
        if (runningCase && runningCase.caseId !== selectedCaseId) {
          setSelectedCaseId(runningCase.caseId);
        }
      }
      return;
    }
    const preferred =
      run.cases.find((c) => c.status === 'running') ||
      run.cases.find((c) => c.status === 'failed') ||
      run.cases[0];
    setSelectedCaseId(preferred?.caseId || null);
  }, [run, selectedCaseId]);

  const handleLaunch = async (tierMode: 'diff' | 'full') => {
    setLaunching(true);
    userPinnedCaseRef.current = false;
    try {
      const res = await studioApi.triggerPrEvalRun(slug, nodeId, prId, { tierMode });
      setRun(res.run);
      setStepsByCase({});
      setActiveRunId(res.run.id);
      setRunnerStatus(res.runnerStatus);
      setHistory((prev) => [res.run, ...prev.filter((r) => r.id !== res.run.id)].slice(0, 10));
      toast.success(
        tierMode === 'full'
          ? `已触发 PR #${prId} 全量合并态 E2E 评测`
          : `已触发 PR #${prId} 智能路由合并态 E2E 评测`
      );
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
      toast.info('已发送中止指令');
    } catch (err: any) {
      toast.error(err?.message || '中止失败');
    } finally {
      setCanceling(false);
    }
  };

  const filteredCases = useMemo(() => {
    const all = run?.cases || [];
    if (caseFilter === 'failed') return all.filter((c) => c.status === 'failed');
    if (caseFilter === 'passed') return all.filter((c) => c.status === 'passed');
    return all;
  }, [run?.cases, caseFilter]);

  const selectedCase = useMemo(
    () => (run?.cases || []).find((c) => c.caseId === selectedCaseId) || run?.cases?.[0] || null,
    [run?.cases, selectedCaseId]
  );

  const selectedSteps = useMemo(
    () => (selectedCase ? stepsByCase[selectedCase.caseId] || [] : []),
    [selectedCase, stepsByCase]
  );

  const totalCases = run?.summary?.total ?? run?.cases?.length ?? 0;
  const passedCases =
    run?.summary?.passed ?? (run?.cases || []).filter((c) => c.status === 'passed').length;
  const failedCases =
    run?.summary?.failed ?? (run?.cases || []).filter((c) => c.status === 'failed').length;
  const progressPct =
    totalCases > 0 ? Math.round(((passedCases + failedCases) / totalCases) * 100) : 0;

  const active = isRunActive(run?.status);

  return (
    <div className="spatial-universe moot-scroll relative h-full w-full overflow-y-auto px-6 pb-40 pt-20">
      <div className="mx-auto max-w-[1160px] space-y-5">
        {/* Top Floating Run Telemetry Sheet */}
        <section
          className={`spatial-card-swan relative rounded-2xl px-7 py-5 ${
            active ? 'spatial-node-working' : ''
          }`}
        >
          <div className="flex flex-wrap items-start justify-between gap-4">
            <div className="min-w-0 flex-1">
              <div className="flex flex-wrap items-center gap-2.5">
                <span className="font-studio-mono rounded-full bg-[#f1f5f9] px-2.5 py-0.5 text-[11px] font-semibold text-[#0f172a]">
                  PR #{prId}
                </span>
                <h1 className="truncate text-[16.5px] font-semibold tracking-[-0.02em] text-[#0f172a]">
                  {run?.prTitle || prInfo?.title || `Pull Request #${prId} 自动化评测门禁`}
                </h1>
                {run && (
                  <span
                    className={`inline-flex items-center gap-1.5 rounded-full px-2.5 py-0.5 text-[11px] font-medium ${
                      run.status === 'passed'
                        ? 'bg-[#ecfdf5] text-[#047857]'
                        : run.status === 'failed' || run.status === 'error'
                        ? 'bg-[#fef2f2] text-[#b91c1c]'
                        : run.status === 'conflict'
                        ? 'bg-[#fffbeb] text-[#b45309]'
                        : active
                        ? 'bg-[#eff6ff] text-[#1d4ed8]'
                        : 'bg-[#f1f5f9] text-[#475569]'
                    }`}
                  >
                    {active ? (
                      <Loader2 className="h-3 w-3 animate-spin" />
                    ) : run.status === 'passed' ? (
                      <CheckCircle2 className="h-3 w-3" />
                    ) : run.status === 'failed' || run.status === 'error' ? (
                      <XCircle className="h-3 w-3" />
                    ) : run.status === 'conflict' ? (
                      <AlertTriangle className="h-3 w-3" />
                    ) : null}
                    {run.status === 'queued'
                      ? '排队中'
                      : run.status === 'merging'
                      ? '正在合成合并态'
                      : run.status === 'preparing'
                      ? '准备依赖与编译'
                      : run.status === 'running'
                      ? `执行中 ${passedCases + failedCases}/${totalCases}`
                      : run.status === 'passed'
                      ? '门禁通过'
                      : run.status === 'failed'
                      ? '门禁拦截'
                      : run.status === 'conflict'
                      ? '合并冲突'
                      : run.status === 'canceled'
                      ? '已中止'
                      : '运行异常'}
                  </span>
                )}
              </div>

              <div className="mt-1.5 flex flex-wrap items-center gap-x-2.5 gap-y-1 text-xs text-[#64748b]">
                <span className="inline-flex items-center gap-1 font-studio-mono text-[#334155]">
                  <GitBranch className="h-3 w-3 text-[#94a3b8]" />
                  {run?.sourceBranch || prInfo?.sourceBranch || 'source'} →{' '}
                  {run?.targetBranch || prInfo?.targetBranch || 'dev'}
                </span>
                {run?.mergeCommit && (
                  <>
                    <span className="text-[#cbd5e1]">·</span>
                    <span className="inline-flex items-center gap-1 font-studio-mono text-[#047857]">
                      <GitMerge className="h-3 w-3" />
                      合并态 {run.mergeCommit.slice(0, 7)}
                    </span>
                  </>
                )}
                {run?.summary?.durationMs !== undefined && run.summary.durationMs > 0 && (
                  <>
                    <span className="text-[#cbd5e1]">·</span>
                    <span className="inline-flex items-center gap-1 tabular-nums">
                      <Clock className="h-3 w-3 text-[#94a3b8]" />
                      {formatDuration(run.summary.durationMs)}
                    </span>
                  </>
                )}
                {runnerStatus && (
                  <>
                    <span className="text-[#cbd5e1]">·</span>
                    <span className="inline-flex items-center gap-1 text-[11px]">
                      <span
                        className={`h-1.5 w-1.5 rounded-full ${
                          runnerStatus.online ? 'bg-[#10b981]' : 'bg-[#f59e0b]'
                        }`}
                      />
                      {runnerStatus.online
                        ? `Eval Runner 在线 (${runnerStatus.runners[0]?.host || 'moss-dev-2'})`
                        : 'Eval Runner 离线'}
                    </span>
                  </>
                )}
              </div>
            </div>

            <div className="flex shrink-0 items-center gap-2">
              {active && (
                <button
                  type="button"
                  disabled={canceling}
                  onClick={() => void handleCancel()}
                  className="inline-flex items-center gap-1.5 rounded-full border border-[#fecdd3] bg-[#fff1f2] px-3.5 py-1.5 text-xs font-medium text-[#be123c] transition hover:bg-[#ffe4e6] disabled:opacity-45"
                >
                  <Square className="h-3 w-3 fill-current" />
                  中止
                </button>
              )}
              <button
                type="button"
                disabled={launching}
                onClick={() => void handleLaunch('diff')}
                className="inline-flex items-center gap-1.5 rounded-full bg-[#0f172a] px-4 py-1.5 text-xs font-medium text-white transition hover:bg-[#1e293b] disabled:opacity-45"
              >
                {launching ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                ) : run ? (
                  <RotateCcw className="h-3.5 w-3.5" />
                ) : (
                  <Play className="h-3.5 w-3.5" />
                )}
                {run ? '重跑智能路由' : '运行合并态 E2E'}
              </button>
              <button
                type="button"
                disabled={launching}
                onClick={() => void handleLaunch('full')}
                className="inline-flex items-center gap-1.5 rounded-full border border-[#e2e8f0] bg-white px-3.5 py-1.5 text-xs font-medium text-[#475569] transition hover:border-[#94a3b8] hover:text-[#0f172a] disabled:opacity-45"
              >
                <ShieldCheck className="h-3.5 w-3.5 text-[#3f76ff]" />
                跑全量套件
              </button>
            </div>
          </div>

          {/* Live Phase Bar + Hairline Progress Ribbon */}
          {run && (
            <div className="mt-4 space-y-2.5 border-t border-[#f1f5f9] pt-4">
              <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                <span className="text-[#334155]">{run.phaseMessage || '等待状态更新…'}</span>
                <div className="flex items-center gap-4 font-studio-mono text-[11px] tabular-nums">
                  <span className="text-[#047857]">{passedCases} 通过</span>
                  {failedCases > 0 && <span className="text-[#be123c]">{failedCases} 失败</span>}
                  <span className="text-[#64748b]">共 {totalCases} 条 Case</span>
                  {typeof run.summary?.assertionsPassed === 'number' &&
                    run.summary.assertionsPassed + (run.summary.assertionsFailed || 0) > 0 && (
                      <span className="text-[#94a3b8]">
                        断言 {run.summary.assertionsPassed}/
                        {run.summary.assertionsPassed + (run.summary.assertionsFailed || 0)}
                      </span>
                    )}
                </div>
              </div>

              <div className="h-1.5 w-full overflow-hidden rounded-full bg-[#f1f5f9]">
                <div
                  className={`h-full rounded-full transition-all duration-500 ${
                    run.status === 'failed' || run.status === 'error'
                      ? 'bg-[#e11d48]'
                      : run.status === 'passed'
                      ? 'bg-[#10b981]'
                      : 'bg-[#3f76ff]'
                  }`}
                  style={{
                    width: `${
                      run.status === 'passed'
                        ? 100
                        : active && progressPct < 10
                        ? 12
                        : progressPct
                    }%`,
                  }}
                />
              </div>

              {/* Changed files chips + run history switcher */}
              <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
                <div className="flex flex-wrap items-center gap-1.5">
                  <span className="inline-flex items-center gap-1 text-[11px] text-[#94a3b8]">
                    <FileCode2 className="h-3 w-3" />
                    PR 改动 ({run.changedFiles.length})
                  </span>
                  {run.changedFiles.slice(0, 5).map((f) => (
                    <span
                      key={f}
                      className="font-studio-mono max-w-[220px] truncate rounded-md bg-[#f8fafc] px-2 py-0.5 text-[10.5px] text-[#475569]"
                      title={f}
                    >
                      {f}
                    </span>
                  ))}
                  {run.changedFiles.length > 5 && (
                    <span className="text-[10.5px] text-[#94a3b8]">
                      +{run.changedFiles.length - 5} 文件
                    </span>
                  )}
                </div>

                {history.length > 1 && (
                  <div className="flex items-center gap-1 text-[11px]">
                    <span className="text-[#94a3b8]">历史运行:</span>
                    {history.slice(0, 4).map((h, idx) => (
                      <button
                        key={h.id}
                        type="button"
                        onClick={() => void loadRunById(h.id)}
                        className={`rounded-full px-2 py-0.5 font-studio-mono text-[10.5px] transition ${
                          h.id === activeRunId
                            ? 'bg-[#0f172a] text-white'
                            : 'bg-[#f1f5f9] text-[#64748b] hover:text-[#0f172a]'
                        }`}
                      >
                        #{history.length - idx}
                        {h.mergeCommit ? ` · ${h.mergeCommit.slice(0, 5)}` : ''}
                      </button>
                    ))}
                  </div>
                )}
              </div>
            </div>
          )}

          {run?.errorMessage && (
            <div className="mt-4 rounded-xl border-l-2 border-[#e11d48] bg-[#fff1f2]/60 px-4 py-3 font-studio-mono text-[11.5px] leading-relaxed text-[#9f1239] whitespace-pre-wrap">
              {run.errorMessage}
            </div>
          )}
        </section>

        {/* Empty / Loading States */}
        {loading ? (
          <div className="spatial-card-swan flex items-center justify-center gap-2 rounded-2xl py-20 text-xs text-[#64748b]">
            <Loader2 className="h-4 w-4 animate-spin text-[#3f76ff]" />
            正在读取 PR #{prId} 合并态评测轨迹…
          </div>
        ) : !run ? (
          <div className="spatial-card-swan flex flex-col items-center justify-center gap-4 rounded-2xl px-6 py-20 text-center">
            <div className="flex h-12 w-12 items-center justify-center rounded-2xl border border-[#e2e8f0] bg-[#fafbfc] text-[#3f76ff]">
              <ShieldCheck className="h-5 w-5" />
            </div>
            <div>
              <h2 className="text-sm font-semibold text-[#0f172a]">
                PR #{prId} 尚未执行合并态 E2E 自动化评测
              </h2>
              <p className="mt-1 max-w-md text-xs leading-relaxed text-[#64748b]">
                点击上方「运行合并态 E2E」，Eval Runner 将在隔离临时工作树中真实合并 PR 与目标分支，按改动路径自动路由并逐条实时执行端到端用例。
              </p>
            </div>
            <button
              type="button"
              disabled={launching}
              onClick={() => void handleLaunch('diff')}
              className="inline-flex items-center gap-1.5 rounded-full bg-[#0f172a] px-5 py-2 text-xs font-medium text-white transition hover:bg-[#1e293b]"
            >
              <Play className="h-3.5 w-3.5" />
              立即启动合并态 E2E
            </button>
          </div>
        ) : (
          /* Two-Pane Live Case Theater */
          <div className="grid grid-cols-1 gap-5 lg:grid-cols-[1.05fr_1.25fr]">
            {/* Left Pane: Live Streaming Case Queue */}
            <section className="spatial-card-swan rounded-2xl p-5">
              <div className="flex items-center justify-between border-b border-[#f1f5f9] pb-3.5">
                <div className="text-[13px] font-semibold text-[#0f172a]">
                  实时 E2E 用例流
                </div>
                <div className="flex items-center gap-1">
                  {(
                    [
                      { k: 'all', label: `全部 ${totalCases}` },
                      { k: 'passed', label: `通过 ${passedCases}` },
                      ...(failedCases > 0 ? [{ k: 'failed' as const, label: `失败 ${failedCases}` }] : []),
                    ] as Array<{ k: 'all' | 'passed' | 'failed'; label: string }>
                  ).map((tab) => (
                    <button
                      key={tab.k}
                      type="button"
                      onClick={() => setCaseFilter(tab.k)}
                      className={`rounded-full px-2.5 py-0.5 text-[11px] font-medium transition tabular-nums ${
                        caseFilter === tab.k
                          ? 'bg-[#0f172a] text-white'
                          : 'text-[#64748b] hover:bg-[#f1f5f9]'
                      }`}
                    >
                      {tab.label}
                    </button>
                  ))}
                </div>
              </div>

              <div className="mt-3 space-y-2.5">
                {filteredCases.length === 0 && (
                  <div className="flex flex-col items-center justify-center gap-2 py-14 text-center text-xs text-[#94a3b8]">
                    {active ? (
                      <>
                        <Loader2 className="h-4 w-4 animate-spin text-[#3f76ff]" />
                        <span>{run.phaseMessage || '正在准备合并态代码并生成用例清单…'}</span>
                      </>
                    ) : (
                      <span>当前筛选条件下暂无用例</span>
                    )}
                  </div>
                )}

                {filteredCases.map((c) => {
                  const isSel = selectedCase?.caseId === c.caseId;
                  const cat = CATEGORY_META[c.category] || CATEGORY_META.e2e;
                  const aPass = c.assertions.filter((a) => a.status === 'pass').length;
                  const aFail = c.assertions.filter((a) => a.status === 'fail').length;
                  const aTotal = aPass + aFail;

                  return (
                    <button
                      key={c.caseId}
                      type="button"
                      onClick={() => {
                        userPinnedCaseRef.current = true;
                        setSelectedCaseId(c.caseId);
                      }}
                      className={`group relative w-full rounded-xl border px-4 py-3.5 text-left transition ${
                        c.status === 'running'
                          ? 'border-[#3f76ff]/60 bg-[#f8fbff] shadow-sm'
                          : isSel
                          ? 'border-[#0f172a]/35 bg-[#fafbfc] shadow-sm'
                          : 'border-[#eef2f6] bg-white hover:border-[#cbd5e1]'
                      }`}
                    >
                      <div className="flex items-start justify-between gap-2.5">
                        <div className="flex min-w-0 items-start gap-2.5">
                          <span className="mt-0.5 shrink-0">
                            {c.status === 'running' ? (
                              <Loader2 className="h-4 w-4 animate-spin text-[#3f76ff]" />
                            ) : c.status === 'passed' ? (
                              <CheckCircle2 className="h-4 w-4 text-[#10b981]" />
                            ) : c.status === 'failed' ? (
                              <XCircle className="h-4 w-4 text-[#e11d48]" />
                            ) : (
                              <span className="mt-1 block h-2.5 w-2.5 rounded-full border border-[#cbd5e1] bg-[#f8fafc]" />
                            )}
                          </span>
                          <div className="min-w-0">
                            <div className="flex flex-wrap items-center gap-1.5">
                              <span className="font-studio-mono text-[10.5px] font-medium text-[#64748b]">
                                {c.caseId}
                              </span>
                              <span className={`rounded-full px-1.5 py-0.2 text-[9.5px] font-medium ${cat.cls}`}>
                                {cat.label}
                              </span>
                            </div>
                            <div className="mt-0.5 text-[13px] font-medium text-[#0f172a]">
                              {c.title}
                            </div>
                            {c.matchReason && (
                              <div className="mt-1 truncate text-[11px] text-[#64748b]">
                                {c.matchReason}
                              </div>
                            )}
                          </div>
                        </div>

                        <div className="shrink-0 text-right font-studio-mono text-[11px] tabular-nums">
                          <div className="text-[#475569]">{formatDuration(c.durationMs)}</div>
                          {aTotal > 0 && (
                            <div
                              className={`mt-0.5 text-[10px] ${
                                aFail > 0 ? 'text-[#e11d48]' : 'text-[#059669]'
                              }`}
                            >
                              {aPass}/{aTotal} 断言
                            </div>
                          )}
                        </div>
                      </div>
                    </button>
                  );
                })}
              </div>
            </section>

            {/* Right Pane: Trajectory & Assertion Microscope */}
            <section className="spatial-card-swan min-w-0 overflow-hidden rounded-2xl p-5">
              {selectedCase ? (
                <div className="min-w-0 space-y-4">
                  <div className="flex flex-wrap items-start justify-between gap-3 border-b border-[#f1f5f9] pb-3.5">
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center gap-2">
                        <span className="font-studio-mono text-[11px] font-semibold text-[#3f76ff]">
                          {selectedCase.caseId}
                        </span>
                        <h2 className="truncate text-[14px] font-semibold text-[#0f172a]">
                          {selectedCase.title}
                        </h2>
                      </div>
                      {selectedCase.command && (
                        <div
                          title={selectedCase.command}
                          className="mt-1.5 flex max-w-full items-center gap-1.5 overflow-hidden rounded-lg bg-[#f8fafc] px-2.5 py-1 font-studio-mono text-[10.5px] text-[#475569]"
                        >
                          <Terminal className="h-3 w-3 shrink-0 text-[#94a3b8]" />
                          <span className="min-w-0 flex-1 truncate">{selectedCase.command}</span>
                        </div>
                      )}
                    </div>

                    {selectedCase.status === 'failed' && onTriggerMootPrompt && (
                      <button
                        type="button"
                        onClick={() =>
                          onTriggerMootPrompt(
                            `请分析 PR #${prId}（${run.prTitle}）中失败的自动化用例 ${selectedCase.caseId}「${selectedCase.title}」的根因，并给出最小修复建议。失败摘要：${selectedCase.errorSummary || '请结合变更文件排查'}`
                          )
                        }
                        className="inline-flex shrink-0 items-center gap-1.5 rounded-full border border-[#dbeafe] bg-[#eff6ff] px-3 py-1.5 text-[11px] font-medium text-[#1d4ed8] transition hover:bg-[#dbeafe]"
                      >
                        <Sparkles className="h-3 w-3" />
                        让 Moot 定位根因
                      </button>
                    )}
                  </div>

                  {selectedCase.errorSummary && (
                    <div className="rounded-xl border-l-2 border-[#e11d48] bg-[#fff1f2]/65 px-3.5 py-2.5 font-studio-mono text-[11px] leading-relaxed text-[#9f1239] whitespace-pre-wrap">
                      {selectedCase.errorSummary}
                    </div>
                  )}

                  {/* Step & Assertion Timeline */}
                  <div className="space-y-2">
                    <div className="flex items-center justify-between text-[11.5px] font-medium text-[#475569]">
                      <span>执行轨迹与断言明细</span>
                      <span className="font-studio-mono text-[10.5px] text-[#94a3b8]">
                        {selectedSteps.length > 0
                          ? `${selectedSteps.length} 步`
                          : `${selectedCase.assertions.length} 项断言`}
                      </span>
                    </div>

                    <div className="max-h-[540px] space-y-2 overflow-y-auto pr-1">
                      {selectedSteps.length > 0 ? (
                        selectedSteps.map((st) => {
                          const effectiveStatus =
                            st.status === 'running' && selectedCase.status !== 'running'
                              ? 'ok'
                              : st.status;
                          const isPass = effectiveStatus === 'pass' || effectiveStatus === 'ok';
                          const isFail = effectiveStatus === 'fail' || effectiveStatus === 'error';
                          return (
                            <div
                              key={st.id}
                              className={`overflow-hidden rounded-xl border px-3.5 py-2.5 text-xs ${
                                isFail
                                  ? 'border-[#fecdd3] bg-[#fff1f2]/45'
                                  : 'border-[#f1f5f9] bg-[#fafbfc]/70'
                              }`}
                            >
                              <div className="flex items-start justify-between gap-2">
                                <div className="flex min-w-0 flex-1 items-start gap-2">
                                  <span className="mt-0.5 shrink-0">
                                    {effectiveStatus === 'running' ? (
                                      <Loader2 className="h-3.5 w-3.5 animate-spin text-[#3f76ff]" />
                                    ) : isPass ? (
                                      <CheckCircle2 className="h-3.5 w-3.5 text-[#10b981]" />
                                    ) : isFail ? (
                                      <XCircle className="h-3.5 w-3.5 text-[#e11d48]" />
                                    ) : (
                                      <span className="mt-1 block h-2 w-2 rounded-full bg-[#94a3b8]" />
                                    )}
                                  </span>
                                  <div className="min-w-0 flex-1">
                                    <div className="break-words font-medium leading-snug text-[#0f172a]">
                                      {st.label}
                                    </div>
                                    {st.detail?.file && (
                                      <div className="mt-0.5 font-studio-mono text-[10px] text-[#94a3b8]">
                                        {st.detail.file}
                                      </div>
                                    )}
                                    {st.detail?.error && (
                                      <pre className="mt-1.5 max-h-36 overflow-auto rounded-lg bg-white/90 p-2 font-studio-mono text-[10.5px] leading-relaxed text-[#9f1239] whitespace-pre-wrap">
                                        {st.detail.error}
                                      </pre>
                                    )}
                                    {st.detail?.output && (
                                      <pre className="mt-1.5 max-h-36 overflow-auto rounded-lg bg-white/90 p-2 font-studio-mono text-[10.5px] leading-relaxed text-[#475569] whitespace-pre-wrap">
                                        {st.detail.output}
                                      </pre>
                                    )}
                                  </div>
                                </div>
                                {st.durationMs !== null && st.durationMs !== undefined && (
                                  <span className="font-studio-mono shrink-0 text-[10.5px] text-[#94a3b8] tabular-nums">
                                    {formatDuration(st.durationMs)}
                                  </span>
                                )}
                              </div>
                            </div>
                          );
                        })
                      ) : selectedCase.assertions.length > 0 ? (
                        selectedCase.assertions.map((a, idx) => (
                          <div
                            key={`${a.name}-${idx}`}
                            className={`rounded-xl border px-3.5 py-2.5 text-xs ${
                              a.status === 'fail'
                                ? 'border-[#fecdd3] bg-[#fff1f2]/45'
                                : 'border-[#f1f5f9] bg-[#fafbfc]/70'
                            }`}
                          >
                            <div className="flex items-start justify-between gap-2">
                              <div className="flex min-w-0 items-start gap-2">
                                {a.status === 'pass' ? (
                                  <CheckCircle2 className="mt-0.5 h-3.5 w-3.5 shrink-0 text-[#10b981]" />
                                ) : a.status === 'fail' ? (
                                  <XCircle className="mt-0.5 h-3.5 w-3.5 shrink-0 text-[#e11d48]" />
                                ) : (
                                  <span className="mt-1.5 h-2 w-2 shrink-0 rounded-full bg-[#cbd5e1]" />
                                )}
                                <div className="min-w-0">
                                  <div className="font-medium text-[#0f172a]">{a.name}</div>
                                  {a.message && (
                                    <pre className="mt-1.5 max-h-36 overflow-auto rounded-lg bg-white/90 p-2 font-studio-mono text-[10.5px] text-[#9f1239] whitespace-pre-wrap">
                                      {a.message}
                                    </pre>
                                  )}
                                </div>
                              </div>
                              <span className="font-studio-mono shrink-0 text-[10.5px] text-[#94a3b8] tabular-nums">
                                {formatDuration(a.durationMs)}
                              </span>
                            </div>
                          </div>
                        ))
                      ) : (
                        <div className="flex items-center justify-center gap-2 py-12 text-xs text-[#94a3b8]">
                          {selectedCase.status === 'running' ? (
                            <>
                              <Loader2 className="h-3.5 w-3.5 animate-spin text-[#3f76ff]" />
                              用例执行中，断言步骤将实时流式呈现…
                            </>
                          ) : (
                            '等待该用例开始执行'
                          )}
                        </div>
                      )}
                    </div>
                  </div>
                </div>
              ) : (
                <div className="flex items-center justify-center py-20 text-xs text-[#94a3b8]">
                  选择左侧任意 E2E 用例查看实时执行轨迹与断言
                </div>
              )}
            </section>
          </div>
        )}
      </div>
    </div>
  );
}
