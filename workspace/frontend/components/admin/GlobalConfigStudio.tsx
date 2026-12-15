'use client';

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Activity,
  AlertTriangle,
  ArrowLeft,
  ArrowUp,
  ArrowUpRight,
  BookOpen,
  Boxes,
  CheckCircle2,
  ClipboardList,
  Clock,
  Compass,
  Database,
  Eye,
  FileCode2,
  FileText,
  GitBranch,
  GitCommitHorizontal,
  GitMerge,
  GitPullRequest,
  Inbox,
  Kanban,
  Layers,
  Loader2,
  Palette,
  Plug,
  Plus,
  ShieldCheck,
  SlidersHorizontal,
  Sparkles,
  Trash2,
  Webhook,
  X,
} from 'lucide-react';
import { studioApi } from '@/lib/moot-studio-api';
import type {
  AdminStudioSection,
  BlueprintAssemblyJob,
  ComponentBlueprint,
  ConnectorCatalogItem,
  NodeRecord,
  VisualSpaceConfig,
} from '@/lib/moot-studio-types';
import {
  SandboxedSpatialRenderer,
  computeRecordStats,
  normalizeMockRecords,
} from '../spatial/SandboxedSpatialRenderer';

interface Props {
  onExit: () => void;
  onBlueprintsChanged?: () => void;
}

const ACCENT_TOP: Record<string, string> = {
  blue: '#3B82F6',
  emerald: '#10B981',
  amber: '#F59E0B',
  violet: '#8B5CF6',
  cyan: '#06B6D4',
  slate: '#64748B',
  rose: '#F43F5E',
};

const ACCENT_SOFT: Record<string, string> = {
  blue: 'bg-blue-50 text-blue-600',
  emerald: 'bg-emerald-50 text-emerald-600',
  amber: 'bg-amber-50 text-amber-600',
  violet: 'bg-violet-50 text-violet-600',
  cyan: 'bg-cyan-50 text-cyan-600',
  slate: 'bg-slate-100 text-slate-600',
  rose: 'bg-rose-50 text-rose-600',
};

const ICON_MAP: Record<string, React.ComponentType<any>> = {
  'book-open': BookOpen,
  compass: Compass,
  inbox: Inbox,
  kanban: Kanban,
  'git-branch': GitBranch,
  'git-pull-request': GitPullRequest,
  'git-merge': GitMerge,
  layers: Layers,
  boxes: Boxes,
  'check-circle': CheckCircle2,
  'shield-check': ShieldCheck,
  'file-text': FileText,
  'clipboard-list': ClipboardList,
  palette: Palette,
  activity: Activity,
  webhook: Webhook,
  sparkles: Sparkles,
  plug: Plug,
};

function renderIcon(name: string, className = 'w-4 h-4') {
  const Icon = ICON_MAP[name] || Sparkles;
  return <Icon className={className} />;
}

export const BlueprintIcon: React.FC<{ name?: string; className?: string }> = ({
  name,
  className = 'w-4 h-4',
}) => renderIcon(name || 'sparkles', className);

/**
 * Rich realistic live preview for Built-in Blueprints (both Canvas Surface & Interior Space)
 */
const BuiltinLivePreview: React.FC<{
  blueprint: ComponentBlueprint;
  mode: 'surface' | 'interior';
}> = ({ blueprint, mode }) => {
  const mock = blueprint.previewMock || {};
  const topColor = ACCENT_TOP[blueprint.accent] || '#3B82F6';

  if (blueprint.id === 'bitbucket') {
    const prs: any[] = mock.pullRequests || [];
    const branches: string[] = mock.branches || [];
    const commits: any[] = mock.commits || [];
    if (mode === 'surface') {
      return (
        <div
          className="w-[316px] overflow-hidden rounded-[22px] border border-slate-200/80 bg-white/95 shadow-[0_18px_48px_-22px_rgba(15,23,42,0.16)]"
          style={{ borderTop: `3px solid ${topColor}` }}
        >
          <div className="p-5">
            <div className="flex items-center gap-3">
              <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-cyan-50 text-cyan-600">
                <GitBranch className="h-4 w-4" />
              </div>
              <div className="min-w-0 flex-1">
                <div className="truncate text-[14px] font-semibold text-slate-900">{blueprint.name}</div>
                <div className="truncate font-mono text-[11px] text-slate-400">
                  {mock.repoFullName || 'spark-team/order-hub'}
                </div>
              </div>
              <span className="inline-flex items-center gap-1 rounded-full bg-emerald-50 px-2 py-0.5 text-[10.5px] font-medium text-emerald-700">
                <span className="h-1.5 w-1.5 rounded-full bg-emerald-500" />
                已同步
              </span>
            </div>
            <div className="mt-4 space-y-2">
              {prs.slice(0, 2).map((pr) => (
                <div key={pr.id} className="rounded-xl bg-slate-50/90 px-3 py-2">
                  <div className="flex items-center justify-between gap-2 text-[11.5px] font-medium text-slate-800">
                    <span className="truncate">{pr.title}</span>
                    <span className="shrink-0 font-mono text-[10px] text-cyan-700">{pr.id}</span>
                  </div>
                  <div className="mt-1 flex items-center gap-2 text-[10.5px] text-slate-400">
                    <span>{pr.author}</span>
                    <span>·</span>
                    <span className="truncate font-mono">{pr.sourceBranch}</span>
                  </div>
                </div>
              ))}
            </div>
            <div className="mt-4 flex items-center justify-between text-[11px] text-slate-400">
              <span>{prs.length} 开放 PR · {branches.length} 分支</span>
              <span className="inline-flex items-center gap-0.5 text-cyan-600 font-medium">
                进入仓库 <ArrowUpRight className="h-3 w-3" />
              </span>
            </div>
          </div>
        </div>
      );
    }

    return (
      <div className="w-full max-w-4xl space-y-5">
        <div className="flex flex-wrap items-center justify-between gap-4 rounded-[22px] border border-slate-200/75 bg-white/92 px-6 py-4 shadow-[0_14px_38px_-22px_rgba(15,23,42,0.12)]">
          <div className="flex items-center gap-3.5">
            <div className="flex h-10 w-10 items-center justify-center rounded-2xl bg-cyan-50 text-cyan-600">
              <GitBranch className="h-5 w-5" />
            </div>
            <div>
              <div className="flex items-center gap-2">
                <h3 className="text-[16px] font-semibold text-slate-900">{mock.repoFullName || 'spark-team/order-hub'}</h3>
                <span className="rounded-full bg-emerald-50 px-2.5 py-0.5 text-[11px] font-medium text-emerald-700">
                  Cloud 已连接
                </span>
              </div>
              <div className="mt-0.5 text-[12px] text-slate-400">
                主干分支 <span className="font-mono text-slate-600">{mock.defaultBranch || 'main'}</span> · 自动解析 T-xxx 任务关联
              </div>
            </div>
          </div>
          <div className="flex items-center gap-6">
            <div>
              <div className="text-[11px] text-slate-400">开放 PR</div>
              <div className="text-[22px] font-light text-slate-800 tabular-nums">{prs.length}</div>
            </div>
            <div>
              <div className="text-[11px] text-slate-400">活跃分支</div>
              <div className="text-[22px] font-light text-slate-800 tabular-nums">{branches.length}</div>
            </div>
          </div>
        </div>

        <div className="grid grid-cols-1 gap-4 md:grid-cols-5">
          <div className="md:col-span-3 space-y-3">
            <div className="px-1 text-[11.5px] font-medium text-slate-400">开放 Pull Requests</div>
            {prs.map((pr) => (
              <div key={pr.id} className="rounded-[20px] border border-slate-200/75 bg-white/92 p-4 shadow-[0_10px_28px_-20px_rgba(15,23,42,0.12)]">
                <div className="flex items-start justify-between gap-2">
                  <div className="flex items-center gap-2 text-[13.5px] font-medium text-slate-900">
                    <GitPullRequest className="h-4 w-4 text-cyan-600 shrink-0" />
                    <span>{pr.title}</span>
                  </div>
                  <span className="shrink-0 rounded-full bg-cyan-50 px-2 py-0.5 font-mono text-[10.5px] text-cyan-700">
                    {pr.id}
                  </span>
                </div>
                <div className="mt-2.5 flex flex-wrap items-center gap-2 text-[11.5px] text-slate-500">
                  <span>{pr.author}</span>
                  <span className="font-mono text-[11px] text-slate-400">
                    {pr.sourceBranch} → {pr.targetBranch}
                  </span>
                  {(pr.linkedTasks || []).map((tid: string) => (
                    <span key={tid} className="rounded-full bg-violet-50 px-2 py-0.5 font-mono text-[10.5px] font-medium text-violet-700">
                      {tid}
                    </span>
                  ))}
                </div>
              </div>
            ))}
          </div>
          <div className="md:col-span-2 space-y-3">
            <div className="px-1 text-[11.5px] font-medium text-slate-400">最近提交记录</div>
            <div className="rounded-[20px] border border-slate-200/75 bg-white/92 p-4 space-y-3">
              {commits.map((c) => (
                <div key={c.hash} className="border-b border-slate-100 pb-3 last:border-0 last:pb-0">
                  <div className="flex items-center gap-2 text-[12px] text-slate-800">
                    <GitCommitHorizontal className="h-3.5 w-3.5 text-slate-400 shrink-0" />
                    <span className="truncate font-medium">{c.message}</span>
                  </div>
                  <div className="mt-1 flex items-center justify-between text-[11px] text-slate-400">
                    <span>{c.author} · {c.time}</span>
                    <span className="font-mono">{c.hash}</span>
                  </div>
                </div>
              ))}
            </div>
          </div>
        </div>
      </div>
    );
  }

  if (blueprint.id === 'arch_component') {
    if (mode === 'surface') {
      return (
        <div
          className="w-[300px] rounded-[20px] border border-slate-200/80 bg-white/95 p-5 shadow-[0_18px_46px_-22px_rgba(15,23,42,0.16)]"
          style={{ borderTop: `3px solid ${topColor}` }}
        >
          <div className="flex items-center justify-between">
            <span className="inline-flex items-center gap-1.5 rounded-full bg-emerald-50 px-2.5 py-0.5 text-[10.5px] font-medium text-emerald-700">
              <Boxes className="h-3 w-3" /> {mock.kind || 'service'}
            </span>
            <span className="text-[11px] text-slate-400">{mock.owner || 'Anner'}</span>
          </div>
          <div className="mt-3 text-[15px] font-semibold text-slate-900">{mock.name || '有界状态机引擎'}</div>
          <p className="mt-1.5 text-[12px] leading-relaxed text-slate-500">{mock.responsibility}</p>
          <div className="mt-3 flex flex-wrap gap-1.5">
            {(mock.supportingTasks || []).map((t: any) => (
              <span key={t.id} className="rounded-full bg-violet-50 px-2 py-0.5 font-mono text-[10.5px] text-violet-700">
                {t.id}
              </span>
            ))}
          </div>
        </div>
      );
    }

    return (
      <div className="w-full max-w-3xl rounded-[26px] border border-slate-200/75 bg-white/94 p-7 shadow-[0_24px_60px_-28px_rgba(15,23,42,0.14)]">
        <div className="flex items-start justify-between gap-4">
          <div>
            <div className="flex items-center gap-2 text-[11.5px] text-emerald-600">
              <Boxes className="h-3.5 w-3.5" />
              <span>{mock.domainName || '订单状态核心域'} · {mock.kind || 'service'}</span>
            </div>
            <h3 className="mt-1.5 text-[20px] font-semibold text-slate-900">{mock.name || '有界状态机引擎'}</h3>
            <p className="mt-2 text-[13px] leading-relaxed text-slate-600">{mock.responsibility}</p>
          </div>
          <span className="rounded-full border border-slate-200 bg-slate-50 px-3 py-1 text-[11.5px] text-slate-600">
            Owner · {mock.owner || 'Anner'}
          </span>
        </div>

        <div className="mt-6 grid grid-cols-1 gap-4 md:grid-cols-2">
          <div className="rounded-2xl bg-slate-50/90 p-4">
            <div className="text-[11px] font-medium uppercase tracking-wider text-slate-400">归属代码路径</div>
            <div className="mt-2.5 space-y-1.5">
              {(mock.codePaths || []).map((p: string) => (
                <div key={p} className="rounded-lg bg-white px-2.5 py-1.5 font-mono text-[11.5px] text-slate-700 shadow-xs">
                  {p}
                </div>
              ))}
            </div>
          </div>
          <div className="rounded-2xl bg-slate-50/90 p-4">
            <div className="text-[11px] font-medium uppercase tracking-wider text-slate-400">上下游契约关联</div>
            <div className="mt-2.5 space-y-2 text-[12px]">
              {(mock.upstream || []).map((u: any) => (
                <div key={u.name} className="flex items-center gap-2 text-slate-600">
                  <span className="rounded bg-blue-50 px-1.5 py-0.5 text-[10px] text-blue-600">上游</span>
                  <span className="font-medium text-slate-800">{u.name}</span>
                  <span className="text-slate-400">· {u.relation}</span>
                </div>
              ))}
              {(mock.downstream || []).map((d: any) => (
                <div key={d.name} className="flex items-center gap-2 text-slate-600">
                  <span className="rounded bg-emerald-50 px-1.5 py-0.5 text-[10px] text-emerald-600">下游</span>
                  <span className="font-medium text-slate-800">{d.name}</span>
                  <span className="text-slate-400">· {d.relation}</span>
                </div>
              ))}
            </div>
          </div>
        </div>

        <div className="mt-5">
          <div className="mb-2 text-[11px] font-medium uppercase tracking-wider text-slate-400">支撑本模块的研发任务</div>
          <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
            {(mock.supportingTasks || []).map((t: any) => (
              <div key={t.id} className="flex items-center justify-between rounded-xl border border-slate-200/75 bg-white px-3.5 py-2.5">
                <div className="min-w-0">
                  <span className="mr-2 font-mono text-[11px] font-semibold text-violet-600">{t.id}</span>
                  <span className="text-[12.5px] text-slate-800">{t.title}</span>
                </div>
                <span className="ml-2 shrink-0 rounded-full bg-slate-100 px-2 py-0.5 text-[10.5px] text-slate-600">
                  {t.assignee}
                </span>
              </div>
            ))}
          </div>
        </div>
      </div>
    );
  }

  if (blueprint.id === 'prd') {
    const toc: any[] = mock.toc || [];
    if (mode === 'surface') {
      return (
        <div
          className="w-[300px] rounded-[22px] border border-slate-200/80 bg-white/95 p-5 shadow-[0_18px_46px_-22px_rgba(15,23,42,0.16)]"
          style={{ borderTop: `3px solid ${topColor}` }}
        >
          <div className="flex items-center gap-3">
            <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-blue-50 text-blue-600">
              <BookOpen className="h-4 w-4" />
            </div>
            <div>
              <div className="text-[14px] font-semibold text-slate-900">{blueprint.name}</div>
              <div className="text-[11px] text-slate-400">PostgreSQL 分层切片</div>
            </div>
          </div>
          <div className="mt-3.5 space-y-1.5">
            {toc.slice(0, 3).map((item) => (
              <div key={item.id} className="truncate rounded-lg bg-slate-50/90 px-2.5 py-1.5 text-[11.5px] text-slate-600">
                {item.heading}
              </div>
            ))}
          </div>
          <div className="mt-4 flex items-center justify-between text-[11px] text-slate-400">
            <span>{mock.sectionCount || 5} 章节 · {(mock.totalChars || 14820).toLocaleString()} 字</span>
            <span className="text-blue-600 font-medium">进入画廊 ↗</span>
          </div>
        </div>
      );
    }

    return (
      <div className="flex w-full max-w-4xl items-start gap-8">
        <div className="flex-1 rounded-[26px] bg-white/96 px-10 py-9 shadow-[0_24px_64px_-32px_rgba(15,23,42,0.12)]">
          <div className="text-[11px] tracking-widest text-slate-400 uppercase">Gallery Document · Chunked in PG</div>
          <h2 className="mt-2 text-[22px] font-semibold tracking-tight text-slate-900">{mock.title}</h2>
          <div className="mt-6 space-y-5 text-[13.5px] leading-7 text-slate-600">
            {toc.map((item) => (
              <div key={item.id} className="border-l-2 border-slate-100 pl-4">
                <div className="text-[14.5px] font-semibold text-slate-800">{item.heading}</div>
                <p className="mt-1 text-[13px] text-slate-500">{item.summary}</p>
              </div>
            ))}
          </div>
        </div>
        <div className="hidden w-48 shrink-0 pt-4 md:block">
          <div className="text-[10.5px] font-medium uppercase tracking-widest text-slate-400">章节目录</div>
          <div className="mt-3 space-y-2 border-l border-slate-200/80 pl-3 text-[11.5px] text-slate-500">
            {toc.map((item, idx) => (
              <div key={item.id} className={idx === 0 ? 'font-medium text-blue-600' : ''}>
                {item.heading}
              </div>
            ))}
          </div>
        </div>
      </div>
    );
  }

  if (blueprint.id === 'tasks' || blueprint.id === 'task_card') {
    const tasks: any[] = mock.tasks || [mock];
    if (mode === 'surface') {
      return (
        <div
          className="w-[316px] rounded-[22px] border border-slate-200/80 bg-white/95 p-5 shadow-[0_18px_46px_-22px_rgba(15,23,42,0.16)]"
          style={{ borderTop: `3px solid ${topColor}` }}
        >
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-2.5">
              <div className="flex h-8 w-8 items-center justify-center rounded-xl bg-violet-50 text-violet-600">
                <Kanban className="h-4 w-4" />
              </div>
              <div className="text-[14px] font-semibold text-slate-900">{blueprint.name}</div>
            </div>
            <span className="text-[11px] font-medium text-slate-400">
              {mock.doneCount ?? 1}/{mock.totalCount ?? tasks.length} 已完成
            </span>
          </div>
          <div className="mt-3.5 space-y-2">
            {tasks.slice(0, 4).map((t) => (
              <div key={t.id} className="flex items-center justify-between gap-2 rounded-xl bg-slate-50/90 px-3 py-2 text-[11.5px]">
                <span className="font-mono font-medium text-violet-600">{t.id}</span>
                <span className="flex-1 truncate text-slate-700">{t.title}</span>
                <span className="rounded-full bg-white px-2 py-0.5 text-[10px] text-slate-500">{t.assignee}</span>
              </div>
            ))}
          </div>
        </div>
      );
    }

    if (blueprint.id === 'task_card') {
      return (
        <div className="w-full max-w-3xl rounded-[26px] border border-slate-200/75 bg-white/95 p-7 shadow-[0_24px_60px_-28px_rgba(15,23,42,0.14)]">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-2">
              <span className="rounded-full bg-violet-50 px-2.5 py-0.5 font-mono text-[12px] font-semibold text-violet-700">
                {mock.id || 'T-004'}
              </span>
              <span className="rounded-full bg-blue-50 px-2.5 py-0.5 text-[11px] font-medium text-blue-700">
                Wave {mock.wave || 2} · {mock.domain}
              </span>
            </div>
            <span className="text-[12px] text-slate-500">执行人：{mock.assignee || 'Anner'}</span>
          </div>
          <h3 className="mt-3 text-[20px] font-semibold text-slate-900">{mock.title}</h3>
          <div className="mt-5 grid grid-cols-1 gap-3 md:grid-cols-2">
            <div className="rounded-2xl bg-emerald-50/50 p-4">
              <div className="text-[11px] font-medium text-emerald-700">独占可改路径（owned_paths）</div>
              <div className="mt-2 space-y-1 font-mono text-[11.5px] text-slate-700">
                {(mock.ownedPaths || []).map((p: string) => <div key={p}>{p}</div>)}
              </div>
            </div>
            <div className="rounded-2xl bg-rose-50/50 p-4">
              <div className="text-[11px] font-medium text-rose-700">禁触边界（out_of_scope）</div>
              <div className="mt-2 space-y-1 font-mono text-[11.5px] text-slate-600">
                {(mock.outOfScope || []).map((p: string) => <div key={p}>{p}</div>)}
              </div>
            </div>
          </div>
          <div className="mt-5 space-y-2">
            <div className="text-[11px] font-medium text-slate-400">验收清单</div>
            {(mock.checklist || []).map((c: any, idx: number) => (
              <div key={idx} className="flex items-center gap-2.5 rounded-xl bg-slate-50/80 px-3.5 py-2 text-[12.5px] text-slate-700">
                <CheckCircle2 className={`h-4 w-4 shrink-0 ${c.done ? 'text-emerald-500' : 'text-slate-300'}`} />
                <span className={c.done ? 'line-through text-slate-400' : ''}>{c.text}</span>
              </div>
            ))}
          </div>
        </div>
      );
    }

    return (
      <div className="w-full max-w-4xl grid grid-cols-1 gap-3.5 sm:grid-cols-2 lg:grid-cols-3">
        {tasks.map((t) => (
          <div key={t.id} className="rounded-[20px] border border-slate-200/75 bg-white/94 p-4 shadow-[0_12px_32px_-20px_rgba(15,23,42,0.14)]">
            <div className="flex items-center justify-between text-[11px]">
              <span className="font-mono font-semibold text-violet-600">{t.id}</span>
              <span className="rounded-full bg-slate-100 px-2 py-0.5 text-slate-600">{t.status}</span>
            </div>
            <div className="mt-2.5 text-[13.5px] font-medium leading-snug text-slate-900">{t.title}</div>
            <div className="mt-3 flex items-center justify-between text-[11px] text-slate-400">
              <span>{t.domain}</span>
              <span className="font-medium text-slate-600">{t.assignee}</span>
            </div>
          </div>
        ))}
      </div>
    );
  }

  if (blueprint.id === 'architecture' || blueprint.id === 'arch_domain') {
    const domains: any[] = mock.domains || mock.components || [];
    if (mode === 'surface') {
      return (
        <div
          className="w-[330px] rounded-[22px] border border-slate-200/80 bg-white/95 p-5 shadow-[0_18px_46px_-22px_rgba(15,23,42,0.16)]"
          style={{ borderTop: `3px solid ${topColor}` }}
        >
          <div className="flex items-center gap-2.5">
            <div className="flex h-8 w-8 items-center justify-center rounded-xl bg-emerald-50 text-emerald-600">
              <Compass className="h-4 w-4" />
            </div>
            <div>
              <div className="text-[14px] font-semibold text-slate-900">{mock.name || blueprint.name}</div>
              <div className="text-[11px] text-slate-400">{domains.length} 个子域/模块</div>
            </div>
          </div>
          <div className="mt-3.5 grid grid-cols-2 gap-2">
            {domains.slice(0, 4).map((d) => (
              <div key={d.id} className="rounded-xl bg-slate-50/90 p-2.5">
                <div className="truncate text-[11.5px] font-medium text-slate-800">{d.name}</div>
                <div className="mt-0.5 text-[10px] text-slate-400">{d.owner || d.kind}</div>
              </div>
            ))}
          </div>
        </div>
      );
    }

    return (
      <div className="w-full max-w-4xl space-y-4">
        <div className="rounded-[22px] border border-slate-200/75 bg-white/92 px-6 py-4">
          <div className="text-[14px] font-semibold text-slate-900">{mock.name || blueprint.name}</div>
          <div className="mt-1 text-[12.5px] text-slate-500">{mock.summary || mock.responsibility}</div>
        </div>
        <div className="grid grid-cols-1 gap-3.5 sm:grid-cols-2">
          {domains.map((d) => (
            <div key={d.id} className="rounded-[20px] border border-slate-200/75 bg-white/94 p-4 shadow-[0_12px_32px_-20px_rgba(15,23,42,0.12)]">
              <div className="flex items-center justify-between">
                <span className="text-[14px] font-semibold text-slate-900">{d.name}</span>
                <span className="rounded-full bg-emerald-50 px-2.5 py-0.5 text-[10.5px] text-emerald-700">
                  {d.layer || d.kind || 'domain'}
                </span>
              </div>
              <div className="mt-2 flex items-center justify-between text-[11.5px] text-slate-400">
                <span>负责人：{d.owner || mock.owner || 'Anner'}</span>
                <span>{d.componentCount ? `${d.componentCount} 子模块 · ${d.taskCount} 任务` : (d.tasks || []).join(', ')}</span>
              </div>
            </div>
          ))}
        </div>
      </div>
    );
  }

  // Mailbox fallback built-in live preview
  const letters: any[] = mock.letters || [];
  if (mode === 'surface') {
    return (
      <div
        className="w-[320px] rounded-[22px] border border-slate-200/80 bg-white/95 p-5 shadow-[0_18px_46px_-22px_rgba(15,23,42,0.16)]"
        style={{ borderTop: `3px solid ${topColor}` }}
      >
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-2.5">
            <div className="flex h-8 w-8 items-center justify-center rounded-xl bg-amber-50 text-amber-600">
              <Inbox className="h-4 w-4" />
            </div>
            <div className="text-[14px] font-semibold text-slate-900">{blueprint.name}</div>
          </div>
          <span className="rounded-full bg-blue-600 px-2 py-0.5 text-[10.5px] font-medium text-white">
            {mock.unreadCount || letters.length} 未读
          </span>
        </div>
        <div className="mt-3.5 space-y-2">
          {letters.slice(0, 2).map((l) => (
            <div key={l.id} className="rounded-xl bg-slate-50/90 px-3 py-2">
              <div className="truncate text-[11.5px] font-medium text-slate-800">{l.title}</div>
              <div className="mt-0.5 truncate text-[10.5px] text-slate-400">{l.summary}</div>
            </div>
          ))}
        </div>
      </div>
    );
  }

  return (
    <div className="w-full max-w-4xl grid grid-cols-1 gap-4 md:grid-cols-5">
      <div className="md:col-span-3 space-y-2.5">
        {letters.map((l) => (
          <div key={l.id} className="rounded-[20px] border border-slate-200/75 bg-white/94 p-4">
            <div className="flex items-center justify-between text-[11px] text-slate-400">
              <span className="rounded-full bg-amber-50 px-2 py-0.5 text-amber-700">→ {l.recipient}</span>
              <span>{l.time}</span>
            </div>
            <div className="mt-2 text-[13.5px] font-semibold text-slate-900">{l.title}</div>
            <p className="mt-1 text-[12px] text-slate-500">{l.summary}</p>
          </div>
        ))}
      </div>
      <div className="md:col-span-2 rounded-[20px] border border-slate-200/75 bg-white/92 p-4 space-y-3">
        <div className="text-[11.5px] font-medium text-slate-400">共享契约与冲突雷达</div>
        {(mock.conflicts || []).map((c: any, idx: number) => (
          <div key={idx} className="rounded-xl border border-rose-200/70 bg-rose-50/60 p-3 text-[11.5px] text-rose-700">
            <div className="font-medium">{c.taskA} ∩ {c.taskB} 路径重叠</div>
            <div className="mt-1 font-mono text-[10.5px]">{c.path}</div>
          </div>
        ))}
        {(mock.contracts || []).map((ct: string) => (
          <div key={ct} className="rounded-xl bg-slate-50 px-3 py-2 text-[12px] text-slate-700">
            {ct}
          </div>
        ))}
      </div>
    </div>
  );
};

/**
 * Fallback live preview for custom blueprints when generated code is absent or errors
 */
const CustomFallbackLivePreview: React.FC<{
  blueprint: ComponentBlueprint;
  records: NodeRecord[];
  mode: 'surface' | 'interior';
}> = ({ blueprint, records, mode }) => {
  const topColor = ACCENT_TOP[blueprint.accent] || '#06B6D4';
  if (mode === 'surface') {
    return (
      <div
        className="w-[312px] rounded-[22px] border border-slate-200/80 bg-white/95 p-5 shadow-[0_18px_46px_-22px_rgba(15,23,42,0.16)]"
        style={{ borderTop: `3px solid ${topColor}` }}
      >
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-xl ${ACCENT_SOFT[blueprint.accent] || ACCENT_SOFT.cyan}`}>
              {renderIcon(blueprint.icon, 'h-4 w-4')}
            </div>
            <div className="min-w-0">
              <div className="truncate text-[14px] font-semibold text-slate-900">{blueprint.name}</div>
              <div className="truncate text-[11px] text-slate-400">{blueprint.defaultSubtitle || `${records.length} 条记录`}</div>
            </div>
          </div>
        </div>
        <div className="mt-3.5 space-y-2">
          {records.slice(0, 3).map((r) => (
            <div key={r.id} className="flex items-center justify-between gap-2 rounded-xl bg-slate-50/90 px-3 py-2 text-[11.5px]">
              <span className="truncate font-medium text-slate-700">{r.title}</span>
              <span className="shrink-0 rounded-full bg-white px-2 py-0.5 text-[10px] text-slate-500">{r.status}</span>
            </div>
          ))}
          {records.length === 0 && (
            <div className="rounded-xl bg-slate-50/70 px-3 py-4 text-center text-[11.5px] text-slate-400">
              等待数据填充
            </div>
          )}
        </div>
      </div>
    );
  }

  return (
    <div className="w-full max-w-4xl grid grid-cols-1 gap-3.5 sm:grid-cols-2 lg:grid-cols-3">
      {records.map((r) => (
        <div key={r.id} className="rounded-[20px] border border-slate-200/75 bg-white/94 p-4 shadow-[0_12px_32px_-20px_rgba(15,23,42,0.12)]">
          <div className="flex items-center justify-between text-[11px]">
            <span className="rounded-full bg-slate-100 px-2 py-0.5 text-slate-600">{r.groupKey}</span>
            <span className="font-medium text-cyan-600">{r.status}</span>
          </div>
          <div className="mt-2 text-[13.5px] font-semibold text-slate-900">{r.title}</div>
          {r.summary && <p className="mt-1 text-[12px] text-slate-500 line-clamp-2">{r.summary}</p>}
          {r.payload && Object.keys(r.payload).length > 0 && (
            <div className="mt-3 flex flex-wrap gap-1.5">
              {Object.entries(r.payload).slice(0, 3).map(([k, v]) => (
                <span key={k} className="rounded-md bg-slate-50 px-2 py-0.5 font-mono text-[10px] text-slate-500">
                  {k}: {String(v)}
                </span>
              ))}
            </div>
          )}
        </div>
      ))}
    </div>
  );
};

export const GlobalConfigStudio: React.FC<Props> = ({ onExit, onBlueprintsChanged }) => {
  const [section, setSection] = useState<AdminStudioSection>('blueprints');
  const [visualSpace, setVisualSpace] = useState<VisualSpaceConfig | null>(null);
  const [connectors, setConnectors] = useState<ConnectorCatalogItem[]>([]);
  const [blueprints, setBlueprints] = useState<ComponentBlueprint[]>([]);
  const [activeJobs, setActiveJobs] = useState<BlueprintAssemblyJob[]>([]);

  const [selectedBlueprintId, setSelectedBlueprintId] = useState<string | null>(null);
  const [selectedConnectorId, setSelectedConnectorId] = useState<string | null>('bitbucket');
  const [previewMode, setPreviewMode] = useState<'surface' | 'interior'>('interior');
  const [showContractDrawer, setShowContractDrawer] = useState(false);

  const [promptText, setPromptText] = useState('');
  const [sending, setSending] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const inputRef = useRef<HTMLInputElement>(null);

  const loadStudio = useCallback(async () => {
    try {
      const data = await studioApi.getAdminStudio();
      setVisualSpace(data.visualSpace);
      setConnectors(data.connectors || []);
      setBlueprints(data.blueprints || []);
      setActiveJobs(data.activeJobs || []);
      setSelectedBlueprintId((prev) => {
        if (prev && data.blueprints.some((b) => b.id === prev)) return prev;
        return data.blueprints[0]?.id || null;
      });
    } catch (err: any) {
      setNotice(err?.message || '加载全局配置失败');
    }
  }, []);

  useEffect(() => {
    void loadStudio();
  }, [loadStudio]);

  useEffect(() => {
    const es = new EventSource('/v1/events/stream?slug=__admin__', { withCredentials: true });
    es.addEventListener('blueprint_assembly_stage', (ev) => {
      try {
        const data = JSON.parse((ev as MessageEvent).data);
        if (Array.isArray(data.activeJobs)) setActiveJobs(data.activeJobs);
        if (Array.isArray(data.blueprints)) setBlueprints(data.blueprints);
        if (data.visualSpace) setVisualSpace(data.visualSpace);
        if (Array.isArray(data.connectors)) setConnectors(data.connectors);
        if (data.job?.assembledBlueprintIds?.length) {
          const lastId = data.job.assembledBlueprintIds[data.job.assembledBlueprintIds.length - 1];
          setSelectedBlueprintId(lastId);
        }
        if (data.job?.phase === 'completed') {
          onBlueprintsChanged?.();
        }
      } catch {
        // ignore
      }
    });
    es.addEventListener('blueprint_mutated', (ev) => {
      try {
        const data = JSON.parse((ev as MessageEvent).data);
        if (Array.isArray(data.blueprints)) setBlueprints(data.blueprints);
        if (data.blueprint?.id) setSelectedBlueprintId(data.blueprint.id);
        onBlueprintsChanged?.();
      } catch {
        // ignore
      }
    });
    es.addEventListener('visual_space_mutated', (ev) => {
      try {
        const data = JSON.parse((ev as MessageEvent).data);
        if (data.visualSpace) setVisualSpace(data.visualSpace);
      } catch {
        // ignore
      }
    });
    es.addEventListener('connectors_mutated', (ev) => {
      try {
        const data = JSON.parse((ev as MessageEvent).data);
        if (Array.isArray(data.connectors)) setConnectors(data.connectors);
        if (data.connector?.id) setSelectedConnectorId(data.connector.id);
      } catch {
        // ignore
      }
    });
    es.addEventListener('spatial_notice', (ev) => {
      try {
        const data = JSON.parse((ev as MessageEvent).data);
        if (data.message) setNotice(data.message);
      } catch {
        // ignore
      }
    });
    return () => es.close();
  }, [onBlueprintsChanged]);

  useEffect(() => {
    if (!notice) return;
    const t = setTimeout(() => setNotice(null), 5000);
    return () => clearTimeout(t);
  }, [notice]);

  const currentJob = activeJobs[0] || null;
  const isAssembling = Boolean(currentJob);

  const selectedBlueprint = useMemo(
    () => blueprints.find((b) => b.id === selectedBlueprintId) || null,
    [blueprints, selectedBlueprintId]
  );

  const selectedConnector = useMemo(
    () => connectors.find((c) => c.id === selectedConnectorId) || connectors[0] || null,
    [connectors, selectedConnectorId]
  );

  const customBlueprints = useMemo(() => blueprints.filter((b) => !b.builtin), [blueprints]);
  const builtinBlueprints = useMemo(() => blueprints.filter((b) => b.builtin), [blueprints]);

  const mockRecords = useMemo(
    () => (selectedBlueprint ? normalizeMockRecords(selectedBlueprint) : []),
    [selectedBlueprint]
  );
  const mockStats = useMemo(() => computeRecordStats(mockRecords), [mockRecords]);

  const handleSend = async (e: React.FormEvent) => {
    e.preventDefault();
    const text = promptText.trim();
    if (!text || sending) return;
    setPromptText('');
    setSending(true);
    try {
      const res = await studioApi.assembleBlueprint({
        text,
        section,
        targetBlueprintId: section === 'blueprints' ? selectedBlueprintId || undefined : undefined,
        targetConnectorId: section === 'connectors' ? selectedConnectorId || undefined : undefined,
      });
      setActiveJobs(res.activeJobs || []);
    } catch (err: any) {
      setNotice(err?.message || '发送失败');
    } finally {
      setSending(false);
    }
  };

  const handleDeleteBlueprint = async (bp: ComponentBlueprint) => {
    if (bp.builtin) return;
    try {
      const res = await studioApi.deleteBlueprint(bp.id);
      setBlueprints(res.blueprints);
      if (selectedBlueprintId === bp.id) {
        setSelectedBlueprintId(res.blueprints[0]?.id || null);
      }
      onBlueprintsChanged?.();
    } catch (err: any) {
      setNotice(err?.message || '删除失败');
    }
  };

  const placeholderText =
    section === 'visual-space'
      ? '告诉 Moot 调整全局视觉空间气质（如「把微点阵间距调大一点，留白更舒展，流光色带偏青蓝」）…'
      : section === 'connectors'
      ? '告诉 Moot 扩展或配置外部连接器（如「给飞书项目补充默认空间 Key 与真实感样例数据」）…'
      : selectedBlueprint
      ? `直接对话重塑「${selectedBlueprint.name}」的画面与数据字段（如「顶部加电影感通过率光环，增加风险等级字段」）…`
      : '自由描述你想创造的全新空间组件画面与数据字段（Moot 将生成双态界面、PostgreSQL 契约与真实 Mock）…';

  return (
    <div className="spatial-universe fixed inset-0 z-40 flex overflow-hidden">
      {/* Minimalist 3-Pillar Left Sidebar */}
      <aside className="relative z-20 flex w-[264px] shrink-0 flex-col border-r border-slate-200/75 bg-white/85 backdrop-blur-xl">
        <div className="flex items-center justify-between px-4 py-4">
          <button
            type="button"
            onClick={onExit}
            className="inline-flex items-center gap-1.5 rounded-full px-2.5 py-1.5 text-[12px] font-medium text-slate-600 transition hover:bg-slate-100 hover:text-slate-900"
          >
            <ArrowLeft className="h-3.5 w-3.5" />
            返回项目空间
          </button>
          <span className="rounded-full bg-blue-50 px-2.5 py-0.5 text-[10.5px] font-medium text-blue-600">
            全局配置
          </span>
        </div>

        {/* 3 Core Entries: Visual Space · Connectors · Component Blueprints */}
        <nav className="space-y-1 px-3 pb-3 border-b border-slate-100">
          {[
            { id: 'visual-space' as const, label: '视觉空间', icon: Palette, badge: '美学基座' },
            { id: 'connectors' as const, label: '连接器', icon: Plug, badge: `${connectors.filter((c) => c.status === 'active').length}/${connectors.length}` },
            { id: 'blueprints' as const, label: '组件蓝图管理', icon: Boxes, badge: `${blueprints.length}` },
          ].map((item) => {
            const Icon = item.icon;
            const active = section === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => {
                  setSection(item.id);
                  setShowContractDrawer(false);
                }}
                className={`flex w-full items-center justify-between rounded-xl px-3 py-2.5 text-[13px] font-medium transition ${
                  active
                    ? 'bg-blue-50/90 text-blue-700 shadow-2xs'
                    : 'text-slate-600 hover:bg-slate-100/70 hover:text-slate-900'
                }`}
              >
                <span className="flex items-center gap-2.5">
                  <Icon className="h-4 w-4" />
                  {item.label}
                </span>
                <span className={`text-[10.5px] tabular-nums ${active ? 'text-blue-500' : 'text-slate-400'}`}>
                  {item.badge}
                </span>
              </button>
            );
          })}
        </nav>

        {/* Sub-list depending on active section */}
        <div className="flex-1 overflow-y-auto px-3 py-3 space-y-4">
          {section === 'blueprints' && (
            <>
              <button
                type="button"
                onClick={() => {
                  setSelectedBlueprintId(null);
                  setShowContractDrawer(false);
                  setTimeout(() => inputRef.current?.focus(), 40);
                }}
                className={`flex w-full items-center justify-center gap-1.5 rounded-full border py-2 text-[12px] font-medium transition ${
                  selectedBlueprintId === null
                    ? 'border-blue-400 bg-blue-50/70 text-blue-700'
                    : 'border-dashed border-slate-300 bg-white/70 text-slate-600 hover:border-blue-300 hover:text-blue-600'
                }`}
              >
                <Plus className="h-3.5 w-3.5" />
                创造新空间组件
              </button>

              {customBlueprints.length > 0 && (
                <div>
                  <div className="mb-1.5 flex items-center justify-between px-2 text-[11px] font-medium text-slate-400">
                    <span>自定义自由组件</span>
                    <span>{customBlueprints.length}</span>
                  </div>
                  <div className="space-y-1">
                    {customBlueprints.map((bp) => {
                      const active = selectedBlueprintId === bp.id;
                      return (
                        <div
                          key={bp.id}
                          className={`group flex items-center justify-between rounded-xl px-2.5 py-2 text-[12.5px] transition cursor-pointer ${
                            active
                              ? 'bg-blue-50/90 text-blue-700 font-medium'
                              : 'text-slate-600 hover:bg-slate-100/70'
                          }`}
                          onClick={() => setSelectedBlueprintId(bp.id)}
                        >
                          <span className="flex items-center gap-2 min-w-0">
                            <span
                              className="h-2 w-2 rounded-full shrink-0"
                              style={{ backgroundColor: ACCENT_TOP[bp.accent] || '#06B6D4' }}
                            />
                            <span className="truncate">{bp.name}</span>
                          </span>
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              void handleDeleteBlueprint(bp);
                            }}
                            title="删除自定义组件"
                            className="opacity-0 group-hover:opacity-100 text-slate-400 hover:text-rose-500 p-0.5 transition"
                          >
                            <Trash2 className="h-3.5 w-3.5" />
                          </button>
                        </div>
                      );
                    })}
                  </div>
                </div>
              )}

              <div>
                <div className="mb-1.5 flex items-center justify-between px-2 text-[11px] font-medium text-slate-400">
                  <span>内置核心蓝图</span>
                  <span>{builtinBlueprints.length}</span>
                </div>
                <div className="space-y-1">
                  {builtinBlueprints.map((bp) => {
                    const active = selectedBlueprintId === bp.id;
                    return (
                      <button
                        key={bp.id}
                        type="button"
                        onClick={() => setSelectedBlueprintId(bp.id)}
                        className={`flex w-full items-center justify-between rounded-xl px-2.5 py-2 text-left text-[12.5px] transition ${
                          active
                            ? 'bg-blue-50/90 text-blue-700 font-medium'
                            : 'text-slate-600 hover:bg-slate-100/70'
                        }`}
                      >
                        <span className="flex items-center gap-2 min-w-0">
                          <span
                            className="h-2 w-2 rounded-full shrink-0"
                            style={{ backgroundColor: ACCENT_TOP[bp.accent] || '#3B82F6' }}
                          />
                          <span className="truncate">{bp.name}</span>
                        </span>
                        <span className="font-mono text-[10px] text-slate-400">
                          {bp.allowedScopes[0]}
                        </span>
                      </button>
                    );
                  })}
                </div>
              </div>
            </>
          )}

          {section === 'connectors' && (
            <div className="space-y-4">
              {(['code', 'project', 'docs', 'ops'] as const).map((cat) => {
                const items = connectors.filter((c) => c.category === cat);
                if (items.length === 0) return null;
                const catName =
                  cat === 'code'
                    ? '代码与交付'
                    : cat === 'project'
                    ? '产研与单据'
                    : cat === 'docs'
                    ? '文档与设计'
                    : '运行与观测';
                return (
                  <div key={cat}>
                    <div className="mb-1.5 px-2 text-[11px] font-medium text-slate-400">{catName}</div>
                    <div className="space-y-1">
                      {items.map((c) => {
                        const active = selectedConnector?.id === c.id;
                        return (
                          <button
                            key={c.id}
                            type="button"
                            onClick={() => setSelectedConnectorId(c.id)}
                            className={`flex w-full items-center justify-between rounded-xl px-2.5 py-2 text-left text-[12.5px] transition ${
                              active
                                ? 'bg-blue-50/90 text-blue-700 font-medium'
                                : 'text-slate-600 hover:bg-slate-100/70'
                            }`}
                          >
                            <span className="flex items-center gap-2 min-w-0">
                              <span
                                className={`h-2 w-2 rounded-full shrink-0 ${
                                  c.status === 'active' ? 'bg-emerald-500' : 'bg-slate-300'
                                }`}
                              />
                              <span className="truncate">{c.name}</span>
                            </span>
                            <span className="text-[10px] text-slate-400">
                              {c.status === 'active' ? '已接入' : '生态位'}
                            </span>
                          </button>
                        );
                      })}
                    </div>
                  </div>
                );
              })}
            </div>
          )}

          {section === 'visual-space' && (
            <div className="space-y-2.5 px-1">
              <div className="text-[11px] font-medium text-slate-400 px-1">当前美学护栏</div>
              <div className="rounded-2xl border border-slate-200/75 bg-white/90 p-3.5">
                <div className="text-[13px] font-semibold text-slate-800">
                  {visualSpace?.name || '《天鹅挽歌》静谧悬浮美学'}
                </div>
                <p className="mt-1 text-[11.5px] leading-relaxed text-slate-500">
                  {visualSpace?.description}
                </p>
                <div className="mt-3 flex items-center gap-1.5">
                  {(visualSpace?.tokens.glowPalette || []).map((color) => (
                    <span
                      key={color}
                      className="h-4 w-4 rounded-full border border-white shadow-xs"
                      style={{ backgroundColor: color }}
                    />
                  ))}
                </div>
              </div>
              <div className="px-1 pt-2 text-[11px] leading-relaxed text-slate-400">
                空间组件不再受限于死板模板：这里的视觉令牌与美学母版只作为 Moot 自由创作的审美底线。
              </div>
            </div>
          )}
        </div>
      </aside>

      {/* Main Center Interactive Stage */}
      <main className="relative flex flex-1 flex-col overflow-hidden">
        {/* Top Floating Bar */}
        <div className="relative z-20 flex items-center justify-between px-8 pt-5 pb-3">
          <div className="flex items-center gap-2.5">
            <span className="inline-flex items-center gap-2 rounded-full border border-slate-200/80 bg-white/90 px-4 py-1.5 text-[12.5px] font-medium text-slate-700 shadow-xs backdrop-blur-md">
              <span
                className="h-2 w-2 rounded-full"
                style={{
                  backgroundColor:
                    section === 'blueprints'
                      ? ACCENT_TOP[selectedBlueprint?.accent || 'blue']
                      : section === 'connectors'
                      ? '#06B6D4'
                      : '#3B82F6',
                }}
              />
              {section === 'visual-space' && '视觉空间 · 美学护栏与灵感母版'}
              {section === 'connectors' && `连接器 · ${selectedConnector?.name || '外部能力中心'}`}
              {section === 'blueprints' &&
                (selectedBlueprint
                  ? `实景预览 · ${selectedBlueprint.name}${selectedBlueprint.version > 1 ? ` v${selectedBlueprint.version}` : ''}`
                  : '自由造物舞台 · 描述画面即刻生成')}
            </span>

            {isAssembling && (
              <span className="inline-flex items-center gap-2 rounded-full border border-blue-200/80 bg-blue-50/90 px-3.5 py-1.5 text-[12px] font-medium text-blue-700 shadow-xs">
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
                {currentJob?.statusLabel || 'Moot 正在编织组件与数据契约…'}
              </span>
            )}
          </div>

          {section === 'blueprints' && selectedBlueprint && (
            <div className="flex items-center gap-2.5">
              {/* Dual-State Switch: Canvas Surface <-> Drilled-In Interior */}
              <div className="inline-flex items-center rounded-full border border-slate-200/80 bg-white/90 p-1 shadow-xs backdrop-blur-md">
                <button
                  type="button"
                  onClick={() => setPreviewMode('surface')}
                  className={`rounded-full px-3.5 py-1 text-[11.5px] font-medium transition ${
                    previewMode === 'surface'
                      ? 'bg-slate-900 text-white shadow-xs'
                      : 'text-slate-500 hover:text-slate-800'
                  }`}
                >
                  画布悬浮态
                </button>
                <button
                  type="button"
                  onClick={() => setPreviewMode('interior')}
                  className={`rounded-full px-3.5 py-1 text-[11.5px] font-medium transition ${
                    previewMode === 'interior'
                      ? 'bg-slate-900 text-white shadow-xs'
                      : 'text-slate-500 hover:text-slate-800'
                  }`}
                >
                  双击进入态
                </button>
              </div>

              {/* Quiet Collapsible Data Contract Pill */}
              <button
                type="button"
                onClick={() => setShowContractDrawer((v) => !v)}
                className={`inline-flex items-center gap-1.5 rounded-full border px-3.5 py-1.5 text-[11.5px] font-medium transition shadow-xs backdrop-blur-md ${
                  showContractDrawer
                    ? 'border-blue-400 bg-blue-50 text-blue-700'
                    : 'border-slate-200/80 bg-white/90 text-slate-600 hover:text-slate-900'
                }`}
              >
                <Database className="h-3.5 w-3.5" />
                数据契约 & 字段
              </button>
            </div>
          )}
        </div>

        {/* Center Content Scrollable Stage */}
        <div className="relative flex-1 overflow-y-auto px-8 pb-32 pt-4">
          {/* ============ VIEW 1: VISUAL SPACE ============ */}
          {section === 'visual-space' && visualSpace && (
            <div className={`mx-auto max-w-5xl space-y-6 transition ${isAssembling ? 'spatial-node-working rounded-[28px] p-4' : ''}`}>
              {/* Live Token Ribbon */}
              <div className="grid grid-cols-2 gap-4 md:grid-cols-4">
                <div className="rounded-[22px] border border-slate-200/75 bg-white/92 p-5 shadow-[0_12px_36px_-22px_rgba(15,23,42,0.12)]">
                  <div className="text-[11px] text-slate-400">空间底色 & 点阵</div>
                  <div className="mt-2.5 flex items-center gap-2.5">
                    <span className="h-7 w-7 rounded-xl border border-slate-200" style={{ backgroundColor: visualSpace.tokens.canvasBg }} />
                    <div>
                      <div className="font-mono text-[12px] font-medium text-slate-800">{visualSpace.tokens.canvasBg}</div>
                      <div className="text-[10.5px] text-slate-400">间距 {visualSpace.tokens.dotGapPx}px</div>
                    </div>
                  </div>
                </div>
                <div className="rounded-[22px] border border-slate-200/75 bg-white/92 p-5 shadow-[0_12px_36px_-22px_rgba(15,23,42,0.12)]">
                  <div className="text-[11px] text-slate-400">悬浮纸面圆角</div>
                  <div className="mt-2 text-[26px] font-light tracking-tight text-slate-800 tabular-nums">
                    {visualSpace.tokens.surfaceRadiusPx}px
                  </div>
                </div>
                <div className="rounded-[22px] border border-slate-200/75 bg-white/92 p-5 shadow-[0_12px_36px_-22px_rgba(15,23,42,0.12)]">
                  <div className="text-[11px] text-slate-400">留白与排版密度</div>
                  <div className="mt-2 text-[20px] font-light text-slate-800">
                    {visualSpace.tokens.density} · {visualSpace.tokens.typographyScale}
                  </div>
                </div>
                <div className="rounded-[22px] border border-slate-200/75 bg-white/92 p-5 shadow-[0_12px_36px_-22px_rgba(15,23,42,0.12)]">
                  <div className="text-[11px] text-slate-400">演进流光色带</div>
                  <div className="mt-3 flex items-center gap-2">
                    {visualSpace.tokens.glowPalette.map((c) => (
                      <span key={c} className="h-6 flex-1 rounded-full shadow-xs" style={{ backgroundColor: c }} />
                    ))}
                  </div>
                </div>
              </div>

              {/* Aesthetic Motifs Reference Gallery */}
              <div>
                <div className="mb-3 flex items-center justify-between px-1">
                  <span className="text-[12px] font-medium text-slate-500">
                    美学灵感母版（Moot 自由生成组件时的审美参照，不限制自由度）
                  </span>
                  <span className="text-[11px] text-slate-400">{visualSpace.motifs.length} 套参考范式</span>
                </div>
                <div className="grid grid-cols-1 gap-4 md:grid-cols-2 lg:grid-cols-3">
                  {visualSpace.motifs.map((m) => (
                    <div
                      key={m.id}
                      className="rounded-[22px] border border-slate-200/75 bg-white/92 p-5 shadow-[0_14px_38px_-22px_rgba(15,23,42,0.12)]"
                    >
                      {/* Miniature live visual sketch */}
                      <div className="mb-4 flex h-24 items-center justify-center rounded-2xl bg-slate-50/90 p-3">
                        {m.previewKind === 'metrics-band' && (
                          <div className="w-full space-y-2.5">
                            <div className="flex items-end justify-between px-1">
                              <span className="text-[22px] font-light text-slate-800 tabular-nums leading-none">94.2%</span>
                              <span className="text-[10px] text-emerald-600">SLA 达标</span>
                            </div>
                            <div className="h-1 w-full rounded-full bg-slate-200 overflow-hidden">
                              <div className="h-full w-[88%] rounded-full bg-emerald-500" />
                            </div>
                            <div className="grid grid-cols-3 gap-1.5">
                              <div className="h-4 rounded-md bg-white" />
                              <div className="h-4 rounded-md bg-white" />
                              <div className="h-4 rounded-md bg-white" />
                            </div>
                          </div>
                        )}
                        {m.previewKind === 'floating-cards' && (
                          <div className="grid w-full grid-cols-3 gap-2">
                            {['#8B5CF6', '#3B82F6', '#10B981'].map((c, idx) => (
                              <div key={idx} className="rounded-xl bg-white p-2 shadow-xs">
                                <span className="block h-1.5 w-1.5 rounded-full" style={{ backgroundColor: c }} />
                                <div className="mt-2 h-1.5 w-full rounded bg-slate-200" />
                                <div className="mt-1 h-1.5 w-2/3 rounded bg-slate-100" />
                              </div>
                            ))}
                          </div>
                        )}
                        {m.previewKind === 'editorial-sheet' && (
                          <div className="flex w-full items-start gap-2.5">
                            <div className="flex-1 rounded-xl bg-white p-2.5 shadow-xs space-y-1.5">
                              <div className="h-2 w-1/2 rounded bg-slate-300" />
                              <div className="h-1.5 w-full rounded bg-slate-100" />
                              <div className="h-1.5 w-5/6 rounded bg-slate-100" />
                            </div>
                            <div className="w-10 space-y-1.5 pt-1">
                              <div className="h-1 w-full rounded bg-blue-400" />
                              <div className="h-1 w-3/4 rounded bg-slate-200" />
                              <div className="h-1 w-4/5 rounded bg-slate-200" />
                            </div>
                          </div>
                        )}
                        {m.previewKind === 'pipeline-track' && (
                          <div className="flex w-full items-center justify-between px-2">
                            {['DEV', 'STG', 'PROD'].map((env, idx) => (
                              <React.Fragment key={env}>
                                <div className="rounded-full bg-white px-2.5 py-1 text-[10px] font-medium text-slate-700 shadow-xs">
                                  {env}
                                </div>
                                {idx < 2 && <div className="h-[1.5px] flex-1 mx-1 border-t border-dashed border-cyan-400" />}
                              </React.Fragment>
                            ))}
                          </div>
                        )}
                        {m.previewKind === 'dual-stream' && (
                          <div className="flex w-full gap-2">
                            <div className="w-2/5 space-y-1.5">
                              <div className="h-4 rounded-lg bg-white shadow-xs" />
                              <div className="h-4 rounded-lg bg-white/70" />
                              <div className="h-4 rounded-lg bg-white/70" />
                            </div>
                            <div className="flex-1 rounded-xl bg-white p-2 shadow-xs space-y-1.5">
                              <div className="h-2 w-1/2 rounded bg-amber-300" />
                              <div className="h-1.5 w-full rounded bg-slate-100" />
                              <div className="h-1.5 w-3/4 rounded bg-slate-100" />
                            </div>
                          </div>
                        )}
                      </div>
                      <div className="text-[14px] font-semibold text-slate-900">{m.name}</div>
                      <div className="mt-0.5 text-[11.5px] text-slate-500">{m.tagline}</div>
                      <div className="mt-2.5 text-[11px] text-slate-400">适合：{m.bestFor}</div>
                    </div>
                  ))}
                </div>
              </div>
            </div>
          )}

          {/* ============ VIEW 2: CONNECTORS CENTER ============ */}
          {section === 'connectors' && selectedConnector && (
            <div className={`mx-auto max-w-4xl space-y-5 ${isAssembling ? 'spatial-node-working rounded-[28px] p-4' : ''}`}>
              <div className="rounded-[24px] border border-slate-200/75 bg-white/94 p-6 shadow-[0_18px_48px_-24px_rgba(15,23,42,0.14)]">
                <div className="flex flex-wrap items-start justify-between gap-4">
                  <div className="flex items-center gap-3.5">
                    <div className={`flex h-12 w-12 items-center justify-center rounded-2xl ${ACCENT_SOFT[selectedConnector.accent] || ACCENT_SOFT.cyan}`}>
                      {renderIcon(selectedConnector.icon, 'h-6 w-6')}
                    </div>
                    <div>
                      <div className="flex items-center gap-2">
                        <h2 className="text-[18px] font-semibold text-slate-900">{selectedConnector.name}</h2>
                        <span
                          className={`rounded-full px-2.5 py-0.5 text-[11px] font-medium ${
                            selectedConnector.status === 'active'
                              ? 'bg-emerald-50 text-emerald-700'
                              : 'bg-slate-100 text-slate-500'
                          }`}
                        >
                          {selectedConnector.status === 'active' ? '真实 API 已就绪' : '生态规划位'}
                        </span>
                      </div>
                      <p className="mt-1 text-[12.5px] text-slate-500">{selectedConnector.description}</p>
                    </div>
                  </div>
                  <span className="font-mono text-[11.5px] text-slate-400">connector:{selectedConnector.id}</span>
                </div>

                <div className="mt-6 grid grid-cols-1 gap-4 md:grid-cols-2">
                  <div className="rounded-2xl bg-slate-50/90 p-4">
                    <div className="text-[11px] font-medium uppercase tracking-wider text-slate-400">
                      暴露给组件蓝图的数据契约（Output Schema）
                    </div>
                    <div className="mt-3 space-y-2">
                      {Object.entries(selectedConnector.outputSchema || {}).map(([k, desc]) => (
                        <div key={k} className="rounded-xl bg-white px-3 py-2 text-[11.5px] shadow-2xs">
                          <span className="font-mono font-semibold text-cyan-700">{k}</span>
                          <div className="mt-0.5 text-slate-500">{desc}</div>
                        </div>
                      ))}
                    </div>
                  </div>

                  <div className="rounded-2xl bg-slate-50/90 p-4">
                    <div className="text-[11px] font-medium uppercase tracking-wider text-slate-400">
                      真实场景返回载荷样例（Live Mock Payload）
                    </div>
                    <pre className="mt-3 max-h-[260px] overflow-auto rounded-xl bg-white p-3.5 font-mono text-[11px] leading-relaxed text-slate-700 shadow-2xs">
                      {JSON.stringify(selectedConnector.samplePayload || {}, null, 2)}
                    </pre>
                  </div>
                </div>
              </div>
            </div>
          )}

          {/* ============ VIEW 3: COMPONENT BLUEPRINTS LIVE PREVIEW STAGE ============ */}
          {section === 'blueprints' && (
            <div className="relative mx-auto flex min-h-[520px] max-w-5xl flex-col items-center justify-center">
              {selectedBlueprint ? (
                <div
                  className={`flex w-full flex-col items-center justify-center rounded-[28px] p-6 transition-all duration-300 ${
                    isAssembling ? 'spatial-node-working bg-white/50' : ''
                  }`}
                >
                  {/* Real Live Component Preview! */}
                  {selectedBlueprint.surfaceCode || selectedBlueprint.interiorCode ? (
                    <SandboxedSpatialRenderer
                      code={
                        previewMode === 'surface'
                          ? selectedBlueprint.surfaceCode
                          : selectedBlueprint.interiorCode
                      }
                      props={{
                        node: {
                          id: `preview-${selectedBlueprint.id}`,
                          title: selectedBlueprint.defaultTitle || selectedBlueprint.name,
                          subtitle: selectedBlueprint.defaultSubtitle,
                          accent: selectedBlueprint.accent,
                        },
                        blueprint: selectedBlueprint,
                        records: mockRecords,
                        connector: selectedBlueprint.previewMock?.connector,
                        stats: mockStats,
                        mode: previewMode,
                        isPreview: true,
                        onEnter: () => setPreviewMode('interior'),
                      }}
                      fallback={
                        <CustomFallbackLivePreview
                          blueprint={selectedBlueprint}
                          records={mockRecords}
                          mode={previewMode}
                        />
                      }
                    />
                  ) : selectedBlueprint.builtin ? (
                    <BuiltinLivePreview blueprint={selectedBlueprint} mode={previewMode} />
                  ) : (
                    <CustomFallbackLivePreview
                      blueprint={selectedBlueprint}
                      records={mockRecords}
                      mode={previewMode}
                    />
                  )}
                </div>
              ) : (
                <div
                  className={`w-full max-w-xl rounded-[28px] border border-slate-200/75 bg-white/90 p-10 text-center shadow-[0_24px_64px_-32px_rgba(15,23,42,0.14)] backdrop-blur-md ${
                    isAssembling ? 'spatial-node-working' : ''
                  }`}
                >
                  <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-2xl bg-blue-50 text-blue-600">
                    <Sparkles className="h-6 w-6" />
                  </div>
                  <h2 className="mt-4 text-[18px] font-semibold text-slate-900">自由创造全新空间组件</h2>
                  <p className="mt-2 text-[13px] leading-relaxed text-slate-500">
                    在下方直接描述你想要的画面质感、内部布局与业务字段。Moot 会同时生成它的
                    <span className="font-medium text-slate-700">双态空间界面</span>、
                    <span className="font-medium text-slate-700">PostgreSQL 数据契约</span> 与
                    <span className="font-medium text-slate-700">真实场景 Mock 实景</span>。
                  </p>
                  <div className="mt-6 flex flex-wrap justify-center gap-2 text-[11.5px]">
                    {[
                      '造一个「上线门禁」组件：顶部有通过率光环与阻断红灯，下面按发版前/灰度/回滚分组悬浮卡片，字段含风险级别和验证命令',
                      '造一个「压测水位大盘」组件：电影感大字号 QPS/P99/错误率指标带 + 各服务压测结论悬浮卡',
                    ].map((ex) => (
                      <button
                        key={ex}
                        type="button"
                        onClick={() => {
                          setPromptText(ex);
                          inputRef.current?.focus();
                        }}
                        className="rounded-2xl border border-slate-200/80 bg-slate-50/80 px-3.5 py-2 text-left text-slate-600 transition hover:border-blue-300 hover:bg-white"
                      >
                        “{ex}”
                      </button>
                    ))}
                  </div>
                </div>
              )}
            </div>
          )}

          {/* Collapsible Floating Glass Drawer: PostgreSQL Data Contract & Schema */}
          {section === 'blueprints' && selectedBlueprint && showContractDrawer && (
            <div className="fixed right-8 top-20 z-30 w-[380px] max-h-[calc(100vh-190px)] overflow-y-auto rounded-[24px] border border-slate-200/80 bg-white/95 p-5 shadow-[0_24px_64px_-24px_rgba(15,23,42,0.22)] backdrop-blur-xl">
              <div className="flex items-center justify-between pb-3 border-b border-slate-100">
                <div className="flex items-center gap-2 text-[13px] font-semibold text-slate-900">
                  <Database className="h-4 w-4 text-blue-600" />
                  PostgreSQL 数据契约与填数规范
                </div>
                <button
                  type="button"
                  onClick={() => setShowContractDrawer(false)}
                  className="rounded-full p-1 text-slate-400 hover:bg-slate-100 hover:text-slate-700"
                >
                  <X className="h-4 w-4" />
                </button>
              </div>

              <div className="mt-4 space-y-4 text-[12px]">
                <div className="grid grid-cols-2 gap-2.5">
                  <div className="rounded-xl bg-slate-50 p-2.5">
                    <div className="text-[10.5px] text-slate-400">蓝图标识</div>
                    <div className="mt-0.5 font-mono font-medium text-slate-800">{selectedBlueprint.id}</div>
                  </div>
                  <div className="rounded-xl bg-slate-50 p-2.5">
                    <div className="text-[10.5px] text-slate-400">PG 存储通道</div>
                    <div className="mt-0.5 font-mono font-medium text-blue-700">{selectedBlueprint.dataModelKind}</div>
                  </div>
                  <div className="rounded-xl bg-slate-50 p-2.5">
                    <div className="text-[10.5px] text-slate-400">可放置父层级</div>
                    <div className="mt-0.5 font-mono text-slate-700">{selectedBlueprint.allowedScopes.join(', ')}</div>
                  </div>
                  <div className="rounded-xl bg-slate-50 p-2.5">
                    <div className="text-[10.5px] text-slate-400">渲染方式</div>
                    <div className="mt-0.5 text-slate-700">
                      {selectedBlueprint.surfaceCode || selectedBlueprint.interiorCode ? 'Moot 自由生成 JSX' : '内置精雕旗舰'}
                    </div>
                  </div>
                </div>

                {selectedBlueprint.dataSchema?.allowedGroups?.length ? (
                  <div>
                    <div className="text-[11px] font-medium text-slate-400">
                      分组枚举（{selectedBlueprint.dataSchema.groupLabel || 'group_key'}）
                    </div>
                    <div className="mt-1.5 flex flex-wrap gap-1.5">
                      {selectedBlueprint.dataSchema.allowedGroups.map((g) => (
                        <span key={g} className="rounded-full bg-slate-100 px-2.5 py-0.5 text-[11px] text-slate-700">
                          {g}
                        </span>
                      ))}
                    </div>
                  </div>
                ) : null}

                <div>
                  <div className="text-[11px] font-medium text-slate-400">
                    结构化字段定义（`node_records.payload`）
                  </div>
                  <div className="mt-2 space-y-2">
                    {(selectedBlueprint.dataSchema?.fields || []).map((f) => (
                      <div key={f.key} className="rounded-xl border border-slate-100 bg-slate-50/70 p-2.5">
                        <div className="flex items-center justify-between">
                          <span className="font-mono font-semibold text-slate-800">
                            {f.key}
                            {f.required && <span className="ml-0.5 text-rose-500">*</span>}
                          </span>
                          <span className="rounded bg-white px-1.5 py-0.5 font-mono text-[10px] text-blue-600">
                            {f.type}
                          </span>
                        </div>
                        <div className="mt-0.5 text-[11.5px] text-slate-600">{f.label} · {f.description}</div>
                        {f.enumValues?.length ? (
                          <div className="mt-1 font-mono text-[10px] text-slate-400">
                            枚举：{f.enumValues.join(' | ')}
                          </div>
                        ) : null}
                      </div>
                    ))}
                  </div>
                </div>

                {selectedBlueprint.fillingInstructions && (
                  <div>
                    <div className="text-[11px] font-medium text-slate-400">统筹者 Moot 填数规范</div>
                    <p className="mt-1.5 rounded-xl bg-blue-50/60 p-3 text-[11.5px] leading-relaxed text-slate-700">
                      {selectedBlueprint.fillingInstructions}
                    </p>
                  </div>
                )}
              </div>
            </div>
          )}
        </div>

        {/* Quiet Floating Notice */}
        {notice && (
          <div className="pointer-events-none fixed bottom-24 left-[calc(50%+132px)] z-40 -translate-x-1/2 rounded-full border border-amber-200/80 bg-white/95 px-4 py-1.5 text-[12px] text-amber-800 shadow-md backdrop-blur-md">
            {notice}
          </div>
        )}

        {/* Bottom Fixed Zero-Chat Conversational Dock */}
        <div className="pointer-events-none absolute inset-x-0 bottom-6 z-30 flex flex-col items-center px-6">
          <div className="pointer-events-auto mb-2 inline-flex items-center gap-2 rounded-full border border-slate-200/75 bg-white/88 px-3.5 py-1 text-[11px] text-slate-500 shadow-2xs backdrop-blur-md">
            <span className="h-1.5 w-1.5 rounded-full bg-blue-500" />
            {section === 'visual-space' && '对话调校《天鹅挽歌》全局美学护栏'}
            {section === 'connectors' && '对话扩展或配置外部原子连接器'}
            {section === 'blueprints' &&
              (selectedBlueprint
                ? `对话重塑「${selectedBlueprint.name}」的外貌与数据契约`
                : '纯对话自由创造空间组件（外貌 + PostgreSQL 契约 + Mock 实景）')}
          </div>

          <form
            onSubmit={handleSend}
            className="pointer-events-auto flex w-full max-w-[660px] items-center gap-2 rounded-full border border-slate-200/85 bg-white/94 px-4 py-2 shadow-[0_18px_50px_-22px_rgba(15,23,42,0.22)] backdrop-blur-xl transition focus-within:border-blue-400/80"
          >
            <Sparkles className="h-4 w-4 shrink-0 text-blue-500/80" />
            <input
              ref={inputRef}
              value={promptText}
              onChange={(e) => setPromptText(e.target.value)}
              placeholder={placeholderText}
              className="flex-1 bg-transparent text-[13px] text-slate-800 placeholder:text-slate-400 focus:outline-none"
            />
            <button
              type="submit"
              disabled={!promptText.trim() || sending}
              className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-blue-600 text-white transition hover:bg-blue-700 disabled:bg-slate-200 disabled:text-slate-400"
            >
              {sending ? <Loader2 className="h-4 w-4 animate-spin" /> : <ArrowUp className="h-4 w-4" />}
            </button>
          </form>
        </div>
      </main>
    </div>
  );
};
