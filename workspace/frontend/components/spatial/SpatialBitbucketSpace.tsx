'use client';

import React, { useEffect, useMemo, useState } from 'react';
import {
  AlertCircle,
  ArrowUpRight,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Clock,
  ExternalLink,
  GitBranch,
  GitCommitHorizontal,
  GitMerge,
  GitPullRequest,
  KeyRound,
  Loader2,
  MessageSquare,
  RefreshCw,
  Settings2,
  ShieldCheck,
  XCircle,
} from 'lucide-react';
import { toast } from 'sonner';
import type {
  BitbucketPullRequest,
  BitbucketReviewer,
  BitbucketSyncData,
  SpatialFlowNode,
  TaskMemo,
} from '@/lib/moot-studio-types';
import { studioApi } from '@/lib/moot-studio-api';
import { PlaneStatusIcon } from '../studio/PlaneStatusIcon';

interface SpatialBitbucketSpaceProps {
  slug: string;
  node: SpatialFlowNode | null;
  syncData?: BitbucketSyncData | null;
  tasks: TaskMemo[];
  working: boolean;
  recentlyUpdated: boolean;
  onEnterTask: (taskId: string) => void;
  onRefreshed: () => void;
}

type PrFilterTab = 'ALL' | 'OPEN' | 'MERGED' | 'DECLINED';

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

function shortPersonName(name: string): string {
  const trimmed = (name || '').trim();
  if (!trimmed) return '未知';
  // Prefer readable Chinese or short handle for patterns like "Levy.Xie-解安森"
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
    if (baseUrl.trim()) {
      return `简写路径 · 将请求 ${baseUrl.trim()}`;
    }
    if (serverHostHint) {
      return `简写路径 · 将使用服务端默认地址（${serverHostHint}）`;
    }
    return '简写路径 · 未填服务地址时默认请求 Bitbucket Cloud';
  }
  return null;
}

export function SpatialBitbucketSpace({
  slug,
  node,
  syncData,
  tasks,
  working,
  recentlyUpdated,
  onEnterTask,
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

  const [prFilter, setPrFilter] = useState<PrFilterTab>('ALL');
  const [showAllPrs, setShowAllPrs] = useState(false);
  const [showAllCommits, setShowAllCommits] = useState(false);

  useEffect(() => {
    const cfg = node?.config || {};
    const combined = [cfg.projectKey, cfg.repoSlug].filter(Boolean).join('/');
    setRepoInput(combined);
    setBaseUrl(cfg.baseUrl || '');
    setDefaultBranch(cfg.defaultBranch || '');
    setUsername(cfg.username || '');
    setTokenInput('');
    setPasswordInput('');
    setClearNodeToken(false);
  }, [node?.id, node?.config?.projectKey, node?.config?.repoSlug, node?.config?.baseUrl, node?.config?.defaultBranch]);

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

  const filteredPrs = useMemo(() => {
    if (prFilter === 'ALL') return prs;
    return prs.filter((p) => p.state.toUpperCase() === prFilter);
  }, [prs, prFilter]);

  if (!node) {
    return (
      <div className="spatial-universe flex h-full items-center justify-center text-sm text-[#64748b]">
        未找到该 Bitbucket 节点，返回上一层即可查看全景数据流。
      </div>
    );
  }

  const visiblePrs = showAllPrs ? filteredPrs : filteredPrs.slice(0, 12);
  const visibleCommits = showAllCommits ? commits : commits.slice(0, 10);

  const repoDisplayText = formatRepoTitle(
    syncData?.repoDisplay || initialRepoInput || node.subtitle
  );
  const browseUrl = syncData?.browseUrl || syncData?.repo?.browseUrl;
  const inputHint = previewInputHint(repoInput, baseUrl, serverDefaultBaseUrlHint);

  const handleSync = async () => {
    setSyncing(true);
    try {
      const res = await studioApi.syncConnector(slug, node.id);
      onRefreshed();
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
              onClick={() => onEnterTask(tid)}
              className="inline-flex items-center gap-1 rounded-full border border-[#e2e8f0] bg-white px-2 py-0.5 text-[10.5px] font-medium text-[#334155] transition hover:border-[#0891b2] hover:text-[#0891b2]"
            >
              {t && <PlaneStatusIcon status={t.status} className="h-2.5 w-2.5" />}
              <span className="font-studio-mono whitespace-nowrap">{tid}</span>
              {t && (
                <span className="max-w-[160px] truncate text-[#64748b]">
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
    const visible = reviewers.slice(0, 5);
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
          const titleText = `${rv.name} · ${
            isApproved ? '已批准' : needsWork ? '需修改' : '待评审'
          }`;
          return (
            <span
              key={`${rv.slug || rv.name}-${idx}`}
              title={titleText}
              className="inline-flex items-center gap-1 rounded-full border border-[#eef2f6] bg-white px-2 py-0.5 text-[10.5px] text-[#475569]"
            >
              <span className={`h-1.5 w-1.5 shrink-0 rounded-full ${dotColor}`} />
              <span className="max-w-[84px] truncate">{shortPersonName(rv.name)}</span>
            </span>
          );
        })}
        {extra > 0 && (
          <span
            title={reviewers
              .slice(5)
              .map((r) => `${r.name} (${r.status})`)
              .join('、')}
            className="rounded-full bg-[#f8fafc] px-1.5 py-0.5 text-[10px] text-[#64748b] tabular-nums"
          >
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
      <div className="mx-auto max-w-[1100px] space-y-6">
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
                绑定配置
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

          {/* Economist-style Quiet Metric Strip */}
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
                  <span className="text-[11.5px] text-[#64748b]">已合并 PR</span>
                </div>
                <div className="flex items-baseline gap-2">
                  <span className="font-studio-mono text-lg font-semibold text-[#0f172a] tabular-nums">
                    {branches.length}
                  </span>
                  <span className="text-[11.5px] text-[#64748b]">活跃分支</span>
                </div>
                <div className="flex items-baseline gap-2">
                  <span className="font-studio-mono text-lg font-semibold text-[#0f172a] tabular-nums">
                    {commits.length}
                  </span>
                  <span className="text-[11.5px] text-[#64748b]">最近提交</span>
                </div>
              </div>

              <div className="flex items-center gap-1.5 text-[11px] text-[#94a3b8]">
                <ShieldCheck className="h-3.5 w-3.5 text-[#10b981]" />
                <span>
                  {hasNodeToken
                    ? '节点独立凭证'
                    : usingServerToken
                    ? '服务端 Bearer Token'
                    : '匿名访问'}
                </span>
                {serverDefaultBaseUrlHint && syncData?.mode === 'server' && (
                  <>
                    <span>·</span>
                    <span className="font-studio-mono">{serverDefaultBaseUrlHint}</span>
                  </>
                )}
              </div>
            </div>
          )}

          {/* Quiet Left-Bar Diagnostic Callout on Error (Zero Raw HTML!) */}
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

          {/* Serene Inline Binding Configuration Sheet */}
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
                    placeholder="如 PROJECT/repo、~username/repo 或粘贴完整 Bitbucket 仓库链接"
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

              {/* Optional Advanced Row (Default branch & Basic Auth) */}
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

        {/* Two-Column Gallery Canvas: Pull Requests + Branch/Commit Pulse */}
        <div className="grid grid-cols-1 gap-6 lg:grid-cols-[1.45fr_1fr]">
          {/* Left Sheet: Pull Requests */}
          <section className="spatial-card-swan rounded-2xl p-6">
            <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[#f1f5f9] pb-4">
              <div className="flex items-center gap-2 text-[13px] font-semibold text-[#0f172a]">
                <GitPullRequest className="h-4 w-4 text-[#0891b2]" strokeWidth={1.7} />
                Pull Requests
              </div>

              <div className="flex items-center gap-1">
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

            <div className="divide-y divide-[#f1f5f9]">
              {visiblePrs.map((pr) => (
                <article
                  key={pr.id}
                  className="-mx-2 rounded-xl px-2 py-3.5 transition hover:bg-[#fafbfc]"
                >
                  <div className="flex items-start justify-between gap-3">
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center gap-2">
                        {renderPrStatePill(pr.state)}
                        <span className="font-studio-mono shrink-0 text-[11px] text-[#94a3b8]">
                          #{pr.id}
                        </span>
                        {pr.url ? (
                          <a
                            href={pr.url}
                            target="_blank"
                            rel="noreferrer"
                            title={pr.title}
                            className="truncate text-[13px] font-medium text-[#0f172a] transition hover:text-[#0891b2]"
                          >
                            {pr.title}
                          </a>
                        ) : (
                          <span
                            title={pr.title}
                            className="truncate text-[13px] font-medium text-[#0f172a]"
                          >
                            {pr.title}
                          </span>
                        )}
                      </div>

                      <div className="mt-1.5 flex flex-wrap items-center gap-x-2 gap-y-1 text-[11px] text-[#64748b]">
                        <span className="font-studio-mono max-w-[240px] truncate text-[#475569]">
                          {pr.sourceBranch}
                        </span>
                        <span className="text-[#cbd5e1]">→</span>
                        <span className="font-studio-mono text-[#475569]">{pr.targetBranch}</span>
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

                      {renderReviewerBadges(pr.reviewers)}
                      {renderTaskPills(pr.linkedTaskIds)}
                    </div>

                    {pr.url && (
                      <a
                        href={pr.url}
                        target="_blank"
                        rel="noreferrer"
                        title="在 Bitbucket 打开此 PR"
                        className="mt-0.5 shrink-0 rounded-lg p-1.5 text-[#94a3b8] transition hover:bg-white hover:text-[#0891b2]"
                      >
                        <ArrowUpRight className="h-3.5 w-3.5" />
                      </a>
                    )}
                  </div>
                </article>
              ))}

              {visiblePrs.length === 0 && (
                <div className="py-12 text-center text-xs text-[#94a3b8]">
                  {status === 'connected'
                    ? '当前筛选条件下暂无 Pull Request'
                    : '绑定并同步仓库后，此处将实时展示 Open / Merged Pull Requests 与评审进度'}
                </div>
              )}
            </div>

            {filteredPrs.length > 12 && (
              <div className="mt-3 border-t border-[#f1f5f9] pt-3 text-center">
                <button
                  type="button"
                  onClick={() => setShowAllPrs((v) => !v)}
                  className="text-xs font-medium text-[#64748b] transition hover:text-[#0f172a]"
                >
                  {showAllPrs
                    ? '收起部分 PR'
                    : `展开全部 ${filteredPrs.length} 条 Pull Requests`}
                </button>
              </div>
            )}
          </section>

          {/* Right Column: Active Branches & Recent Commits */}
          <div className="space-y-6">
            {/* Active Branches */}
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
                {branches.slice(0, 10).map((b) => (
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

            {/* Recent Commits */}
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

              {commits.length > 10 && (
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
        </div>
      </div>
    </div>
  );
}
