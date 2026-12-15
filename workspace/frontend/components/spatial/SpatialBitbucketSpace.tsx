'use client';

import React, { useState } from 'react';
import {
  ArrowUpRight,
  CheckCircle2,
  GitBranch,
  GitCommitHorizontal,
  GitPullRequest,
  Loader2,
  RefreshCw,
  Settings2,
} from 'lucide-react';
import { toast } from 'sonner';
import type {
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
  const [syncing, setSyncing] = useState(false);
  const [editingConfig, setEditingConfig] = useState(
    !node?.config?.projectKey || !node?.config?.repoSlug
  );
  const [saving, setSaving] = useState(false);

  const [baseUrl, setBaseUrl] = useState<string>(node?.config?.baseUrl || '');
  const [projectKey, setProjectKey] = useState<string>(node?.config?.projectKey || '');
  const [repoSlug, setRepoSlug] = useState<string>(node?.config?.repoSlug || '');
  const [defaultBranch, setDefaultBranch] = useState<string>(node?.config?.defaultBranch || 'main');
  const [tokenEnv, setTokenEnv] = useState<string>(node?.config?.tokenEnv || 'BITBUCKET_TOKEN');

  if (!node) {
    return (
      <div className="spatial-universe flex h-full items-center justify-center text-sm text-[#64748b]">
        未找到该 Bitbucket 节点，返回上一层即可查看全景数据流。
      </div>
    );
  }

  const taskMap = new Map(tasks.map((t) => [t.id, t]));
  const status = syncData?.status || 'awaiting_config';
  const prs = syncData?.pullRequests || [];
  const branches = syncData?.branches || [];
  const commits = syncData?.commits || [];

  const handleSync = async () => {
    setSyncing(true);
    try {
      const res = await studioApi.syncConnector(slug, node.id);
      onRefreshed();
      if (res.data?.status === 'connected') {
        toast.success(res.data.message || '同步完成');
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
    setSaving(true);
    try {
      const res = await studioApi.updateConnectorConfig(slug, node.id, {
        config: {
          baseUrl: baseUrl.trim(),
          projectKey: projectKey.trim(),
          repoSlug: repoSlug.trim(),
          defaultBranch: defaultBranch.trim() || 'main',
          tokenEnv: tokenEnv.trim() || 'BITBUCKET_TOKEN',
        },
      });
      onRefreshed();
      setEditingConfig(false);
      if (res.data?.status === 'connected') {
        toast.success(res.data.message || '连接并同步成功');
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
              {t && <span className="max-w-[120px] truncate text-[#64748b]">{t.handwritten_summary}</span>}
              <ArrowUpRight className="h-2.5 w-2.5 text-[#94a3b8]" />
            </button>
          );
        })}
      </div>
    );
  };

  return (
    <div className="spatial-universe moot-scroll relative h-full w-full overflow-y-auto px-6 pb-40 pt-20">
      <div className="mx-auto max-w-[1040px] space-y-6">
        {/* Top Luminous Repository Floating Sheet */}
        <section
          data-working={working ? 'true' : 'false'}
          className={`spatial-card relative rounded-2xl px-7 py-6 ${
            working
              ? 'spatial-node-working'
              : recentlyUpdated
              ? 'spatial-node-updated'
              : ''
          }`}
        >
          <div className="flex flex-wrap items-center justify-between gap-4">
            <div className="flex items-center gap-3">
              <span className="flex h-10 w-10 items-center justify-center rounded-2xl bg-[#ecfeff] text-[#0891b2]">
                <GitBranch className="h-5 w-5" />
              </span>
              <div>
                <div className="flex items-center gap-2.5">
                  <h1 className="text-lg font-semibold tracking-tight text-[#0f172a]">
                    {node.title}
                  </h1>
                  <span
                    className={`inline-flex items-center gap-1 rounded-full px-2.5 py-0.5 text-[11px] font-medium ${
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
                        ? 'Server 已连接'
                        : 'Cloud 已连接'
                      : status === 'error'
                      ? '连接异常'
                      : '待绑定仓库'}
                  </span>
                </div>
                <div className="mt-0.5 flex items-center gap-2 text-xs text-[#64748b]">
                  <span className="font-studio-mono">
                    {syncData?.repoDisplay || node.subtitle || '未绑定仓库'}
                  </span>
                  <span>·</span>
                  <span>主分支 {syncData?.defaultBranch || node.config?.defaultBranch || 'main'}</span>
                  {syncData?.syncedAt && (
                    <>
                      <span>·</span>
                      <span>更新于 {new Date(syncData.syncedAt).toLocaleTimeString()}</span>
                    </>
                  )}
                </div>
              </div>
            </div>

            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => setEditingConfig((v) => !v)}
                className="inline-flex items-center gap-1.5 rounded-full border border-[#e2e8f0] bg-white px-3.5 py-1.5 text-xs font-medium text-[#475569] transition hover:border-[#0891b2] hover:text-[#0f172a]"
              >
                <Settings2 className="h-3.5 w-3.5" />
                仓库配置
              </button>
              <button
                type="button"
                disabled={syncing}
                onClick={() => void handleSync()}
                className="inline-flex items-center gap-1.5 rounded-full bg-[#0891b2] px-4 py-1.5 text-xs font-medium text-white transition hover:bg-[#0e7490] disabled:opacity-45"
              >
                {syncing ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                ) : (
                  <RefreshCw className="h-3.5 w-3.5" />
                )}
                同步
              </button>
            </div>
          </div>

          {syncData?.message && (
            <p className="mt-3.5 text-xs leading-relaxed text-[#64748b]">{syncData.message}</p>
          )}

          {/* Clean Inline Repository Connection Form */}
          {editingConfig && (
            <form
              onSubmit={(e) => void handleSaveConfig(e)}
              className="mt-5 grid grid-cols-1 gap-3.5 border-t border-[#f1f5f9] pt-5 sm:grid-cols-2"
            >
              <label className="space-y-1 text-xs">
                <span className="text-[#64748b]">Bitbucket 地址（留空为 Cloud，自建填根域名）</span>
                <input
                  type="text"
                  value={baseUrl}
                  onChange={(e) => setBaseUrl(e.target.value)}
                  placeholder="https://bitbucket.company.com"
                  className="font-studio-mono w-full rounded-xl border border-[#e2e8f0] bg-[#f8fafc] px-3 py-2 text-xs text-[#0f172a] focus:border-[#0891b2] focus:bg-white focus:outline-none"
                />
              </label>

              <label className="space-y-1 text-xs">
                <span className="text-[#64748b]">Workspace / Project Key</span>
                <input
                  type="text"
                  value={projectKey}
                  onChange={(e) => setProjectKey(e.target.value)}
                  placeholder="MOOT"
                  className="font-studio-mono w-full rounded-xl border border-[#e2e8f0] bg-[#f8fafc] px-3 py-2 text-xs text-[#0f172a] focus:border-[#0891b2] focus:bg-white focus:outline-none"
                />
              </label>

              <label className="space-y-1 text-xs">
                <span className="text-[#64748b]">仓库 Slug</span>
                <input
                  type="text"
                  value={repoSlug}
                  onChange={(e) => setRepoSlug(e.target.value)}
                  placeholder="spark-order-hub"
                  className="font-studio-mono w-full rounded-xl border border-[#e2e8f0] bg-[#f8fafc] px-3 py-2 text-xs text-[#0f172a] focus:border-[#0891b2] focus:bg-white focus:outline-none"
                />
              </label>

              <div className="grid grid-cols-2 gap-3">
                <label className="space-y-1 text-xs">
                  <span className="text-[#64748b]">默认分支</span>
                  <input
                    type="text"
                    value={defaultBranch}
                    onChange={(e) => setDefaultBranch(e.target.value)}
                    placeholder="main"
                    className="font-studio-mono w-full rounded-xl border border-[#e2e8f0] bg-[#f8fafc] px-3 py-2 text-xs text-[#0f172a] focus:border-[#0891b2] focus:bg-white focus:outline-none"
                  />
                </label>
                <label className="space-y-1 text-xs">
                  <span className="text-[#64748b]">Token 环境变量</span>
                  <input
                    type="text"
                    value={tokenEnv}
                    onChange={(e) => setTokenEnv(e.target.value)}
                    placeholder="BITBUCKET_TOKEN"
                    className="font-studio-mono w-full rounded-xl border border-[#e2e8f0] bg-[#f8fafc] px-3 py-2 text-xs text-[#0f172a] focus:border-[#0891b2] focus:bg-white focus:outline-none"
                  />
                </label>
              </div>

              <div className="flex items-center justify-end gap-2 sm:col-span-2">
                <button
                  type="button"
                  onClick={() => setEditingConfig(false)}
                  className="rounded-full px-3.5 py-1.5 text-xs text-[#64748b] hover:bg-[#f1f5f9]"
                >
                  取消
                </button>
                <button
                  type="submit"
                  disabled={saving}
                  className="inline-flex items-center gap-1.5 rounded-full bg-[#0f172a] px-4 py-1.5 text-xs font-medium text-white hover:bg-[#1e293b] disabled:opacity-45"
                >
                  {saving ? (
                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  ) : (
                    <CheckCircle2 className="h-3.5 w-3.5" />
                  )}
                  保存并测试连接
                </button>
              </div>
            </form>
          )}
        </section>

        {/* Two-Column Spatial PRs & Branches / Commits */}
        <div className="grid grid-cols-1 gap-6 lg:grid-cols-[1.35fr_1fr]">
          {/* Open Pull Requests */}
          <section className="spatial-card rounded-2xl p-6">
            <div className="flex items-center justify-between border-b border-[#f1f5f9] pb-3.5">
              <div className="flex items-center gap-2 text-xs font-semibold text-[#0f172a]">
                <GitPullRequest className="h-4 w-4 text-[#0891b2]" />
                开放 Pull Requests
              </div>
              <span className="font-studio-mono text-[11px] text-[#94a3b8]">{prs.length}</span>
            </div>

            <div className="mt-4 space-y-2.5">
              {prs.map((pr) => (
                <div
                  key={pr.id}
                  className="rounded-xl border border-[#f1f5f9] bg-[#f8fafc]/75 p-3.5"
                >
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <div className="flex items-center gap-2 text-xs font-medium text-[#0f172a]">
                        <span className="font-studio-mono text-[11px] text-[#0891b2]">#{pr.id}</span>
                        <span className="truncate">{pr.title}</span>
                      </div>
                      <div className="mt-1 flex items-center gap-2 font-studio-mono text-[10.5px] text-[#64748b]">
                        <span>{pr.sourceBranch}</span>
                        <span>→</span>
                        <span>{pr.targetBranch}</span>
                        <span>·</span>
                        <span className="font-sans">{pr.author}</span>
                      </div>
                    </div>
                    {pr.url && (
                      <a
                        href={pr.url}
                        target="_blank"
                        rel="noreferrer"
                        className="shrink-0 rounded-md p-1 text-[#64748b] hover:bg-white hover:text-[#0891b2]"
                      >
                        <ArrowUpRight className="h-3.5 w-3.5" />
                      </a>
                    )}
                  </div>
                  {renderTaskPills(pr.linkedTaskIds)}
                </div>
              ))}
              {prs.length === 0 && (
                <p className="py-10 text-center text-xs text-[#94a3b8]">
                  暂无开放 PR，分支或提交包含 <code className="font-studio-mono">T-004</code> 将自动关联任务卡
                </p>
              )}
            </div>
          </section>

          {/* Branches & Recent Commits */}
          <div className="space-y-6">
            <section className="spatial-card rounded-2xl p-6">
              <div className="flex items-center justify-between border-b border-[#f1f5f9] pb-3.5">
                <div className="flex items-center gap-2 text-xs font-semibold text-[#0f172a]">
                  <GitBranch className="h-4 w-4 text-[#3f76ff]" />
                  活跃分支
                </div>
                <span className="font-studio-mono text-[11px] text-[#94a3b8]">
                  {branches.length}
                </span>
              </div>
              <div className="mt-3.5 space-y-2">
                {branches.slice(0, 6).map((b) => (
                  <div
                    key={b.name}
                    className="rounded-xl bg-[#f8fafc] px-3 py-2 text-xs"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-studio-mono truncate text-[11.5px] font-medium text-[#0f172a]">
                        {b.name}
                      </span>
                      {b.latestCommit && (
                        <span className="font-studio-mono shrink-0 text-[10.5px] text-[#94a3b8]">
                          {b.latestCommit}
                        </span>
                      )}
                    </div>
                    {renderTaskPills(b.linkedTaskIds)}
                  </div>
                ))}
              </div>
            </section>

            <section className="spatial-card rounded-2xl p-6">
              <div className="flex items-center justify-between border-b border-[#f1f5f9] pb-3.5">
                <div className="flex items-center gap-2 text-xs font-semibold text-[#0f172a]">
                  <GitCommitHorizontal className="h-4 w-4 text-[#64748b]" />
                  最近提交
                </div>
                <span className="font-studio-mono text-[11px] text-[#94a3b8]">
                  {commits.length}
                </span>
              </div>
              <div className="mt-3.5 space-y-2">
                {commits.slice(0, 5).map((c) => (
                  <div key={c.hash} className="rounded-xl bg-[#f8fafc] px-3 py-2 text-xs">
                    <div className="flex items-center justify-between gap-2">
                      <span className="truncate font-medium text-[#1e293b]">{c.message}</span>
                      <span className="font-studio-mono shrink-0 text-[10.5px] text-[#94a3b8]">
                        {c.hash}
                      </span>
                    </div>
                    <div className="mt-0.5 text-[10.5px] text-[#94a3b8]">{c.author}</div>
                    {renderTaskPills(c.linkedTaskIds)}
                  </div>
                ))}
                {commits.length === 0 && (
                  <p className="py-5 text-center text-xs text-[#94a3b8]">连接仓库后实时展示提交</p>
                )}
              </div>
            </section>
          </div>
        </div>
      </div>
    </div>
  );
}
