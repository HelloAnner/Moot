'use client';

import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  AlertCircle,
  AlertTriangle,
  ArrowUpRight,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Clock,
  Copy,
  ExternalLink,
  FlaskConical,
  GitBranch,
  GitCommitHorizontal,
  GitMerge,
  GitPullRequest,
  KeyRound,
  Loader2,
  MessageSquare,
  Play,
  RefreshCw,
  RotateCcw,
  Settings2,
  ShieldCheck,
  XCircle,
} from 'lucide-react';
import { toast } from 'sonner';
import type {
  BitbucketPullRequest,
  BitbucketReviewer,
  BitbucketSyncData,
  EvalRunnerStatus,
  PrEvalCaseSummary,
  PrEvalRunSummary,
  SpatialFlowNode,
  TaskMemo,
} from '@/lib/moot-studio-types';
import { getStoredAuthToken, studioApi } from '@/lib/moot-studio-api';
import { copyTextSafely } from '@/lib/copy-text';
import { PlaneStatusIcon } from '../studio/PlaneStatusIcon';

interface SpatialBitbucketSpaceProps {
  slug: string;
  node: SpatialFlowNode | null;
  syncData?: BitbucketSyncData | null;
  tasks: TaskMemo[];
  working: boolean;
  recentlyUpdated: boolean;
  onEnterTask: (taskId: string) => void;
  onEnterEval: (prId: string, runId?: string) => void;
  onRefreshed: () => void;
}

type PrFilterTab = 'ALL' | 'OPEN' | 'MERGED' | 'DECLINED';
type DeliverySectionTab = 'pipeline' | 'activity';

function formatRelativeTime(iso?: string): string {
  if (!iso) return '';
  const ts = Date.parse(iso);
  if (Number.isNaN(ts)) return '';
  const diffSec = Math.max(0, Math.floor((Date.now() - ts) / 1000));
  if (diffSec < 60) return '刚刚';
  const diffMin = Math.floor(diffSec / 60);
  if (diffMin < 60) return `${diffMin} 分钟前`;
  const diffHr = Math.floor(diffMin / 60);
  if (diffHr < 24) return `${diffHr} 小时前`;
  const diffDay = Math.floor(diffHr / 24);
  if (diffDay < 30) return `${diffDay} 天前`;
  const d = new Date(ts);
  return `${d.getMonth() + 1}/${d.getDate()}`;
}

function formatDuration(ms?: number | null): string {
  if (ms === null || ms === undefined || ms <= 0) return '';
  if (ms < 1000) return `${Math.round(ms)}ms`;
  const sec = ms / 1000;
  if (sec < 60) return `${sec.toFixed(1)}s`;
  const min = Math.floor(sec / 60);
  const rem = Math.round(sec % 60);
  return `${min}m${rem}s`;
}

function shortPersonName(name: string): string {
  const trimmed = (name || '').trim();
  if (!trimmed) return '未知';
  const hyphenParts = trimmed.split('-');
  if (hyphenParts.length === 2 && hyphenParts[1].trim()) {
    return hyphenParts[1].trim();
  }
  return trimmed.split(/[（(]/)[0].trim() || trimmed;
}

function formatRepoTitle(display?: string): string {
  if (!display) return '未绑定仓库';
  return display.replace(/\s*\/\s*/g, ' / ').trim();
}

function previewInputHint(input: string, baseUrl: string, serverHostHint?: string): string | null {
  const raw = input.trim();
  if (!raw) return null;
  if (/^ssh:\/\//i.test(raw)) {
    return '已识别 SSH Clone 地址 · 将自动按自建 Server REST API 1.0 拉取';
  }
  if (/^https?:\/\/[^/]*bitbucket\.org\//i.test(raw)) {
    return '已识别 Bitbucket Cloud 地址 · 将使用 Cloud API 2.0';
  }
  if (/^https?:\/\//i.test(raw)) {
    return '已识别完整自建 Bitbucket 地址 · 自动解析服务域名与仓库路径';
  }
  if (raw.includes('/')) {
    if (baseUrl.trim()) return `简写路径 · 将请求 ${baseUrl.trim()}`;
    if (serverHostHint) return `简写路径 · 将使用服务端默认地址（${serverHostHint}）`;
    return '简写路径 · 未填服务地址时默认请求 Bitbucket Cloud';
  }
  return null;
}

function isEvalRunning(status?: string): boolean {
  return status === 'queued' || status === 'merging' || status === 'preparing' || status === 'running';
}

export function SpatialBitbucketSpace({
  slug,
  node,
  syncData,
  tasks,
  working,
  recentlyUpdated,
  onEnterTask,
  onEnterEval,
  onRefreshed,
}: SpatialBitbucketSpaceProps) {
  const nodeCfg = node?.config || {};
  const hasServerDefaultBaseUrl = Boolean(
    nodeCfg.hasServerDefaultBaseUrl || syncData?.auth?.hasServerDefaultBaseUrl
  );
  const serverDefaultBaseUrlHint: string | undefined =
    nodeCfg.serverDefaultBaseUrlHint || syncData?.auth?.serverDefaultBaseUrlHint;
  const hasNodeToken = Boolean(nodeCfg.hasNodeToken || syncData?.auth?.hasNodeToken);
  const usingServerToken = Boolean(nodeCfg.usingServerToken || syncData?.auth?.usingServerToken);
  const hasToken = Boolean(nodeCfg.hasToken || syncData?.auth?.hasToken);

  const initialRepoInput = [nodeCfg.projectKey, nodeCfg.repoSlug].filter(Boolean).join('/');

  const [sectionTab, setSectionTab] = useState<DeliverySectionTab>('pipeline');
  const [syncing, setSyncing] = useState(false);
  const [editingConfig, setEditingConfig] = useState(
    !nodeCfg.projectKey || !nodeCfg.repoSlug
  );
  const [saving, setSaving] = useState(false);
  const [showAdvanced, setShowAdvanced] = useState(false);

  const [repoInput, setRepoInput] = useState<string>(initialRepoInput);
  const [baseUrl, setBaseUrl] = useState<string>(nodeCfg.baseUrl || '');
  const [defaultBranch, setDefaultBranch] = useState<string>(nodeCfg.defaultBranch || '');
  const [tokenInput, setTokenInput] = useState<string>('');
  const [clearNodeToken, setClearNodeToken] = useState(false);
  const [username, setUsername] = useState<string>(nodeCfg.username || '');
  const [passwordInput, setPasswordInput] = useState<string>('');
  const [autoEvalOnPrChange, setAutoEvalOnPrChange] = useState<boolean>(
    Boolean(nodeCfg.autoEvalOnPrChange)
  );
  const [enableBuildStatus, setEnableBuildStatus] = useState<boolean>(
    Boolean(nodeCfg.enableBitbucketBuildStatus)
  );

  const [prFilter, setPrFilter] = useState<PrFilterTab>('ALL');
  const [showAllPrs, setShowAllPrs] = useState(false);
  const [showAllCommits, setShowAllCommits] = useState(false);

  // Live PR Eval Gate state
  const [runnerStatus, setRunnerStatus] = useState<EvalRunnerStatus | null>(null);
  const [evalByPr, setEvalByPr] = useState<Record<string, PrEvalRunSummary>>({});
  const [launchingPrIds, setLaunchingPrIds] = useState<Set<string>>(new Set());

  useEffect(() => {
    const cfg = node?.config || {};
    const combined = [cfg.projectKey, cfg.repoSlug].filter(Boolean).join('/');
    setRepoInput(combined);
    setBaseUrl(cfg.baseUrl || '');
    setDefaultBranch(cfg.defaultBranch || '');
    setUsername(cfg.username || '');
    setAutoEvalOnPrChange(Boolean(cfg.autoEvalOnPrChange));
    setEnableBuildStatus(Boolean(cfg.enableBitbucketBuildStatus));
    setTokenInput('');
    setPasswordInput('');
    setClearNodeToken(false);
  }, [
    node?.id,
    node?.config?.projectKey,
    node?.config?.repoSlug,
    node?.config?.baseUrl,
    node?.config?.defaultBranch,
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
      // ignore initial load error
    }
  }, [slug, node?.id]);

  useEffect(() => {
    void loadEvalOverview();
  }, [loadEvalOverview]);

  // Real-time SSE stream for PR Eval Gate nodes & inline mini case dots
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
            [data.prId]: {
              ...cur,
              cases: nextCases,
              summary: data.summary || cur.summary,
            },
          };
        });
      } catch {
        // ignore
      }
    });

    return () => es.close();
  }, [slug, node?.id]);

  const taskMap = useMemo(() => new Map(tasks.map((t) => [t.id, t])), [tasks]);

  const status = syncData?.status || 'awaiting_config';
  const prs = syncData?.pullRequests || [];
  const branches = syncData?.branches || [];
  const commits = syncData?.commits || [];

  const openPrsCount =
    syncData?.counts?.openPrs ?? prs.filter((p) => p.state.toUpperCase() === 'OPEN').length;
  const mergedPrsCount =
    syncData?.counts?.mergedPrs ?? prs.filter((p) => p.state.toUpperCase() === 'MERGED').length;
  const declinedPrsCount =
    syncData?.counts?.declinedPrs ??
    prs.filter((p) => p.state.toUpperCase() === 'DECLINED').length;

  const evalSummaryStats = useMemo(() => {
    let running = 0;
    let passed = 0;
    let failed = 0;
    for (const r of Object.values(evalByPr)) {
      if (isEvalRunning(r.status)) running += 1;
      else if (r.status === 'passed') passed += 1;
      else if (r.status === 'failed' || r.status === 'conflict' || r.status === 'error') failed += 1;
    }
    return { running, passed, failed };
  }, [evalByPr]);

  const filteredPrs = useMemo(() => {
    const base =
      prFilter === 'ALL' ? prs : prs.filter((p) => p.state.toUpperCase() === prFilter);
    if (prFilter !== 'ALL') return base;
    // Prioritize OPEN PRs first, then MERGED, then DECLINED while preserving recency within each group
    const rank = (st: string) => {
      const u = String(st || '').toUpperCase();
      if (u === 'OPEN') return 0;
      if (u === 'MERGED') return 1;
      return 2;
    };
    return [...base].sort((a, b) => rank(a.state) - rank(b.state));
  }, [prs, prFilter]);

  if (!node) {
    return (
      <div className="spatial-universe flex h-full items-center justify-center text-sm text-[#64748b]">
        未找到该 Bitbucket 节点，返回上一层即可查看全景数据流。
      </div>
    );
  }

  const visiblePrs = showAllPrs ? filteredPrs : filteredPrs.slice(0, 12);
  const visibleCommits = showAllCommits ? commits : commits.slice(0, 12);
  const repoDisplayText = formatRepoTitle(
    syncData?.repoDisplay || initialRepoInput || node.subtitle
  );
  const browseUrl = syncData?.browseUrl || syncData?.repo?.browseUrl;
  const inputHint = previewInputHint(repoInput, baseUrl, serverDefaultBaseUrlHint);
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
      if (res.data?.status === 'connected') {
        toast.success(res.data.message || '同步完成');
      } else if (res.data?.status === 'error') {
        toast.error(res.data.message || '同步异常，请查看诊断信息');
      } else if (res.data?.message) {
        toast.info(res.data.message);
      }
    } catch (err: any) {
      toast.error(err?.message || '同步失败');
    } finally {
      setSyncing(false);
    }
  };

  const handleSaveConfig = async (e: React.FormEvent) => {
    e.preventDefault();
    const cleanedRepo = repoInput.trim();
    if (!cleanedRepo) {
      toast.error('请粘贴完整仓库地址或填写 PROJECT/repo');
      return;
    }

    setSaving(true);
    try {
      const payloadConfig: Record<string, any> = {
        repoUrl: cleanedRepo,
        baseUrl: baseUrl.trim(),
        defaultBranch: defaultBranch.trim(),
        autoEvalOnPrChange,
        enableBitbucketBuildStatus: enableBuildStatus,
        ...(clearNodeToken ? { clearToken: true } : {}),
        ...(tokenInput.trim() ? { token: tokenInput.trim() } : {}),
        ...(username.trim() ? { username: username.trim() } : { username: '' }),
        ...(passwordInput.trim() ? { password: passwordInput.trim() } : {}),
      };

      const res = await studioApi.updateConnectorConfig(slug, node.id, {
        config: payloadConfig,
      });
      setTokenInput('');
      setPasswordInput('');
      setClearNodeToken(false);
      onRefreshed();

      if (res.data?.status === 'connected') {
        setEditingConfig(false);
        toast.success(res.data.message || '连接并同步成功');
      } else if (res.data?.status === 'error') {
        toast.error(res.data.message || '连接异常，请查看下方诊断');
      } else if (res.data?.message) {
        toast.info(res.data.message);
      }
    } catch (err: any) {
      toast.error(err?.message || '保存配置失败');
    } finally {
      setSaving(false);
    }
  };

  const handleTriggerPrEval = async (
    e: React.MouseEvent,
    pr: BitbucketPullRequest,
    tierMode: 'diff' | 'full' = 'diff'
  ) => {
    e.stopPropagation();
    setLaunchingPrIds((prev) => new Set([...prev, pr.id]));
    try {
      const res = await studioApi.triggerPrEvalRun(slug, node.id, pr.id, { tierMode });
      setEvalByPr((prev) => ({ ...prev, [pr.id]: res.run }));
      setRunnerStatus(res.runnerStatus);
      toast.success(`已拦截 PR #${pr.id}，正在合并态代码上执行 E2E`);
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

  const renderTaskPills = (ids: string[]) => {
    if (!ids.length) return null;
    return (
      <div className="mt-2 flex flex-wrap gap-1.5">
        {ids.map((tid) => {
          const t = taskMap.get(tid);
          return (
            <button
              key={tid}
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                onEnterTask(tid);
              }}
              className="inline-flex items-center gap-1 rounded-full border border-[#e2e8f0] bg-white px-2 py-0.5 text-[10.5px] font-medium text-[#334155] transition hover:border-[#0891b2] hover:text-[#0891b2]"
            >
              {t && <PlaneStatusIcon status={t.status} className="h-2.5 w-2.5" />}
              <span className="font-studio-mono whitespace-nowrap">{tid}</span>
              {t && (
                <span className="max-w-[140px] truncate text-[#64748b]">
                  {t.handwritten_summary}
                </span>
              )}
              <ArrowUpRight className="h-2.5 w-2.5 text-[#94a3b8]" />
            </button>
          );
        })}
      </div>
    );
  };

  const renderReviewerBadges = (reviewers?: BitbucketReviewer[]) => {
    if (!reviewers || reviewers.length === 0) return null;
    const approvedCount = reviewers.filter(
      (r) => r.approved || r.status === 'APPROVED'
    ).length;
    const visible = reviewers.slice(0, 4);
    const extra = Math.max(0, reviewers.length - visible.length);

    return (
      <div className="mt-2 flex flex-wrap items-center gap-1.5">
        <span className="text-[10.5px] text-[#94a3b8] tabular-nums">
          评审 {approvedCount}/{reviewers.length}
        </span>
        <span className="text-[#e2e8f0]">·</span>
        {visible.map((rv, idx) => {
          const st = String(rv.status || '').toUpperCase();
          const isApproved = rv.approved || st === 'APPROVED';
          const needsWork = st === 'NEEDS_WORK';
          const dotColor = isApproved
            ? 'bg-[#10b981]'
            : needsWork
            ? 'bg-[#f59e0b]'
            : 'bg-[#cbd5e1]';
          return (
            <span
              key={`${rv.slug || rv.name}-${idx}`}
              className="inline-flex items-center gap-1 rounded-full border border-[#eef2f6] bg-white px-2 py-0.5 text-[10.5px] text-[#475569]"
            >
              <span className={`h-1.5 w-1.5 shrink-0 rounded-full ${dotColor}`} />
              <span className="max-w-[78px] truncate">{shortPersonName(rv.name)}</span>
            </span>
          );
        })}
        {extra > 0 && (
          <span className="rounded-full bg-[#f8fafc] px-1.5 py-0.5 text-[10px] text-[#64748b] tabular-nums">
            +{extra}
          </span>
        )}
      </div>
    );
  };

  const renderPrStatePill = (state: BitbucketPullRequest['state']) => {
    const st = String(state || 'OPEN').toUpperCase();
    if (st === 'OPEN') {
      return (
        <span className="inline-flex shrink-0 items-center gap-1 rounded-full bg-[#ecfeff] px-2 py-0.5 text-[10px] font-medium text-[#0e7490]">
          <span className="h-1.5 w-1.5 rounded-full bg-[#06b6d4]" />
          OPEN
        </span>
      );
    }
    if (st === 'MERGED') {
      return (
        <span className="inline-flex shrink-0 items-center gap-1 rounded-full bg-[#f5f3ff] px-2 py-0.5 text-[10px] font-medium text-[#6d28d9]">
          <GitMerge className="h-2.5 w-2.5" />
          MERGED
        </span>
      );
    }
    return (
      <span className="inline-flex shrink-0 items-center gap-1 rounded-full bg-[#f1f5f9] px-2 py-0.5 text-[10px] font-medium text-[#64748b]">
        <XCircle className="h-2.5 w-2.5" />
        {st}
      </span>
    );
  };

  return (
    <div className="spatial-universe moot-scroll relative h-full w-full overflow-y-auto px-6 pb-40 pt-20">
      <div className="mx-auto max-w-[1180px] space-y-6">
        {/* Top Floating Repository Sheet — Pure Swan Song Restraint */}
        <section
          data-working={working ? 'true' : 'false'}
          className={`spatial-card-swan relative rounded-2xl px-7 py-6 ${
            working
              ? 'spatial-node-working'
              : recentlyUpdated
              ? 'spatial-node-updated'
              : ''
          }`}
        >
          <div className="flex flex-wrap items-start justify-between gap-4">
            <div className="flex min-w-0 items-start gap-3.5">
              <span className="mt-0.5 flex h-10 w-10 shrink-0 items-center justify-center rounded-2xl border border-[#e2e8f0] bg-[#fafbfc] text-[#0f172a]">
                <GitBranch className="h-4.5 w-4.5" strokeWidth={1.7} />
              </span>
              <div className="min-w-0">
                <div className="flex flex-wrap items-center gap-2.5">
                  <h1 className="text-[17px] font-semibold tracking-[-0.02em] text-[#0f172a]">
                    {node.title}
                  </h1>
                  <span
                    className={`inline-flex items-center gap-1.5 rounded-full px-2.5 py-0.5 text-[11px] font-medium ${
                      status === 'connected'
                        ? 'bg-[#ecfdf5] text-[#047857]'
                        : status === 'error'
                        ? 'bg-[#fef2f2] text-[#b91c1c]'
                        : 'bg-[#f1f5f9] text-[#475569]'
                    }`}
                  >
                    <span
                      className={`h-1.5 w-1.5 rounded-full ${
                        status === 'connected'
                          ? 'bg-[#10b981]'
                          : status === 'error'
                          ? 'bg-[#ef4444]'
                          : 'bg-[#94a3b8]'
                      }`}
                    />
                    {status === 'connected'
                      ? syncData?.mode === 'server'
                        ? 'Bitbucket Server 已连接'
                        : 'Bitbucket Cloud 已连接'
                      : status === 'error'
                      ? '连接异常'
                      : '待绑定仓库'}
                  </span>

                  {/* Live Eval Runner Heartbeat Pill */}
                  <span
                    title={
                      runnerStatus?.online
                        ? `Eval Runner 在线 · ${runnerStatus.runners[0]?.host} (并发 ${runnerStatus.runners[0]?.concurrency})`
                        : 'Eval Runner 未连接，请检查 moss-dev-2 eval-runner 容器'
                    }
                    className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-0.5 text-[11px] font-medium ${
                      runnerStatus?.online
                        ? 'border-[#dbeafe] bg-[#eff6ff] text-[#1d4ed8]'
                        : 'border-[#e2e8f0] bg-[#f8fafc] text-[#64748b]'
                    }`}
                  >
                    <span
                      className={`h-1.5 w-1.5 rounded-full ${
                        runnerStatus?.online ? 'bg-[#3f76ff]' : 'bg-[#cbd5e1]'
                      }`}
                    />
                    {runnerStatus?.online ? 'E2E Runner 在线' : 'E2E Runner 待机'}
                  </span>
                </div>

                <div className="mt-1 flex flex-wrap items-center gap-x-2.5 gap-y-1 text-xs text-[#64748b]">
                  <span className="font-studio-mono font-medium text-[#334155]">
                    {repoDisplayText}
                  </span>
                  {syncData?.defaultBranch && (
                    <>
                      <span className="text-[#cbd5e1]">·</span>
                      <span className="inline-flex items-center gap-1">
                        主干
                        <code className="font-studio-mono rounded bg-[#f1f5f9] px-1.5 py-0.5 text-[11px] text-[#334155]">
                          {syncData.defaultBranch}
                        </code>
                      </span>
                    </>
                  )}
                  {syncData?.syncedAt && (
                    <>
                      <span className="text-[#cbd5e1]">·</span>
                      <span className="inline-flex items-center gap-1 tabular-nums">
                        <Clock className="h-3 w-3 text-[#94a3b8]" />
                        同步于 {new Date(syncData.syncedAt).toLocaleTimeString()}
                      </span>
                    </>
                  )}
                </div>
              </div>
            </div>

            <div className="flex shrink-0 items-center gap-2">
              {browseUrl && (
                <a
                  href={browseUrl}
                  target="_blank"
                  rel="noreferrer"
                  className="inline-flex items-center gap-1.5 rounded-full border border-[#e2e8f0] bg-white px-3.5 py-1.5 text-xs font-medium text-[#475569] transition hover:border-[#94a3b8] hover:text-[#0f172a]"
                >
                  打开仓库
                  <ExternalLink className="h-3 w-3 text-[#94a3b8]" />
                </a>
              )}
              <button
                type="button"
                onClick={() => setEditingConfig((v) => !v)}
                className={`inline-flex items-center gap-1.5 rounded-full border px-3.5 py-1.5 text-xs font-medium transition ${
                  editingConfig
                    ? 'border-[#0f172a] bg-[#0f172a] text-white'
                    : 'border-[#e2e8f0] bg-white text-[#475569] hover:border-[#94a3b8] hover:text-[#0f172a]'
                }`}
              >
                <Settings2 className="h-3.5 w-3.5" />
                绑定与门禁
              </button>
              <button
                type="button"
                disabled={syncing}
                onClick={() => void handleSync()}
                className="inline-flex items-center gap-1.5 rounded-full bg-[#0f172a] px-4 py-1.5 text-xs font-medium text-white transition hover:bg-[#1e293b] disabled:opacity-45"
              >
                {syncing ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                ) : (
                  <RefreshCw className="h-3.5 w-3.5" />
                )}
                立即同步
              </button>
            </div>
          </div>

          {/* Economist-style Quiet Metric Strip + View Mode Toggle */}
          {status === 'connected' && (
            <div className="mt-5 flex flex-wrap items-center justify-between gap-4 border-t border-[#f1f5f9] pt-4">
              <div className="flex flex-wrap items-center gap-x-7 gap-y-2">
                <div className="flex items-baseline gap-2">
                  <span className="font-studio-mono text-lg font-semibold text-[#0f172a] tabular-nums">
                    {openPrsCount}
                  </span>
                  <span className="text-[11.5px] text-[#64748b]">开放 PR</span>
                </div>
                <div className="flex items-baseline gap-2">
                  <span className="font-studio-mono text-lg font-semibold text-[#0f172a] tabular-nums">
                    {mergedPrsCount}
                  </span>
                  <span className="text-[11.5px] text-[#64748b]">已合并</span>
                </div>
                <div className="flex items-baseline gap-2">
                  <span className="font-studio-mono text-lg font-semibold text-[#047857] tabular-nums">
                    {evalSummaryStats.passed}
                  </span>
                  <span className="text-[11.5px] text-[#64748b]">门禁通过</span>
                </div>
                {evalSummaryStats.running > 0 && (
                  <div className="flex items-baseline gap-2">
                    <span className="font-studio-mono text-lg font-semibold text-[#3f76ff] tabular-nums">
                      {evalSummaryStats.running}
                    </span>
                    <span className="text-[11.5px] text-[#64748b]">评测中</span>
                  </div>
                )}
                {evalSummaryStats.failed > 0 && (
                  <div className="flex items-baseline gap-2">
                    <span className="font-studio-mono text-lg font-semibold text-[#e11d48] tabular-nums">
                      {evalSummaryStats.failed}
                    </span>
                    <span className="text-[11.5px] text-[#64748b]">阻塞拦截</span>
                  </div>
                )}
              </div>

              <div className="flex items-center gap-3">
                <div className="inline-flex items-center rounded-full border border-[#e2e8f0] bg-[#f8fafc] p-0.5 text-[11px]">
                  <button
                    type="button"
                    onClick={() => setSectionTab('pipeline')}
                    className={`rounded-full px-3 py-1 font-medium transition ${
                      sectionTab === 'pipeline'
                        ? 'bg-white text-[#0f172a] shadow-xs'
                        : 'text-[#64748b] hover:text-[#0f172a]'
                    }`}
                  >
                    PR 门禁流
                  </button>
                  <button
                    type="button"
                    onClick={() => setSectionTab('activity')}
                    className={`rounded-full px-3 py-1 font-medium transition ${
                      sectionTab === 'activity'
                        ? 'bg-white text-[#0f172a] shadow-xs'
                        : 'text-[#64748b] hover:text-[#0f172a]'
                    }`}
                  >
                    分支与提交 ({branches.length})
                  </button>
                </div>

                <div className="hidden items-center gap-1.5 text-[11px] text-[#94a3b8] sm:flex">
                  <ShieldCheck className="h-3.5 w-3.5 text-[#10b981]" />
                  <span>
                    {hasNodeToken
                      ? '节点凭证'
                      : usingServerToken
                      ? '服务端 Bearer'
                      : '匿名访问'}
                  </span>
                </div>
              </div>
            </div>
          )}

          {status === 'error' && syncData?.message && (
            <div className="mt-4 flex flex-wrap items-start justify-between gap-3 rounded-xl border-l-2 border-[#e11d48] bg-[#fff1f2]/55 px-4 py-3 text-xs text-[#9f1239]">
              <div className="flex items-start gap-2 leading-relaxed">
                <AlertCircle className="mt-0.5 h-3.5 w-3.5 shrink-0 text-[#e11d48]" />
                <span>{syncData.message}</span>
              </div>
              {!editingConfig && (
                <button
                  type="button"
                  onClick={() => setEditingConfig(true)}
                  className="shrink-0 rounded-full border border-[#fecdd3] bg-white px-3 py-1 text-[11px] font-medium text-[#be123c] transition hover:bg-[#fff1f2]"
                >
                  修改绑定配置
                </button>
              )}
            </div>
          )}

          {/* Serene Inline Binding + Eval Gate Interception Configuration Sheet */}
          {editingConfig && (
            <form
              onSubmit={(e) => void handleSaveConfig(e)}
              className="mt-5 space-y-4 border-t border-[#f1f5f9] pt-5"
            >
              <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                <label className="space-y-1.5 text-xs sm:col-span-2">
                  <span className="flex items-center justify-between text-[#475569]">
                    <span className="font-medium text-[#0f172a]">
                      仓库地址或项目 / 仓库简写
                    </span>
                    <span className="text-[11px] text-[#94a3b8]">
                      支持完整 URL、SSH Clone 地址或 PROJECT/repo
                    </span>
                  </span>
                  <input
                    type="text"
                    value={repoInput}
                    onChange={(e) => setRepoInput(e.target.value)}
                    placeholder="如 FX/fx-agent 或粘贴完整 Bitbucket 仓库链接"
                    className="font-studio-mono w-full rounded-xl border border-[#e2e8f0] bg-[#fafbfc] px-3.5 py-2.5 text-xs text-[#0f172a] transition focus:border-[#0f172a] focus:bg-white focus:outline-none"
                  />
                  {inputHint && (
                    <span className="block text-[11px] text-[#64748b]">{inputHint}</span>
                  )}
                </label>

                <label className="space-y-1.5 text-xs">
                  <span className="flex items-center justify-between font-medium text-[#0f172a]">
                    <span>服务地址（可选）</span>
                    {hasServerDefaultBaseUrl && serverDefaultBaseUrlHint && (
                      <span className="font-studio-mono text-[10.5px] font-normal text-[#047857]">
                        服务端默认：{serverDefaultBaseUrlHint}
                      </span>
                    )}
                  </span>
                  <input
                    type="text"
                    value={baseUrl}
                    onChange={(e) => setBaseUrl(e.target.value)}
                    placeholder={
                      serverDefaultBaseUrlHint
                        ? `留空使用服务端配置（${serverDefaultBaseUrlHint}）`
                        : '留空为 Cloud，自建填 https://your-bitbucket-host'
                    }
                    className="font-studio-mono w-full rounded-xl border border-[#e2e8f0] bg-[#fafbfc] px-3.5 py-2 text-xs text-[#0f172a] transition focus:border-[#0f172a] focus:bg-white focus:outline-none"
                  />
                </label>

                <label className="space-y-1.5 text-xs">
                  <span className="flex items-center justify-between font-medium text-[#0f172a]">
                    <span className="inline-flex items-center gap-1">
                      <KeyRound className="h-3 w-3 text-[#64748b]" />
                      个人 Access Token（可选）
                    </span>
                    <span className="text-[10.5px] font-normal text-[#64748b]">
                      {hasNodeToken && !clearNodeToken
                        ? '已加密保存节点 Token'
                        : usingServerToken
                        ? '已就绪（服务端环境变量）'
                        : hasToken
                        ? '已配置凭证'
                        : '未配置'}
                    </span>
                  </span>
                  <div className="flex items-center gap-2">
                    <input
                      type="password"
                      autoComplete="new-password"
                      value={tokenInput}
                      onChange={(e) => {
                        setTokenInput(e.target.value);
                        if (e.target.value) setClearNodeToken(false);
                      }}
                      placeholder={
                        hasNodeToken && !clearNodeToken
                          ? '已保存节点 Token（留空保持不变）'
                          : usingServerToken
                          ? '留空默认使用服务端 BITBUCKET_TOKEN'
                          : '输入个人 Access Token（Bearer）'
                      }
                      className="font-studio-mono w-full rounded-xl border border-[#e2e8f0] bg-[#fafbfc] px-3.5 py-2 text-xs text-[#0f172a] transition focus:border-[#0f172a] focus:bg-white focus:outline-none"
                    />
                    {hasNodeToken && (
                      <button
                        type="button"
                        onClick={() => setClearNodeToken((v) => !v)}
                        className={`shrink-0 rounded-xl border px-2.5 py-2 text-[11px] transition ${
                          clearNodeToken
                            ? 'border-[#fecdd3] bg-[#fff1f2] text-[#be123c]'
                            : 'border-[#e2e8f0] bg-white text-[#64748b] hover:text-[#0f172a]'
                        }`}
                      >
                        {clearNodeToken ? '将清除' : '清除'}
                      </button>
                    )}
                  </div>
                </label>
              </div>

              {/* Eval Gate Automation Settings */}
              <div className="rounded-xl border border-[#eef2f6] bg-[#fafbfc] p-4 space-y-3">
                <div className="flex items-center justify-between">
                  <span className="text-xs font-semibold text-[#0f172a]">
                    PR 合并态自动化评测门禁策略
                  </span>
                  <button
                    type="button"
                    onClick={async () => {
                      await copyTextSafely(webhookUrl);
                      toast.success('已复制 Bitbucket Server Webhook 拦截地址');
                    }}
                    className="inline-flex items-center gap-1 rounded-full border border-[#e2e8f0] bg-white px-2.5 py-1 text-[10.5px] font-medium text-[#475569] transition hover:border-[#3f76ff] hover:text-[#3f76ff]"
                  >
                    <Copy className="h-3 w-3" />
                    复制 Webhook 地址
                  </button>
                </div>

                <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
                  <label className="flex cursor-pointer items-start gap-2.5 rounded-xl border border-[#e2e8f0] bg-white px-3.5 py-2.5 text-xs">
                    <input
                      type="checkbox"
                      checked={autoEvalOnPrChange}
                      onChange={(e) => setAutoEvalOnPrChange(e.target.checked)}
                      className="mt-0.5 rounded border-[#cbd5e1]"
                    />
                    <span>
                      <span className="block font-medium text-[#0f172a]">
                        同步时自动拦截变更 PR
                      </span>
                      <span className="text-[11px] text-[#64748b]">
                        检测到 Open PR 有新提交或目标分支前进时自动启动合并态 E2E
                      </span>
                    </span>
                  </label>

                  <label className="flex cursor-pointer items-start gap-2.5 rounded-xl border border-[#e2e8f0] bg-white px-3.5 py-2.5 text-xs">
                    <input
                      type="checkbox"
                      checked={enableBuildStatus}
                      onChange={(e) => setEnableBuildStatus(e.target.checked)}
                      className="mt-0.5 rounded border-[#cbd5e1]"
                    />
                    <span>
                      <span className="block font-medium text-[#0f172a]">
                        回写 Bitbucket Build Status
                      </span>
                      <span className="text-[11px] text-[#64748b]">
                        评测完成后将通过/拦截灯号写回 Bitbucket PR 页面
                      </span>
                    </span>
                  </label>
                </div>

                <div className="font-studio-mono truncate rounded-lg border border-[#e2e8f0] bg-white px-3 py-1.5 text-[10.5px] text-[#64748b]">
                  Webhook: {webhookUrl}
                </div>
              </div>

              <div>
                <button
                  type="button"
                  onClick={() => setShowAdvanced((v) => !v)}
                  className="inline-flex items-center gap-1 text-[11px] font-medium text-[#64748b] transition hover:text-[#0f172a]"
                >
                  {showAdvanced ? (
                    <ChevronUp className="h-3.5 w-3.5" />
                  ) : (
                    <ChevronDown className="h-3.5 w-3.5" />
                  )}
                  高级选项（默认分支 / Basic Auth）
                </button>
                {showAdvanced && (
                  <div className="mt-3 grid grid-cols-1 gap-3 sm:grid-cols-3">
                    <label className="space-y-1 text-xs">
                      <span className="text-[#64748b]">主干分支（留空自动探测）</span>
                      <input
                        type="text"
                        value={defaultBranch}
                        onChange={(e) => setDefaultBranch(e.target.value)}
                        placeholder="自动识别（如 dev / main）"
                        className="font-studio-mono w-full rounded-xl border border-[#e2e8f0] bg-[#fafbfc] px-3 py-2 text-xs text-[#0f172a] focus:border-[#0f172a] focus:bg-white focus:outline-none"
                      />
                    </label>
                    <label className="space-y-1 text-xs">
                      <span className="text-[#64748b]">用户名（Basic Auth 可选）</span>
                      <input
                        type="text"
                        value={username}
                        onChange={(e) => setUsername(e.target.value)}
                        placeholder="仅 Basic Auth 需要"
                        className="font-studio-mono w-full rounded-xl border border-[#e2e8f0] bg-[#fafbfc] px-3 py-2 text-xs text-[#0f172a] focus:border-[#0f172a] focus:bg-white focus:outline-none"
                      />
                    </label>
                    <label className="space-y-1 text-xs">
                      <span className="text-[#64748b]">密码 / App Password</span>
                      <input
                        type="password"
                        autoComplete="new-password"
                        value={passwordInput}
                        onChange={(e) => setPasswordInput(e.target.value)}
                        placeholder="仅 Basic Auth 需要"
                        className="font-studio-mono w-full rounded-xl border border-[#e2e8f0] bg-[#fafbfc] px-3 py-2 text-xs text-[#0f172a] focus:border-[#0f172a] focus:bg-white focus:outline-none"
                      />
                    </label>
                  </div>
                )}
              </div>

              <div className="flex items-center justify-end gap-2 pt-1">
                <button
                  type="button"
                  onClick={() => setEditingConfig(false)}
                  className="rounded-full px-3.5 py-1.5 text-xs text-[#64748b] transition hover:bg-[#f1f5f9]"
                >
                  收起
                </button>
                <button
                  type="submit"
                  disabled={saving}
                  className="inline-flex items-center gap-1.5 rounded-full bg-[#0f172a] px-4 py-1.5 text-xs font-medium text-white transition hover:bg-[#1e293b] disabled:opacity-45"
                >
                  {saving ? (
                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  ) : (
                    <CheckCircle2 className="h-3.5 w-3.5" />
                  )}
                  保存并立即同步
                </button>
              </div>
            </form>
          )}
        </section>

        {/* SECTION 1: Spatial PR Node ──▶ Eval Gate Node Pipeline */}
        {sectionTab === 'pipeline' ? (
          <div className="space-y-4">
            {/* Serene Filter & Legend Strip */}
            <div className="flex flex-wrap items-center justify-between gap-3 px-1">
              <div className="flex items-center gap-2 text-xs font-medium text-[#475569]">
                <GitPullRequest className="h-3.5 w-3.5 text-[#0891b2]" />
                <span>PR 变更节点</span>
                <span className="text-[#cbd5e1]">──▶</span>
                <FlaskConical className="h-3.5 w-3.5 text-[#3f76ff]" />
                <span>合并态 E2E 自动化测试节点（点击查看实时用例）</span>
              </div>

              <div className="flex items-center gap-1 rounded-full border border-[#e2e8f0]/80 bg-white/85 p-0.5 backdrop-blur">
                {(
                  [
                    { key: 'ALL', label: '全部', count: prs.length },
                    { key: 'OPEN', label: '开放', count: openPrsCount },
                    { key: 'MERGED', label: '已合并', count: mergedPrsCount },
                    ...(declinedPrsCount > 0
                      ? [{ key: 'DECLINED' as const, label: '已关闭', count: declinedPrsCount }]
                      : []),
                  ] as Array<{ key: PrFilterTab; label: string; count: number }>
                ).map((tab) => {
                  const active = prFilter === tab.key;
                  return (
                    <button
                      key={tab.key}
                      type="button"
                      onClick={() => {
                        setPrFilter(tab.key);
                        setShowAllPrs(false);
                      }}
                      className={`inline-flex items-center gap-1 rounded-full px-2.5 py-1 text-[11px] font-medium transition tabular-nums ${
                        active
                          ? 'bg-[#0f172a] text-white'
                          : 'text-[#64748b] hover:bg-[#f1f5f9] hover:text-[#0f172a]'
                      }`}
                    >
                      <span>{tab.label}</span>
                      <span className={active ? 'text-white/75' : 'text-[#94a3b8]'}>
                        {tab.count}
                      </span>
                    </button>
                  );
                })}
              </div>
            </div>

            {/* Paired Spatial Pipeline Rows: [PR Node] ~~~flow~~~> [Eval Gate Node] */}
            <div className="space-y-4">
              {visiblePrs.map((pr) => {
                const evalRun = evalByPr[pr.id] || null;
                const evalActive = isEvalRunning(evalRun?.status);
                const launching = launchingPrIds.has(pr.id);
                const cases = evalRun?.cases || [];
                const total = evalRun?.summary?.total ?? cases.length;
                const passed =
                  evalRun?.summary?.passed ?? cases.filter((c) => c.status === 'passed').length;
                const failed =
                  evalRun?.summary?.failed ?? cases.filter((c) => c.status === 'failed').length;

                const pipeColor = evalActive
                  ? '#3f76ff'
                  : evalRun?.status === 'passed'
                  ? '#10b981'
                  : evalRun?.status === 'failed' || evalRun?.status === 'error'
                  ? '#e11d48'
                  : evalRun?.status === 'conflict'
                  ? '#f59e0b'
                  : '#cbd5e1';

                return (
                  <div
                    key={pr.id}
                    className="grid grid-cols-1 items-stretch gap-3 lg:grid-cols-[1.28fr_88px_1fr] lg:gap-0"
                  >
                    {/* LEFT NODE: PR Spatial Card */}
                    <article className="spatial-card-swan group relative flex flex-col justify-between rounded-2xl px-5 py-4 transition hover:border-[#cbd5e1]">
                      <div>
                        <div className="flex items-start justify-between gap-2.5">
                          <div className="flex min-w-0 items-center gap-2">
                            {renderPrStatePill(pr.state)}
                            <span className="font-studio-mono shrink-0 text-[11px] font-semibold text-[#64748b]">
                              #{pr.id}
                            </span>
                            {pr.url ? (
                              <a
                                href={pr.url}
                                target="_blank"
                                rel="noreferrer"
                                title={pr.title}
                                className="truncate text-[13.5px] font-semibold text-[#0f172a] transition hover:text-[#0891b2]"
                              >
                                {pr.title}
                              </a>
                            ) : (
                              <span
                                title={pr.title}
                                className="truncate text-[13.5px] font-semibold text-[#0f172a]"
                              >
                                {pr.title}
                              </span>
                            )}
                          </div>

                          {pr.url && (
                            <a
                              href={pr.url}
                              target="_blank"
                              rel="noreferrer"
                              title="在 Bitbucket 打开此 PR"
                              className="shrink-0 rounded-lg p-1 text-[#94a3b8] transition hover:bg-[#f1f5f9] hover:text-[#0891b2]"
                            >
                              <ArrowUpRight className="h-3.5 w-3.5" />
                            </a>
                          )}
                        </div>

                        <div className="mt-2 flex flex-wrap items-center gap-x-2 gap-y-1 text-[11px] text-[#64748b]">
                          <span className="font-studio-mono max-w-[240px] truncate text-[#334155]">
                            {pr.sourceBranch}
                          </span>
                          <span className="text-[#cbd5e1]">→</span>
                          <span className="font-studio-mono text-[#334155]">{pr.targetBranch}</span>
                          {pr.sourceCommit && (
                            <>
                              <span className="text-[#cbd5e1]">·</span>
                              <span className="font-studio-mono rounded bg-[#f8fafc] px-1.5 py-0.2 text-[10px] text-[#64748b]">
                                {pr.sourceCommit.slice(0, 7)}
                              </span>
                            </>
                          )}
                          <span className="text-[#cbd5e1]">·</span>
                          <span>{shortPersonName(pr.author)}</span>
                          {pr.updatedAt && (
                            <>
                              <span className="text-[#cbd5e1]">·</span>
                              <span className="tabular-nums text-[#94a3b8]">
                                {formatRelativeTime(pr.updatedAt)}
                              </span>
                            </>
                          )}
                          {typeof pr.commentCount === 'number' && pr.commentCount > 0 && (
                            <>
                              <span className="text-[#cbd5e1]">·</span>
                              <span className="inline-flex items-center gap-1 tabular-nums text-[#94a3b8]">
                                <MessageSquare className="h-3 w-3" />
                                {pr.commentCount}
                              </span>
                            </>
                          )}
                        </div>
                      </div>

                      <div>
                        {renderReviewerBadges(pr.reviewers)}
                        {renderTaskPills(pr.linkedTaskIds)}
                      </div>
                    </article>

                    {/* CENTER CONNECTOR: Animated Swan Song Bezier Flow Pipe */}
                    <div className="hidden items-center justify-center lg:flex" aria-hidden="true">
                      <svg width="88" height="56" viewBox="0 0 88 56" className="overflow-visible">
                        <defs>
                          <marker
                            id={`arrow-pr-${pr.id}`}
                            viewBox="0 0 10 10"
                            refX="8"
                            refY="5"
                            markerWidth="5.5"
                            markerHeight="5.5"
                            orient="auto-start-reverse"
                          >
                            <path d="M 0 1.5 L 9 5 L 0 8.5 z" fill={pipeColor} />
                          </marker>
                        </defs>
                        <path
                          d="M 2 28 C 28 28, 56 28, 82 28"
                          fill="none"
                          stroke={pipeColor}
                          strokeWidth={evalActive ? 2 : 1.5}
                          strokeDasharray={evalActive ? '6 5' : evalRun ? undefined : '4 4'}
                          markerEnd={`url(#arrow-pr-${pr.id})`}
                          className={evalActive ? 'animate-pulse' : ''}
                        />
                        {evalActive && (
                          <circle r="3" fill="#3f76ff">
                            <animateMotion
                              dur="1.4s"
                              repeatCount="indefinite"
                              path="M 2 28 C 28 28, 56 28, 82 28"
                            />
                          </circle>
                        )}
                        <g transform="translate(44, 15)">
                          <rect
                            x="-26"
                            y="-9"
                            width="52"
                            height="16"
                            rx="8"
                            fill="#ffffff"
                            stroke="#e2e8f0"
                            strokeWidth="1"
                          />
                          <text
                            x="0"
                            y="2"
                            textAnchor="middle"
                            fontSize="9"
                            fill={evalActive ? '#2563eb' : '#64748b'}
                            fontFamily="ui-monospace, SFMono-Regular, monospace"
                          >
                            {evalActive ? '合并评测' : evalRun?.mergeCommit ? evalRun.mergeCommit.slice(0, 6) : 'E2E拦截'}
                          </text>
                        </g>
                      </svg>
                    </div>

                    {/* RIGHT NODE: Paired Automated E2E Test Gate Node */}
                    <div
                      role="button"
                      tabIndex={0}
                      data-testid={`eval-gate-node-${pr.id}`}
                      onClick={() => onEnterEval(pr.id, evalRun?.id)}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter' || e.key === ' ') {
                          e.preventDefault();
                          onEnterEval(pr.id, evalRun?.id);
                        }
                      }}
                      className={`spatial-card-swan group relative flex cursor-pointer flex-col justify-between rounded-2xl px-5 py-4 transition hover:-translate-y-0.5 hover:border-[#3f76ff]/45 ${
                        evalActive
                          ? 'spatial-node-working border-[#3f76ff]/45'
                          : evalRun?.status === 'failed' || evalRun?.status === 'error'
                          ? 'border-[#fecdd3]'
                          : evalRun?.status === 'passed'
                          ? 'border-[#a7f3d0]/80'
                          : ''
                      }`}
                    >
                      <div className="flex items-start justify-between gap-2.5">
                        <div className="flex min-w-0 items-center gap-2">
                          <span
                            className={`flex h-7 w-7 shrink-0 items-center justify-center rounded-xl border ${
                              evalActive
                                ? 'border-[#bfdbfe] bg-[#eff6ff] text-[#2563eb]'
                                : evalRun?.status === 'passed'
                                ? 'border-[#a7f3d0] bg-[#ecfdf5] text-[#047857]'
                                : evalRun?.status === 'failed' || evalRun?.status === 'error'
                                ? 'border-[#fecdd3] bg-[#fff1f2] text-[#be123c]'
                                : evalRun?.status === 'conflict'
                                ? 'border-[#fde68a] bg-[#fffbeb] text-[#b45309]'
                                : 'border-[#e2e8f0] bg-[#f8fafc] text-[#64748b]'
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
                                自动化 E2E 门禁
                              </span>
                              {evalRun && (
                                <span
                                  className={`rounded-full px-1.5 py-0.2 text-[9.5px] font-medium ${
                                    evalActive
                                      ? 'bg-[#eff6ff] text-[#1d4ed8]'
                                      : evalRun.status === 'passed'
                                      ? 'bg-[#ecfdf5] text-[#047857]'
                                      : evalRun.status === 'failed' || evalRun.status === 'error'
                                      ? 'bg-[#fff1f2] text-[#be123c]'
                                      : evalRun.status === 'conflict'
                                      ? 'bg-[#fffbeb] text-[#b45309]'
                                      : 'bg-[#f1f5f9] text-[#64748b]'
                                  }`}
                                >
                                  {evalRun.status === 'queued'
                                    ? '排队中'
                                    : evalRun.status === 'merging'
                                    ? '合并试跑中'
                                    : evalRun.status === 'preparing'
                                    ? '编译准备中'
                                    : evalRun.status === 'running'
                                    ? `运行中 ${passed + failed}/${total}`
                                    : evalRun.status === 'passed'
                                    ? `通过 ${passed}/${total}`
                                    : evalRun.status === 'failed'
                                    ? `拦截 ${failed} 失败`
                                    : evalRun.status === 'conflict'
                                    ? '合并冲突'
                                    : evalRun.status === 'canceled'
                                    ? '已中止'
                                    : '异常'}
                                </span>
                              )}
                            </div>
                            <div className="mt-0.5 truncate text-[11px] text-[#64748b]">
                              {evalRun
                                ? evalRun.phaseMessage || '点击查看实时用例与轨迹'
                                : '未执行 · 点击运行将拉取合并态代码实测'}
                            </div>
                          </div>
                        </div>

                        <button
                          type="button"
                          disabled={launching || evalActive}
                          data-testid={`btn-run-eval-${pr.id}`}
                          onClick={(e) => void handleTriggerPrEval(e, pr, 'diff')}
                          title={evalRun ? '重新执行合并态 E2E' : '启动合并态 E2E 测试'}
                          className={`inline-flex shrink-0 items-center gap-1 rounded-full border px-2.5 py-1 text-[11px] font-medium transition ${
                            evalActive
                              ? 'border-[#dbeafe] bg-[#eff6ff] text-[#2563eb]'
                              : 'border-[#e2e8f0] bg-white text-[#334155] hover:border-[#0f172a] hover:bg-[#0f172a] hover:text-white'
                          } disabled:opacity-55`}
                        >
                          {launching || evalActive ? (
                            <Loader2 className="h-3 w-3 animate-spin" />
                          ) : evalRun ? (
                            <RotateCcw className="h-3 w-3" />
                          ) : (
                            <Play className="h-3 w-3" />
                          )}
                          <span>{evalActive ? '运行中' : evalRun ? '重跑' : '运行 E2E'}</span>
                        </button>
                      </div>

                      {/* Live Mini Case Dots Strip + Timing Footer */}
                      <div className="mt-3 flex items-center justify-between gap-2 border-t border-[#f1f5f9] pt-2.5">
                        <div className="flex min-w-0 flex-wrap items-center gap-1.5">
                          {cases.length > 0 ? (
                            cases.slice(0, 10).map((c) => (
                              <span
                                key={c.caseId}
                                title={`${c.caseId} ${c.title} (${c.status})`}
                                className={`inline-flex items-center gap-1 rounded-full px-1.5 py-0.5 font-studio-mono text-[9.5px] ${
                                  c.status === 'passed'
                                    ? 'bg-[#ecfdf5] text-[#047857]'
                                    : c.status === 'failed'
                                    ? 'bg-[#fff1f2] text-[#be123c]'
                                    : c.status === 'running'
                                    ? 'bg-[#eff6ff] text-[#1d4ed8] animate-pulse'
                                    : 'bg-[#f8fafc] text-[#94a3b8]'
                                }`}
                              >
                                <span
                                  className={`h-1.5 w-1.5 rounded-full ${
                                    c.status === 'passed'
                                      ? 'bg-[#10b981]'
                                      : c.status === 'failed'
                                      ? 'bg-[#e11d48]'
                                      : c.status === 'running'
                                      ? 'bg-[#3f76ff]'
                                      : 'bg-[#cbd5e1]'
                                  }`}
                                />
                                {c.caseId.replace(/^E2E-/, '')}
                              </span>
                            ))
                          ) : (
                            <span className="text-[10.5px] text-[#94a3b8]">
                              {evalActive
                                ? '正在合成合并态并路由用例…'
                                : '点击节点进入实时 Case 剧场'}
                            </span>
                          )}
                        </div>

                        <div className="flex shrink-0 items-center gap-1.5 text-[10.5px] text-[#64748b]">
                          {evalRun?.summary?.durationMs ? (
                            <span className="font-studio-mono tabular-nums text-[#94a3b8]">
                              {formatDuration(evalRun.summary.durationMs)}
                            </span>
                          ) : null}
                          <span className="inline-flex items-center gap-0.5 font-medium text-[#3f76ff] opacity-85 transition group-hover:opacity-100">
                            详情
                            <ArrowUpRight className="h-3 w-3" />
                          </span>
                        </div>
                      </div>
                    </div>
                  </div>
                );
              })}

              {visiblePrs.length === 0 && (
                <div className="spatial-card-swan rounded-2xl py-14 text-center text-xs text-[#94a3b8]">
                  {status === 'connected'
                    ? '当前筛选条件下暂无 Pull Request'
                    : '绑定并同步仓库后，此处将呈现 PR 节点与配对的合并态 E2E 自动化测试门禁'}
                </div>
              )}
            </div>

            {filteredPrs.length > 12 && (
              <div className="pt-1 text-center">
                <button
                  type="button"
                  onClick={() => setShowAllPrs((v) => !v)}
                  className="rounded-full border border-[#e2e8f0] bg-white px-4 py-1.5 text-xs font-medium text-[#64748b] transition hover:border-[#94a3b8] hover:text-[#0f172a]"
                >
                  {showAllPrs
                    ? '收起部分 PR'
                    : `展开全部 ${filteredPrs.length} 条 Pull Requests`}
                </button>
              </div>
            )}
          </div>
        ) : (
          /* SECTION 2: Active Branches & Recent Commits */
          <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
            <section className="spatial-card-swan rounded-2xl p-6">
              <div className="flex items-center justify-between border-b border-[#f1f5f9] pb-3.5">
                <div className="flex items-center gap-2 text-[13px] font-semibold text-[#0f172a]">
                  <GitBranch className="h-4 w-4 text-[#3f76ff]" strokeWidth={1.7} />
                  活跃分支脉搏
                </div>
                <span className="font-studio-mono text-[11px] text-[#94a3b8] tabular-nums">
                  {branches.length}
                </span>
              </div>

              <div className="mt-2 divide-y divide-[#f1f5f9]">
                {branches.slice(0, 15).map((b) => (
                  <div key={b.name} className="py-3">
                    <div className="flex items-center justify-between gap-2">
                      <div className="flex min-w-0 items-center gap-1.5">
                        <span className="font-studio-mono truncate text-[12px] font-medium text-[#0f172a]">
                          {b.name}
                        </span>
                        {b.isDefault && (
                          <span className="shrink-0 rounded-full bg-[#eff6ff] px-1.5 py-0.5 text-[9.5px] font-medium text-[#2563eb]">
                            默认
                          </span>
                        )}
                        {b.associatedPrState && (
                          <span
                            className={`shrink-0 rounded-full px-1.5 py-0.5 text-[9.5px] font-medium ${
                              b.associatedPrState === 'OPEN'
                                ? 'bg-[#ecfeff] text-[#0e7490]'
                                : 'bg-[#f5f3ff] text-[#6d28d9]'
                            }`}
                          >
                            PR #{b.associatedPrId} {b.associatedPrState}
                          </span>
                        )}
                      </div>
                      {b.latestCommit && (
                        <span className="font-studio-mono shrink-0 text-[10.5px] text-[#94a3b8]">
                          {b.latestCommit}
                        </span>
                      )}
                    </div>

                    {b.latestCommitMessage && (
                      <p className="mt-1 truncate text-[11.5px] text-[#475569]">
                        {b.latestCommitMessage}
                      </p>
                    )}

                    {(b.latestCommitAuthor || b.latestCommitAt) && (
                      <div className="mt-1 flex items-center gap-1.5 text-[10.5px] text-[#94a3b8]">
                        {b.latestCommitAuthor && <span>{shortPersonName(b.latestCommitAuthor)}</span>}
                        {b.latestCommitAuthor && b.latestCommitAt && <span>·</span>}
                        {b.latestCommitAt && (
                          <span className="tabular-nums">{formatRelativeTime(b.latestCommitAt)}</span>
                        )}
                      </div>
                    )}

                    {renderTaskPills(b.linkedTaskIds)}
                  </div>
                ))}

                {branches.length === 0 && (
                  <p className="py-8 text-center text-xs text-[#94a3b8]">
                    连接仓库后实时展示分支与最新提交
                  </p>
                )}
              </div>
            </section>

            <section className="spatial-card-swan rounded-2xl p-6">
              <div className="flex items-center justify-between border-b border-[#f1f5f9] pb-3.5">
                <div className="flex items-center gap-2 text-[13px] font-semibold text-[#0f172a]">
                  <GitCommitHorizontal className="h-4 w-4 text-[#64748b]" strokeWidth={1.7} />
                  最新提交记录
                </div>
                <span className="font-studio-mono text-[11px] text-[#94a3b8] tabular-nums">
                  {commits.length}
                </span>
              </div>

              <div className="mt-2 divide-y divide-[#f1f5f9]">
                {visibleCommits.map((c) => (
                  <div key={c.hash} className="py-2.5">
                    <div className="flex items-start justify-between gap-2.5">
                      <span
                        title={c.message}
                        className="line-clamp-2 text-[12px] leading-snug font-medium text-[#1e293b]"
                      >
                        {c.message}
                      </span>
                      <span className="font-studio-mono shrink-0 rounded bg-[#f8fafc] px-1.5 py-0.5 text-[10.5px] text-[#64748b]">
                        {c.hash}
                      </span>
                    </div>

                    <div className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-1 text-[10.5px] text-[#94a3b8]">
                      <span>{shortPersonName(c.author)}</span>
                      {c.date && (
                        <>
                          <span>·</span>
                          <span className="tabular-nums">{formatRelativeTime(c.date)}</span>
                        </>
                      )}
                      {c.branchHints && c.branchHints.length > 0 && (
                        <>
                          <span>·</span>
                          <span className="font-studio-mono max-w-[160px] truncate text-[#64748b]">
                            {c.branchHints[0]}
                          </span>
                        </>
                      )}
                    </div>

                    {renderTaskPills(c.linkedTaskIds)}
                  </div>
                ))}

                {commits.length === 0 && (
                  <p className="py-8 text-center text-xs text-[#94a3b8]">
                    连接仓库后实时展示提交轨迹
                  </p>
                )}
              </div>

              {commits.length > 12 && (
                <div className="mt-2 border-t border-[#f1f5f9] pt-2.5 text-center">
                  <button
                    type="button"
                    onClick={() => setShowAllCommits((v) => !v)}
                    className="text-xs font-medium text-[#64748b] transition hover:text-[#0f172a]"
                  >
                    {showAllCommits ? '收起提交列表' : `展开全部 ${commits.length} 条提交`}
                  </button>
                </div>
              )}
            </section>
          </div>
        )}
      </div>
    </div>
  );
}
