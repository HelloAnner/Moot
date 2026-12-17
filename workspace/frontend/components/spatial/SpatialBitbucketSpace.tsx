'use client';

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  AlertTriangle,
  CheckCircle2,
  Copy,
  ExternalLink,
  FlaskConical,
  GitBranch,
  GitMerge,
  KeyRound,
  Loader2,
  Play,
  RefreshCw,
  RotateCcw,
  Settings2,
  X,
  XCircle,
} from 'lucide-react';
import { toast } from 'sonner';
import type {
  BitbucketPullRequest,
  BitbucketSyncData,
  EvalRunnerStatus,
  PrEvalCaseSummary,
  PrEvalRunSummary,
  SpatialFlowNode,
  TaskMemo,
} from '@/lib/moot-studio-types';
import { getStoredAuthToken, studioApi } from '@/lib/moot-studio-api';
import { copyTextSafely } from '@/lib/copy-text';
import { useStageViewport } from './useStageViewport';

interface SpatialBitbucketSpaceProps {
  slug: string;
  node: SpatialFlowNode | null;
  syncData?: BitbucketSyncData | null;
  tasks: TaskMemo[];
  working: boolean;
  recentlyUpdated: boolean;
  fitSignal?: number;
  onViewportModifiedChange?: (modified: boolean) => void;
  onEnterTask: (taskId: string) => void;
  onEnterEval: (prId: string, runId?: string) => void;
  onRefreshed: () => void;
}

type PrFilterTab = 'ACTIVE' | 'ALL';

const PR_W = 296;
const EVAL_W = 276;
const NODE_H = 88;
const PIPE_W = 124;
const ROW_GAP = 26;

function isEvalRunning(status?: string): boolean {
  return status === 'queued' || status === 'merging' || status === 'preparing' || status === 'running';
}

function formatDuration(ms?: number | null): string {
  if (ms === null || ms === undefined || ms <= 0) return '';
  if (ms < 1000) return `${Math.round(ms)}ms`;
  const sec = ms / 1000;
  return sec < 60 ? `${sec.toFixed(1)}s` : `${Math.floor(sec / 60)}m${Math.round(sec % 60)}s`;
}

function shortName(name: string): string {
  const t = (name || '').trim();
  const parts = t.split('-');
  if (parts.length === 2 && parts[1].trim()) return parts[1].trim();
  return t.split(/[（(]/)[0].trim() || t;
}

export function SpatialBitbucketSpace({
  slug,
  node,
  syncData,
  working,
  fitSignal = 0,
  onViewportModifiedChange,
  onEnterEval,
  onRefreshed,
}: SpatialBitbucketSpaceProps) {
  const containerRef = useRef<HTMLDivElement>(null);
  const nodeCfg = node?.config || {};
  const initialRepoInput = [nodeCfg.projectKey, nodeCfg.repoSlug].filter(Boolean).join('/');

  const [prFilter, setPrFilter] = useState<PrFilterTab>('ACTIVE');
  const [showAllRows, setShowAllRows] = useState(false);
  const [syncing, setSyncing] = useState(false);
  const [configOpen, setConfigOpen] = useState(!nodeCfg.projectKey || !nodeCfg.repoSlug);
  const [saving, setSaving] = useState(false);
  const [hoveredPrId, setHoveredPrId] = useState<string | null>(null);

  // Config modal state
  const [repoInput, setRepoInput] = useState(initialRepoInput);
  const [baseUrl, setBaseUrl] = useState(nodeCfg.baseUrl || '');
  const [tokenInput, setTokenInput] = useState('');
  const [autoEvalOnPrChange, setAutoEvalOnPrChange] = useState(Boolean(nodeCfg.autoEvalOnPrChange));
  const [enableBuildStatus, setEnableBuildStatus] = useState(Boolean(nodeCfg.enableBitbucketBuildStatus));

  // Live Eval Gate state
  const [runnerStatus, setRunnerStatus] = useState<EvalRunnerStatus | null>(null);
  const [evalByPr, setEvalByPr] = useState<Record<string, PrEvalRunSummary>>({});
  const [launchingPrIds, setLaunchingPrIds] = useState<Set<string>>(new Set());

  useEffect(() => {
    const cfg = node?.config || {};
    setRepoInput([cfg.projectKey, cfg.repoSlug].filter(Boolean).join('/'));
    setBaseUrl(cfg.baseUrl || '');
    setAutoEvalOnPrChange(Boolean(cfg.autoEvalOnPrChange));
    setEnableBuildStatus(Boolean(cfg.enableBitbucketBuildStatus));
    setTokenInput('');
  }, [
    node?.id,
    node?.config?.projectKey,
    node?.config?.repoSlug,
    node?.config?.baseUrl,
    node?.config?.autoEvalOnPrChange,
    node?.config?.enableBitbucketBuildStatus,
  ]);

  const loadEvalOverview = useCallback(async () => {
    if (!node?.id) return;
    try {
      const res = await studioApi.listNodeEvalRuns(slug, node.id);
      setRunnerStatus(res.runnerStatus);
      setEvalByPr(res.latestByPr || {});
    } catch {
      // ignore
    }
  }, [slug, node?.id]);

  useEffect(() => {
    void loadEvalOverview();
  }, [loadEvalOverview]);

  // Real-time SSE updates for every PR's paired Eval Gate node
  useEffect(() => {
    if (!node?.id) return;
    const token = getStoredAuthToken();
    const sseUrl = `/v1/events/stream?slug=${encodeURIComponent(slug)}${
      token ? `&token=${encodeURIComponent(token)}` : ''
    }`;
    const es = new EventSource(sseUrl, { withCredentials: true });

    es.addEventListener('eval_run_updated', (ev) => {
      try {
        const data = JSON.parse((ev as MessageEvent).data);
        if (data.slug !== slug || data.nodeId !== node.id || !data.run) return;
        const incoming: PrEvalRunSummary = data.run;
        setEvalByPr((prev) => ({ ...prev, [incoming.prId]: incoming }));
      } catch {
        // ignore
      }
    });

    es.addEventListener('eval_case_updated', (ev) => {
      try {
        const data = JSON.parse((ev as MessageEvent).data);
        if (data.slug !== slug || data.nodeId !== node.id || !data.caseItem) return;
        const item: PrEvalCaseSummary = data.caseItem;
        setEvalByPr((prev) => {
          const cur = prev[data.prId];
          if (!cur || cur.id !== data.runId) return prev;
          const idx = cur.cases.findIndex((c) => c.caseId === item.caseId);
          const nextCases =
            idx >= 0
              ? cur.cases.map((c, i) => (i === idx ? item : c))
              : [...cur.cases, item].sort((a, b) => a.ord - b.ord);
          return {
            ...prev,
            [data.prId]: { ...cur, cases: nextCases, summary: data.summary || cur.summary },
          };
        });
      } catch {
        // ignore
      }
    });

    return () => es.close();
  }, [slug, node?.id]);

  const prs = syncData?.pullRequests || [];
  const status = syncData?.status || 'awaiting_config';

  const orderedPrs = useMemo(() => {
    const rank = (st: string) => {
      const u = String(st || '').toUpperCase();
      if (u === 'OPEN') return 0;
      if (u === 'MERGED') return 1;
      return 2;
    };
    const sorted = [...prs].sort((a, b) => rank(a.state) - rank(b.state));
    if (prFilter === 'ACTIVE') {
      const nonDeclined = sorted.filter((p) => String(p.state).toUpperCase() !== 'DECLINED');
      return nonDeclined.length > 0 ? nonDeclined : sorted;
    }
    return sorted;
  }, [prs, prFilter]);

  const visiblePrs = useMemo(
    () => (showAllRows ? orderedPrs.slice(0, 14) : orderedPrs.slice(0, 5)),
    [orderedPrs, showAllRows]
  );

  // Spatial layout coordinates for the 1-to-1 PR Node -> Eval Gate Node pairs
  const stageW = PR_W + PIPE_W + EVAL_W;
  const stageH = Math.max(
    NODE_H,
    visiblePrs.length * NODE_H + Math.max(0, visiblePrs.length - 1) * ROW_GAP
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
    () => ({
      minX: 0,
      minY: 0,
      contentW: stageW,
      contentH: stageH,
      padX: 140,
      padTop: 132,
      padBottom: 148,
      minScale: 0.48,
      maxScale: 1.05,
    }),
    [visiblePrs.length, stageW, stageH],
    fitSignal,
    onViewportModifiedChange
  );

  if (!node) {
    return (
      <div className="spatial-universe flex h-full items-center justify-center text-xs text-[#94a3b8]">
        未找到代码交付节点
      </div>
    );
  }

  const repoDisplay = (syncData?.repoDisplay || initialRepoInput || '未绑定仓库').replace(
    /\s*\/\s*/g,
    ' / '
  );
  const browseUrl = syncData?.browseUrl || syncData?.repo?.browseUrl;
  const webhookUrl =
    typeof window !== 'undefined'
      ? `${window.location.origin}/v1/webhooks/bitbucket/${encodeURIComponent(slug)}/${encodeURIComponent(node.id)}`
      : `/v1/webhooks/bitbucket/${slug}/${node.id}`;

  const handleSync = async () => {
    setSyncing(true);
    try {
      const res = await studioApi.syncConnector(slug, node.id);
      onRefreshed();
      void loadEvalOverview();
      if (res.data?.status === 'error') {
        toast.error(res.data.message || '同步异常');
      } else {
        toast.success('已同步最新 PR');
      }
    } catch (err: any) {
      toast.error(err?.message || '同步失败');
    } finally {
      setSyncing(false);
    }
  };

  const handleSaveConfig = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!repoInput.trim()) {
      toast.error('请填写 PROJECT/repo 或完整仓库链接');
      return;
    }
    setSaving(true);
    try {
      const res = await studioApi.updateConnectorConfig(slug, node.id, {
        config: {
          repoUrl: repoInput.trim(),
          baseUrl: baseUrl.trim(),
          autoEvalOnPrChange,
          enableBitbucketBuildStatus: enableBuildStatus,
          ...(tokenInput.trim() ? { token: tokenInput.trim() } : {}),
        },
      });
      setTokenInput('');
      onRefreshed();
      if (res.data?.status === 'connected') {
        setConfigOpen(false);
        toast.success('仓库与门禁策略已保存');
      } else if (res.data?.status === 'error') {
        toast.error(res.data.message || '连接异常');
      }
    } catch (err: any) {
      toast.error(err?.message || '保存失败');
    } finally {
      setSaving(false);
    }
  };

  const handleTriggerEval = async (e: React.MouseEvent, pr: BitbucketPullRequest) => {
    e.stopPropagation();
    setLaunchingPrIds((prev) => new Set([...prev, pr.id]));
    try {
      const res = await studioApi.triggerPrEvalRun(slug, node.id, pr.id, { tierMode: 'diff' });
      setEvalByPr((prev) => ({ ...prev, [pr.id]: res.run }));
      setRunnerStatus(res.runnerStatus);
      toast.success(`PR #${pr.id} 已进入合并态 E2E 流水线`);
    } catch (err: any) {
      toast.error(err?.message || `触发 PR #${pr.id} 评测失败`);
    } finally {
      setLaunchingPrIds((prev) => {
        const next = new Set(prev);
        next.delete(pr.id);
        return next;
      });
    }
  };

  return (
    <div
      ref={containerRef}
      onMouseDown={(e) => handleStageMouseDown(e)}
      onMouseMove={handleStageMouseMove}
      onMouseUp={handleStageMouseUp}
      onMouseLeave={handleStageMouseUp}
      className={`spatial-universe relative h-full w-full overflow-hidden select-none ${
        dragging ? 'cursor-grabbing' : 'cursor-grab'
      }`}
    >
      {/* Sub-Header Whisper-Minimal Floating Control Pill (cleanly below global space switcher!) */}
      <div
        data-spatial-interactive="true"
        className="pointer-events-auto fixed left-1/2 top-[62px] z-20 flex -translate-x-1/2 items-center gap-2 rounded-full border border-[#e2e8f0]/90 bg-white/90 px-3.5 py-1.5 shadow-sm backdrop-blur-xl"
      >
        <span className="inline-flex items-center gap-1.5 text-xs font-medium text-[#0f172a]">
          <GitBranch className="h-3.5 w-3.5 text-[#64748b]" />
          <span className="font-studio-mono">{repoDisplay}</span>
        </span>

        <span className="h-3 w-px bg-[#e2e8f0]" />

        <span
          title={runnerStatus?.online ? 'Eval Runner 在线' : 'Eval Runner 待机'}
          className="inline-flex items-center gap-1.5 text-[11px] text-[#64748b]"
        >
          <span
            className={`h-2 w-2 rounded-full ${
              runnerStatus?.online
                ? 'bg-[#10b981] shadow-[0_0_8px_rgba(16,185,129,0.65)]'
                : 'bg-[#cbd5e1]'
            }`}
          />
          <span>{runnerStatus?.online ? 'Runner' : '待机'}</span>
        </span>

        <span className="h-3 w-px bg-[#e2e8f0]" />

        <div className="flex items-center gap-0.5 rounded-full bg-[#f1f5f9] p-0.5 text-[10.5px]">
          <button
            type="button"
            onClick={() => {
              setPrFilter('ACTIVE');
              setShowAllRows(false);
            }}
            className={`rounded-full px-2 py-0.5 font-medium transition ${
              prFilter === 'ACTIVE' ? 'bg-white text-[#0f172a] shadow-2xs' : 'text-[#64748b]'
            }`}
          >
            活跃
          </button>
          <button
            type="button"
            onClick={() => setPrFilter('ALL')}
            className={`rounded-full px-2 py-0.5 font-medium transition ${
              prFilter === 'ALL' ? 'bg-white text-[#0f172a] shadow-2xs' : 'text-[#64748b]'
            }`}
          >
            全部 {prs.length}
          </button>
        </div>

        <button
          type="button"
          disabled={syncing}
          onClick={() => void handleSync()}
          title="同步 Bitbucket PR"
          className="flex h-6 w-6 items-center justify-center rounded-full text-[#475569] transition hover:bg-[#f1f5f9] hover:text-[#0f172a] disabled:opacity-40"
        >
          <RefreshCw className={`h-3.5 w-3.5 ${syncing ? 'animate-spin' : ''}`} />
        </button>

        <button
          type="button"
          onClick={() => setConfigOpen(true)}
          title="仓库与门禁配置"
          className={`flex h-6 w-6 items-center justify-center rounded-full transition ${
            configOpen
              ? 'bg-[#0f172a] text-white'
              : 'text-[#475569] hover:bg-[#f1f5f9] hover:text-[#0f172a]'
          }`}
        >
          <Settings2 className="h-3.5 w-3.5" />
        </button>

        {browseUrl && (
          <a
            href={browseUrl}
            target="_blank"
            rel="noreferrer"
            title="在 Bitbucket 打开仓库"
            className="flex h-6 w-6 items-center justify-center rounded-full text-[#94a3b8] transition hover:bg-[#f1f5f9] hover:text-[#0f172a]"
          >
            <ExternalLink className="h-3 w-3" />
          </a>
        )}
      </div>

      {/* Pure Spatial Node Canvas Stage */}
      {visiblePrs.length === 0 ? (
        <div className="flex h-full flex-col items-center justify-center gap-3 text-center">
          <div className="flex h-12 w-12 items-center justify-center rounded-2xl border border-[#e2e8f0] bg-white text-[#64748b] shadow-sm">
            <GitBranch className="h-5 w-5" />
          </div>
          <div className="text-xs text-[#64748b]">
            {status === 'error'
              ? syncData?.message || '仓库连接异常'
              : '绑定仓库后呈现 PR 节点与自动化测试门禁'}
          </div>
          <button
            type="button"
            data-spatial-interactive="true"
            onClick={() => setConfigOpen(true)}
            className="rounded-full bg-[#0f172a] px-4 py-1.5 text-xs font-medium text-white"
          >
            绑定仓库
          </button>
        </div>
      ) : (
        <div
          style={{
            transform: `translate(${pan.x}px, ${pan.y}px) scale(${zoom})`,
            transformOrigin: '0 0',
            width: stageW,
            height: stageH,
            transition: dragging ? 'none' : 'transform 220ms cubic-bezier(0.22, 1, 0.36, 1)',
          }}
          className="relative"
        >
          {/* Column Ghost Labels — Pure Spatial Orientation */}
          <div
            className="pointer-events-none absolute -top-9 left-0 flex items-center gap-2 text-[11px] font-medium tracking-wide text-[#94a3b8]"
            style={{ width: PR_W }}
          >
            <span className="h-1.5 w-1.5 rounded-full bg-[#0891b2]/60" />
            <span>PULL REQUEST</span>
          </div>
          <div
            className="pointer-events-none absolute -top-9 flex items-center gap-2 text-[11px] font-medium tracking-wide text-[#94a3b8]"
            style={{ left: PR_W + PIPE_W, width: EVAL_W }}
          >
            <span className="h-1.5 w-1.5 rounded-full bg-[#3f76ff]/70" />
            <span>AUTOMATED E2E GATE</span>
          </div>

          {/* SVG Luminous Bezier Pipes Connecting Each PR Node to Its 1-to-1 Eval Node */}
          <svg
            width={stageW}
            height={stageH}
            className="pointer-events-none absolute inset-0 overflow-visible"
          >
            <defs>
              <filter id="moot-eval-glow" x="-30%" y="-30%" width="160%" height="160%">
                <feGaussianBlur stdDeviation="2.5" result="blur" />
                <feMerge>
                  <feMergeNode in="blur" />
                  <feMergeNode in="SourceGraphic" />
                </feMerge>
              </filter>
            </defs>

            {visiblePrs.map((pr, idx) => {
              const evalRun = evalByPr[pr.id];
              const active = isEvalRunning(evalRun?.status);
              const hovered = hoveredPrId === pr.id;
              const cy = idx * (NODE_H + ROW_GAP) + NODE_H / 2;
              const x1 = PR_W + 2;
              const x2 = PR_W + PIPE_W - 2;
              const d = `M ${x1} ${cy} C ${x1 + 44} ${cy}, ${x2 - 44} ${cy}, ${x2} ${cy}`;

              const stroke = active
                ? '#3f76ff'
                : evalRun?.status === 'passed'
                ? '#10b981'
                : evalRun?.status === 'failed' || evalRun?.status === 'error'
                ? '#e11d48'
                : evalRun?.status === 'conflict'
                ? '#f59e0b'
                : hovered
                ? '#94a3b8'
                : '#d8dee9';

              return (
                <g key={pr.id}>
                  <path
                    d={d}
                    fill="none"
                    stroke={stroke}
                    strokeWidth={active || hovered ? 2 : 1.4}
                    strokeOpacity={active || hovered || evalRun ? 0.82 : 0.65}
                    strokeDasharray={active ? '6 5' : evalRun ? undefined : '4 4'}
                    filter={active ? 'url(#moot-eval-glow)' : undefined}
                  />
                  {/* Anchor Port Dots */}
                  <circle cx={x1} cy={cy} r="2.8" fill="#ffffff" stroke={stroke} strokeWidth="1.6" />
                  <circle cx={x2} cy={cy} r="2.8" fill={stroke} />

                  {/* Flowing Energy Particle while Running */}
                  {active && (
                    <circle r="3.4" fill="#3f76ff" filter="url(#moot-eval-glow)">
                      <animateMotion dur="1.35s" repeatCount="indefinite" path={d} />
                    </circle>
                  )}
                </g>
              );
            })}
          </svg>

          {/* Paired Floating Nodes */}
          {visiblePrs.map((pr, idx) => {
            const top = idx * (NODE_H + ROW_GAP);
            const evalRun = evalByPr[pr.id] || null;
            const evalActive = isEvalRunning(evalRun?.status);
            const launching = launchingPrIds.has(pr.id);
            const cases = evalRun?.cases || [];
            const total = evalRun?.summary?.total ?? cases.length;
            const passed =
              evalRun?.summary?.passed ?? cases.filter((c) => c.status === 'passed').length;
            const failed =
              evalRun?.summary?.failed ?? cases.filter((c) => c.status === 'failed').length;
            const prState = String(pr.state || 'OPEN').toUpperCase();
            const isHovered = hoveredPrId === pr.id;

            const evalGlowShadow = evalActive
              ? '0 8px 30px -6px rgba(63, 118, 255, 0.24)'
              : evalRun?.status === 'passed'
              ? '0 8px 26px -8px rgba(16, 185, 129, 0.20)'
              : evalRun?.status === 'failed' || evalRun?.status === 'error'
              ? '0 8px 26px -6px rgba(225, 29, 72, 0.22)'
              : undefined;

            return (
              <React.Fragment key={pr.id}>
                {/* LEFT: Minimal Floating PR Node */}
                <div
                  data-spatial-interactive="true"
                  data-testid={`pr-node-${pr.id}`}
                  onMouseEnter={() => setHoveredPrId(pr.id)}
                  onMouseLeave={() => setHoveredPrId(null)}
                  onClick={() => onEnterEval(pr.id, evalRun?.id)}
                  style={{ left: 0, top, width: PR_W, height: NODE_H }}
                  className={`spatial-card-swan group absolute flex cursor-pointer flex-col justify-between rounded-2xl px-4 py-3.5 transition-all duration-200 ${
                    isHovered ? '-translate-y-0.5 border-[#cbd5e1]' : ''
                  }`}
                >
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex min-w-0 items-center gap-2">
                      <span
                        className={`h-2 w-2 shrink-0 rounded-full ${
                          prState === 'OPEN'
                            ? 'bg-[#06b6d4] shadow-[0_0_8px_rgba(6,182,212,0.6)]'
                            : prState === 'MERGED'
                            ? 'bg-[#8b5cf6]'
                            : 'bg-[#cbd5e1]'
                        }`}
                      />
                      <span className="font-studio-mono shrink-0 text-[11px] font-semibold text-[#64748b]">
                        #{pr.id}
                      </span>
                      <span
                        title={pr.title}
                        className="truncate text-[13px] font-semibold text-[#0f172a]"
                      >
                        {pr.title}
                      </span>
                    </div>

                    {pr.url && (
                      <a
                        href={pr.url}
                        target="_blank"
                        rel="noreferrer"
                        onClick={(e) => e.stopPropagation()}
                        title="在 Bitbucket 打开 PR"
                        className="shrink-0 rounded-md p-1 text-[#cbd5e1] opacity-0 transition group-hover:opacity-100 hover:bg-[#f1f5f9] hover:text-[#0f172a]"
                      >
                        <ExternalLink className="h-3 w-3" />
                      </a>
                    )}
                  </div>

                  <div className="flex items-center justify-between gap-2 text-[10.5px] text-[#94a3b8]">
                    <span className="font-studio-mono truncate">
                      {pr.sourceBranch} → {pr.targetBranch}
                    </span>
                    <span className="shrink-0">{shortName(pr.author)}</span>
                  </div>
                </div>

                {/* RIGHT: 1-to-1 Paired Automated E2E Test Gate Node */}
                <div
                  role="button"
                  tabIndex={0}
                  data-spatial-interactive="true"
                  data-testid={`eval-gate-node-${pr.id}`}
                  onMouseEnter={() => setHoveredPrId(pr.id)}
                  onMouseLeave={() => setHoveredPrId(null)}
                  onClick={() => onEnterEval(pr.id, evalRun?.id)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' || e.key === ' ') {
                      e.preventDefault();
                      onEnterEval(pr.id, evalRun?.id);
                    }
                  }}
                  style={{
                    left: PR_W + PIPE_W,
                    top,
                    width: EVAL_W,
                    height: NODE_H,
                    boxShadow: evalGlowShadow,
                  }}
                  className={`spatial-card-swan group absolute flex cursor-pointer flex-col justify-between rounded-2xl px-4 py-3.5 transition-all duration-200 ${
                    evalActive
                      ? 'spatial-node-working border-[#3f76ff]/50'
                      : evalRun?.status === 'passed'
                      ? 'border-[#10b981]/45'
                      : evalRun?.status === 'failed' || evalRun?.status === 'error'
                      ? 'border-[#e11d48]/50'
                      : evalRun?.status === 'conflict'
                      ? 'border-[#f59e0b]/50'
                      : isHovered
                      ? '-translate-y-0.5 border-[#3f76ff]/40'
                      : ''
                  }`}
                >
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex min-w-0 items-center gap-2.5">
                      <span
                        className={`flex h-7 w-7 shrink-0 items-center justify-center rounded-xl ${
                          evalActive
                            ? 'bg-[#eff6ff] text-[#2563eb]'
                            : evalRun?.status === 'passed'
                            ? 'bg-[#ecfdf5] text-[#059669]'
                            : evalRun?.status === 'failed' || evalRun?.status === 'error'
                            ? 'bg-[#fff1f2] text-[#e11d48]'
                            : evalRun?.status === 'conflict'
                            ? 'bg-[#fffbeb] text-[#d97706]'
                            : 'bg-[#f8fafc] text-[#64748b]'
                        }`}
                      >
                        {evalActive ? (
                          <Loader2 className="h-3.5 w-3.5 animate-spin" />
                        ) : evalRun?.status === 'passed' ? (
                          <CheckCircle2 className="h-3.5 w-3.5" />
                        ) : evalRun?.status === 'failed' || evalRun?.status === 'error' ? (
                          <XCircle className="h-3.5 w-3.5" />
                        ) : evalRun?.status === 'conflict' ? (
                          <AlertTriangle className="h-3.5 w-3.5" />
                        ) : (
                          <FlaskConical className="h-3.5 w-3.5" />
                        )}
                      </span>

                      <div className="min-w-0">
                        <div className="flex items-center gap-1.5">
                          <span className="text-[12.5px] font-semibold text-[#0f172a]">
                            {evalActive
                              ? total > 0
                                ? `运行中 ${passed + failed}/${total}`
                                : '合并态准备'
                              : evalRun?.status === 'passed'
                              ? `通过 ${passed}/${total}`
                              : evalRun?.status === 'failed'
                              ? `拦截 ${failed} 失败`
                              : evalRun?.status === 'conflict'
                              ? '合并冲突'
                              : evalRun?.status === 'error'
                              ? '执行异常'
                              : '自动化评测'}
                          </span>
                          {evalRun?.summary?.durationMs ? (
                            <span className="font-studio-mono text-[10px] text-[#94a3b8] tabular-nums">
                              {formatDuration(evalRun.summary.durationMs)}
                            </span>
                          ) : null}
                        </div>
                      </div>
                    </div>

                    <button
                      type="button"
                      disabled={launching || evalActive}
                      data-testid={`btn-run-eval-${pr.id}`}
                      onClick={(e) => void handleTriggerEval(e, pr)}
                      title={evalRun ? '重跑合并态 E2E' : '启动合并态 E2E'}
                      className={`flex h-7 w-7 shrink-0 items-center justify-center rounded-full border transition ${
                        evalActive
                          ? 'border-[#dbeafe] bg-[#eff6ff] text-[#2563eb]'
                          : 'border-[#e2e8f0] bg-white text-[#475569] hover:border-[#0f172a] hover:bg-[#0f172a] hover:text-white'
                      } disabled:opacity-50`}
                    >
                      {launching || evalActive ? (
                        <Loader2 className="h-3 w-3 animate-spin" />
                      ) : evalRun ? (
                        <RotateCcw className="h-3 w-3" />
                      ) : (
                        <Play className="h-3 w-3 fill-current" />
                      )}
                    </button>
                  </div>

                  {/* Pure Visual Micro-Pulse Array (One Dot per DAG Case Node!) */}
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex items-center gap-1 overflow-hidden">
                      {cases.length > 0 ? (
                        cases.slice(0, 22).map((c) => (
                          <span
                            key={c.caseId}
                            title={`${c.caseId} ${c.title}`}
                            className={`h-2 w-2 shrink-0 rounded-full transition-all duration-300 ${
                              c.status === 'passed'
                                ? 'bg-[#10b981]'
                                : c.status === 'failed'
                                ? 'bg-[#e11d48] shadow-[0_0_6px_rgba(225,29,72,0.7)]'
                                : c.status === 'running'
                                ? 'scale-125 bg-[#3f76ff] shadow-[0_0_8px_rgba(63,118,255,0.85)] animate-pulse'
                                : c.status === 'skipped'
                                ? 'bg-[#cbd5e1]/60'
                                : 'bg-[#e2e8f0]'
                            }`}
                          />
                        ))
                      ) : (
                        <div className="flex items-center gap-1.5">
                          <span className="h-1.5 w-1.5 rounded-full bg-[#e2e8f0]" />
                          <span className="h-1.5 w-1.5 rounded-full bg-[#e2e8f0]" />
                          <span className="h-1.5 w-1.5 rounded-full bg-[#e2e8f0]" />
                          <span className="h-1.5 w-1.5 rounded-full bg-[#e2e8f0]" />
                        </div>
                      )}
                    </div>
                    {evalRun?.mergeCommit && (
                      <span className="inline-flex shrink-0 items-center gap-0.5 font-studio-mono text-[9.5px] text-[#94a3b8]">
                        <GitMerge className="h-2.5 w-2.5" />
                        {evalRun.mergeCommit.slice(0, 6)}
                      </span>
                    )}
                  </div>
                </div>
              </React.Fragment>
            );
          })}

          {/* Subtle Expand Pill Below Stage if More PRs Exist */}
          {orderedPrs.length > 5 && (
            <div
              data-spatial-interactive="true"
              style={{ top: stageH + 22, left: stageW / 2 }}
              className="absolute -translate-x-1/2"
            >
              <button
                type="button"
                onClick={() => setShowAllRows((v) => !v)}
                className="rounded-full border border-[#e2e8f0] bg-white/90 px-3.5 py-1 text-[11px] font-medium text-[#64748b] shadow-2xs backdrop-blur transition hover:border-[#94a3b8] hover:text-[#0f172a]"
              >
                {showAllRows ? '收起历史 PR' : `展开更多 (${orderedPrs.length})`}
              </button>
            </div>
          )}
        </div>
      )}

      {/* Clean Floating Config Modal (Hidden by default — Zero Canvas Clutter!) */}
      {configOpen && (
        <div
          data-spatial-interactive="true"
          className="fixed inset-0 z-50 flex items-center justify-center bg-[#0f172a]/20 p-4 backdrop-blur-xs"
          onClick={() => setConfigOpen(false)}
        >
          <form
            onSubmit={(e) => void handleSaveConfig(e)}
            onClick={(e) => e.stopPropagation()}
            className="spatial-card-swan w-full max-w-[520px] space-y-4 rounded-2xl p-6 shadow-2xl"
          >
            <div className="flex items-center justify-between">
              <h2 className="text-sm font-semibold text-[#0f172a]">仓库绑定与 PR 拦截策略</h2>
              <button
                type="button"
                onClick={() => setConfigOpen(false)}
                className="rounded-full p-1 text-[#94a3b8] hover:bg-[#f1f5f9] hover:text-[#0f172a]"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            {status === 'error' && syncData?.message && (
              <div className="flex items-start gap-2 rounded-xl border-l-2 border-[#e11d48] bg-[#fff1f2]/60 px-3.5 py-2.5 text-xs text-[#9f1239]">
                <AlertCircle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                <span>{syncData.message}</span>
              </div>
            )}

            <div className="space-y-3">
              <label className="block space-y-1 text-xs">
                <span className="font-medium text-[#334155]">仓库路径（PROJECT/repo 或完整链接）</span>
                <input
                  type="text"
                  value={repoInput}
                  onChange={(e) => setRepoInput(e.target.value)}
                  placeholder="FX/fx-agent"
                  className="font-studio-mono w-full rounded-xl border border-[#e2e8f0] bg-[#fafbfc] px-3 py-2 text-xs text-[#0f172a] focus:border-[#0f172a] focus:bg-white focus:outline-none"
                />
              </label>

              <div className="grid grid-cols-2 gap-3">
                <label className="block space-y-1 text-xs">
                  <span className="font-medium text-[#334155]">服务地址（留空用服务端默认）</span>
                  <input
                    type="text"
                    value={baseUrl}
                    onChange={(e) => setBaseUrl(e.target.value)}
                    placeholder={nodeCfg.serverDefaultBaseUrlHint || 'https://code.fineres.com'}
                    className="font-studio-mono w-full rounded-xl border border-[#e2e8f0] bg-[#fafbfc] px-3 py-2 text-xs text-[#0f172a] focus:border-[#0f172a] focus:bg-white focus:outline-none"
                  />
                </label>

                <label className="block space-y-1 text-xs">
                  <span className="inline-flex items-center gap-1 font-medium text-[#334155]">
                    <KeyRound className="h-3 w-3" />
                    Access Token（可选）
                  </span>
                  <input
                    type="password"
                    value={tokenInput}
                    onChange={(e) => setTokenInput(e.target.value)}
                    placeholder={nodeCfg.usingServerToken ? '已使用服务端 Token' : '留空保持不变'}
                    className="font-studio-mono w-full rounded-xl border border-[#e2e8f0] bg-[#fafbfc] px-3 py-2 text-xs text-[#0f172a] focus:border-[#0f172a] focus:bg-white focus:outline-none"
                  />
                </label>
              </div>

              <div className="space-y-2 rounded-xl border border-[#eef2f6] bg-[#fafbfc] p-3.5 text-xs">
                <label className="flex cursor-pointer items-center gap-2">
                  <input
                    type="checkbox"
                    checked={autoEvalOnPrChange}
                    onChange={(e) => setAutoEvalOnPrChange(e.target.checked)}
                  />
                  <span className="font-medium text-[#0f172a]">同步时自动拦截变更 PR 并运行 E2E</span>
                </label>
                <label className="flex cursor-pointer items-center gap-2">
                  <input
                    type="checkbox"
                    checked={enableBuildStatus}
                    onChange={(e) => setEnableBuildStatus(e.target.checked)}
                  />
                  <span className="font-medium text-[#0f172a]">完成后回写 Bitbucket Build Status 灯号</span>
                </label>
                <div className="flex items-center justify-between gap-2 pt-1">
                  <span className="font-studio-mono truncate text-[10.5px] text-[#64748b]">
                    Webhook: {webhookUrl}
                  </span>
                  <button
                    type="button"
                    onClick={async () => {
                      await copyTextSafely(webhookUrl);
                      toast.success('已复制 Webhook 地址');
                    }}
                    className="inline-flex shrink-0 items-center gap-1 rounded-full border border-[#e2e8f0] bg-white px-2.5 py-0.5 text-[10.5px] font-medium text-[#475569] hover:text-[#0f172a]"
                  >
                    <Copy className="h-3 w-3" />
                    复制
                  </button>
                </div>
              </div>
            </div>

            <div className="flex justify-end gap-2 pt-1">
              <button
                type="button"
                onClick={() => setConfigOpen(false)}
                className="rounded-full px-3.5 py-1.5 text-xs text-[#64748b] hover:bg-[#f1f5f9]"
              >
                取消
              </button>
              <button
                type="submit"
                disabled={saving}
                className="inline-flex items-center gap-1.5 rounded-full bg-[#0f172a] px-4 py-1.5 text-xs font-medium text-white hover:bg-[#1e293b] disabled:opacity-45"
              >
                {saving && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
                保存并同步
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
}
