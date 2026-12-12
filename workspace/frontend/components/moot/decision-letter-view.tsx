'use client';

import { useEffect, useState } from 'react';
import { ArrowUpRight, Check, ChevronDown, ChevronRight, Cpu, PanelLeftOpen } from 'lucide-react';
import { toast } from 'sonner';
import type {
  AgentPolicy,
  MootInboxItem,
  MootLocalAgent,
  MootSubject,
  RouterStage,
} from '@/lib/moot-api';
import { useFormatters } from '@/lib/i18n';
import { AgentAvatar } from '@/components/agents/agent-avatar';
import { Button } from '@/components/ui/button';
import { Textarea } from '@/components/ui/textarea';
import { cn } from '@/lib/utils';

const POLICY_OPTIONS: { value: AgentPolicy; label: string }[] = [
  { value: 'confirm_before_act', label: '需我确认后执行' },
  { value: 'analyze_only', label: '仅只读分析' },
  { value: 'human_only', label: '仅人类参与' },
];

function StageRail({ stages, current }: { stages: RouterStage[]; current?: string }) {
  if (!stages.length) return null;
  const activeIdx = Math.max(0, stages.findIndex((s) => s.id === current));
  return (
    <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-[11.5px] text-subtle-foreground">
      {stages.map((st, idx) => {
        const done = idx < activeIdx;
        const active = idx === activeIdx;
        return (
          <span key={st.id} className="inline-flex items-center gap-2">
            {idx > 0 && <span className="h-px w-4 bg-line-strong" aria-hidden />}
            <span
              className={cn(
                'inline-flex items-center gap-1.5',
                active && 'font-medium text-foreground',
                done && 'text-muted-foreground',
              )}
            >
              <span
                className={cn(
                  'size-1.5 rounded-full',
                  active ? 'bg-attention' : done ? 'bg-success' : 'bg-line-strong',
                )}
              />
              {st.label}
            </span>
          </span>
        );
      })}
    </div>
  );
}

/** Quiet Invite Letter (from Inbox item or direct `?join=` link). */
export function InviteLetterView({
  title,
  routerName,
  inviterName,
  stages,
  announcement,
  myAgents,
  onRespond,
  onOpenConnect,
  showExpandSidebar,
  onExpandSidebar,
}: {
  title: string;
  routerName: string;
  inviterName: string;
  stages: RouterStage[];
  announcement?: string;
  myAgents: MootLocalAgent[];
  onRespond: (opts: { accept: boolean; boundAgentName: string | null; agentPolicy: AgentPolicy }) => Promise<void>;
  onOpenConnect: () => void;
  showExpandSidebar?: boolean;
  onExpandSidebar?: () => void;
}) {
  const onlineAgents = myAgents.filter((a) => a.status === 'online');
  const [selectedAgent, setSelectedAgent] = useState<string>(onlineAgents.length === 1 ? onlineAgents[0].agentName : '');
  const [policy, setPolicy] = useState<AgentPolicy>('confirm_before_act');
  const [busy, setBusy] = useState(false);

  const submit = async (accept: boolean) => {
    if (busy) return;
    setBusy(true);
    try {
      await onRespond({
        accept,
        boundAgentName: accept && policy !== 'human_only' ? selectedAgent || null : null,
        agentPolicy: policy,
      });
    } catch (err) {
      toast.error(err instanceof Error ? err.message : '操作失败');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="relative flex h-full flex-col overflow-y-auto bg-background">
      {showExpandSidebar && onExpandSidebar && (
        <div className="flex h-[54px] shrink-0 items-center px-5">
          <Button variant="ghost" size="icon-sm" onClick={onExpandSidebar} className="rounded-full text-muted-foreground">
            <PanelLeftOpen className="size-4" />
          </Button>
        </div>
      )}

      <div className="mx-auto flex w-full max-w-[600px] flex-1 flex-col justify-center px-6 py-12">
        <article className="rounded-[22px] border border-line bg-card/90 p-8 shadow-panel sm:p-10">
          <p className="text-[11px] font-medium tracking-[0.14em] text-subtle-foreground uppercase">
            {routerName} · 主题邀请
          </p>
          <h1 className="mt-3 font-serif text-[28px] leading-[1.2] font-normal tracking-[-0.015em] text-foreground">
            {title}
          </h1>
          <p className="mt-2 text-xs text-muted-foreground">发起人 · {inviterName}</p>

          {stages.length > 0 && (
            <div className="mt-5 border-t border-line pt-4">
              <StageRail stages={stages} current={stages[0]?.id} />
            </div>
          )}

          {announcement && (
            <div className="mt-5 rounded-[14px] bg-background/70 px-4 py-3 text-[13px] leading-relaxed whitespace-pre-line text-muted-foreground">
              {announcement}
            </div>
          )}

          {/* Personal local agent binding — strictly owned by the invitee */}
          <div className="mt-6 space-y-3 border-t border-line pt-5">
            <div className="flex items-center justify-between">
              <span className="text-xs font-medium text-foreground">挂载我的本地 Agent</span>
              {myAgents.length === 0 && (
                <button
                  type="button"
                  onClick={onOpenConnect}
                  className="inline-flex items-center gap-1 text-xs text-subtle-foreground hover:text-foreground"
                >
                  <Cpu className="size-3" />
                  <span>连接设备</span>
                </button>
              )}
            </div>

            <div className="flex flex-wrap gap-1.5">
              <button
                type="button"
                onClick={() => setSelectedAgent('')}
                className={cn(
                  'rounded-full border px-3 py-1 text-xs transition-colors',
                  !selectedAgent
                    ? 'border-line-strong bg-selected font-medium text-foreground'
                    : 'border-line bg-background/50 text-subtle-foreground hover:text-foreground',
                )}
              >
                暂不挂载
              </button>
              {myAgents.map((agent) => {
                const picked = selectedAgent === agent.agentName;
                return (
                  <button
                    key={agent.agentName}
                    type="button"
                    onClick={() => setSelectedAgent(agent.agentName)}
                    className={cn(
                      'inline-flex items-center gap-1.5 rounded-full border py-1 pr-3 pl-1.5 text-xs transition-colors',
                      picked
                        ? 'border-line-strong bg-selected font-medium text-foreground'
                        : 'border-line bg-background/50 text-muted-foreground hover:border-line-strong',
                    )}
                  >
                    <AgentAvatar
                      name={agent.agentName}
                      agentType={agent.agentType || undefined}
                      size={18}
                      status={agent.status}
                      showStatus
                    />
                    <span>{agent.displayName}</span>
                  </button>
                );
              })}
            </div>

            {selectedAgent && (
              <div className="flex flex-wrap items-center gap-1.5 pt-1">
                {POLICY_OPTIONS.map((opt) => (
                  <button
                    key={opt.value}
                    type="button"
                    onClick={() => setPolicy(opt.value)}
                    className={cn(
                      'rounded-full px-2.5 py-1 text-[11.5px] transition-colors',
                      policy === opt.value
                        ? 'bg-muted font-medium text-foreground'
                        : 'text-subtle-foreground hover:text-foreground',
                    )}
                  >
                    {opt.label}
                  </button>
                ))}
              </div>
            )}
          </div>

          <div className="mt-8 flex items-center justify-end gap-2.5">
            <Button type="button" variant="ghost" disabled={busy} onClick={() => void submit(false)}>
              暂不加入
            </Button>
            <Button
              type="button"
              disabled={busy}
              onClick={() => void submit(true)}
              className="rounded-full bg-attention px-5 font-medium text-attention-foreground hover:bg-attention/90"
            >
              接受并加入
            </Button>
          </div>
        </article>
      </div>
    </div>
  );
}

/** Structured Decision Form Letter inside the Decision Inbox. */
export function DecisionLetterView({
  item,
  myAgents,
  onRespondInvite,
  onDecide,
  onOpenSubject,
  onOpenConnect,
  showExpandSidebar,
  onExpandSidebar,
}: {
  item: MootInboxItem;
  myAgents: MootLocalAgent[];
  onRespondInvite: (itemId: string, opts: { accept: boolean; boundAgentName: string | null; agentPolicy: AgentPolicy }) => Promise<void>;
  onDecide: (itemId: string, opts: { decision: 'approve' | 'reject'; selectedItemIds: string[]; note?: string }) => Promise<void>;
  onOpenSubject: (channelName: string) => void;
  onOpenConnect: () => void;
  showExpandSidebar?: boolean;
  onExpandSidebar?: () => void;
}) {
  const { timeAgo } = useFormatters();
  const entries = item.payload?.items || [];
  const traces = item.payload?.traces || [];
  const stages = item.payload?.stages || [];

  const [checkedIds, setCheckedIds] = useState<Set<string>>(
    () => new Set(entries.filter((e) => e.checked !== false).map((e) => e.id)),
  );
  const [expandedIds, setExpandedIds] = useState<Set<string>>(new Set());
  const [showTraces, setShowTraces] = useState(false);
  const [showNote, setShowNote] = useState(false);
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState<'approve' | 'reject' | null>(null);

  useEffect(() => {
    setCheckedIds(new Set((item.payload?.items || []).filter((e) => e.checked !== false).map((e) => e.id)));
    setExpandedIds(new Set());
    setShowTraces(false);
    setShowNote(false);
    setNote('');
  }, [item.id, item.payload?.items]);

  if (item.kind === 'subject_invite' && item.status === 'pending') {
    return (
      <InviteLetterView
        title={item.title}
        routerName={item.routerName}
        inviterName={item.createdByName}
        stages={stages}
        announcement={item.payload?.announcement}
        myAgents={myAgents}
        onRespond={(opts) => onRespondInvite(item.id, opts)}
        onOpenConnect={onOpenConnect}
        showExpandSidebar={showExpandSidebar}
        onExpandSidebar={onExpandSidebar}
      />
    );
  }

  const isPending = item.status === 'pending';

  const toggleChecked = (id: string) => {
    if (!isPending) return;
    setCheckedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const toggleExpanded = (id: string) => {
    setExpandedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const handleDecision = async (decision: 'approve' | 'reject') => {
    if (busy) return;
    setBusy(decision);
    try {
      await onDecide(item.id, {
        decision,
        selectedItemIds: Array.from(checkedIds),
        note: note.trim() || undefined,
      });
    } catch (err) {
      toast.error(err instanceof Error ? err.message : '提交失败');
    } finally {
      setBusy(null);
    }
  };

  return (
    <div className="flex h-full flex-col overflow-y-auto bg-background">
      {/* Quiet top bar */}
      <header className="flex h-[54px] shrink-0 items-center justify-between px-5">
        <div className="flex items-center gap-2">
          {showExpandSidebar && onExpandSidebar && (
            <Button variant="ghost" size="icon-sm" onClick={onExpandSidebar} className="-ml-1 rounded-full text-muted-foreground">
              <PanelLeftOpen className="size-4" />
            </Button>
          )}
          <span className="text-xs text-subtle-foreground">
            {item.routerName} · {isPending ? '待签发' : '已归档'}
          </span>
        </div>

        {item.channelName && (
          <Button
            type="button"
            variant="ghost"
            size="sm"
            onClick={() => onOpenSubject(item.channelName!)}
            className="gap-1 rounded-full text-xs text-muted-foreground hover:bg-hover hover:text-foreground"
          >
            <span>进入主题</span>
            <ArrowUpRight className="size-3.5" />
          </Button>
        )}
      </header>

      {/* Letter canvas */}
      <div className="mx-auto w-full max-w-[680px] flex-1 px-6 pt-4 pb-16">
        <article className="rounded-[22px] border border-line bg-card/90 p-7 shadow-panel sm:p-9">
          {/* Header */}
          <div className="flex items-baseline justify-between gap-4">
            <span className="text-[11px] font-medium tracking-[0.14em] text-subtle-foreground uppercase">
              {item.routerName}
            </span>
            <span className="text-xs text-subtle-foreground tabular-nums">
              {item.createdAt ? timeAgo(item.createdAt) : ''}
            </span>
          </div>

          <h1 className="mt-2.5 font-serif text-[28px] leading-[1.22] font-normal tracking-[-0.015em] text-foreground">
            {item.title}
          </h1>

          {stages.length > 0 && (
            <div className="mt-4">
              <StageRail stages={stages} current={item.payload?.stage || (isPending ? 'decision' : 'done')} />
            </div>
          )}

          {item.summary && (
            <p className="mt-5 text-[14px] leading-relaxed text-muted-foreground">{item.summary}</p>
          )}

          {/* Decision entries */}
          {entries.length > 0 && (
            <div className="mt-6 divide-y divide-line overflow-hidden rounded-[16px] border border-line bg-background/55">
              {entries.map((entry) => {
                const checked = checkedIds.has(entry.id);
                const expanded = expandedIds.has(entry.id);
                const riskTone =
                  entry.risk === 'high'
                    ? 'text-destructive'
                    : entry.risk === 'medium'
                      ? 'text-attention-ink'
                      : 'text-subtle-foreground';
                return (
                  <div key={entry.id} className="px-4 py-3.5">
                    <div className="flex items-start gap-3">
                      <button
                        type="button"
                        disabled={!isPending}
                        onClick={() => toggleChecked(entry.id)}
                        aria-label={entry.title}
                        className={cn(
                          'mt-0.5 flex size-4.5 shrink-0 items-center justify-center rounded-[5px] border transition-colors',
                          checked
                            ? 'border-primary bg-primary text-primary-foreground'
                            : 'border-line-strong bg-card text-transparent',
                          !isPending && 'cursor-default opacity-70',
                        )}
                      >
                        <Check className="size-3 stroke-[2.5]" />
                      </button>

                      <div className="min-w-0 flex-1">
                        <div className="flex items-baseline justify-between gap-2">
                          <span className={cn('text-[14px] font-medium text-foreground', !checked && 'opacity-55 line-through')}>
                            {entry.title}
                          </span>
                          {entry.risk && (
                            <span className={cn('shrink-0 text-[11px] uppercase tracking-[0.04em]', riskTone)}>
                              {entry.risk === 'high' ? '高风险' : entry.risk === 'medium' ? '中风险' : '建议'}
                            </span>
                          )}
                        </div>

                        {entry.anchor && (
                          <p className="mt-0.5 truncate font-mono text-[11.5px] text-subtle-foreground">
                            {entry.anchor}
                          </p>
                        )}

                        <p className="mt-1.5 text-[13px] leading-relaxed text-muted-foreground">
                          {entry.summary}
                        </p>

                        {entry.detail && (
                          <button
                            type="button"
                            onClick={() => toggleExpanded(entry.id)}
                            className="mt-2 inline-flex items-center gap-1 text-[11.5px] text-subtle-foreground hover:text-foreground"
                          >
                            {expanded ? <ChevronDown className="size-3" /> : <ChevronRight className="size-3" />}
                            <span>{expanded ? '收起详情' : '展开详情'}</span>
                          </button>
                        )}

                        {expanded && entry.detail && (
                          <pre className="mt-2 overflow-x-auto rounded-[10px] bg-code p-3 font-mono text-xs leading-relaxed whitespace-pre-wrap text-foreground/85">
                            {entry.detail}
                          </pre>
                        )}
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>
          )}

          {/* Decision bar or archived verdict */}
          {isPending ? (
            <div className="mt-7 space-y-3">
              {showNote && (
                <Textarea
                  value={note}
                  onChange={(e) => setNote(e.target.value)}
                  rows={2}
                  placeholder="补充说明（可选）…"
                  className="resize-none rounded-[12px] text-sm"
                />
              )}
              <div className="flex items-center justify-between gap-3">
                <div className="flex items-center gap-1.5">
                  <Button
                    type="button"
                    variant="ghost"
                    size="sm"
                    disabled={busy !== null}
                    onClick={() => {
                      if (!showNote) setShowNote(true);
                      else void handleDecision('reject');
                    }}
                    className="rounded-full text-xs text-muted-foreground hover:bg-hover hover:text-foreground"
                  >
                    {showNote ? '确认退回' : '退回 / 补一句'}
                  </Button>
                </div>

                <Button
                  type="button"
                  disabled={busy !== null || (entries.length > 0 && checkedIds.size === 0)}
                  onClick={() => void handleDecision('approve')}
                  className="rounded-full bg-attention px-5 text-sm font-medium text-attention-foreground hover:bg-attention/90"
                >
                  {busy === 'approve'
                    ? '执行中…'
                    : entries.length > 0
                      ? `确认并本机执行 (${checkedIds.size})`
                      : '确认并本机执行'}
                </Button>
              </div>
            </div>
          ) : (
            <div className="mt-6 flex items-center justify-between rounded-[12px] bg-background/70 px-4 py-2.5 text-xs text-muted-foreground">
              <span>
                {item.kind === 'subject_invite'
                  ? item.payload?.accepted ? '已接受邀请' : '已忽略邀请'
                  : item.payload?.decision === 'reject'
                    ? '已退回补充'
                    : '已签发并下发至本机执行'}
              </span>
              {item.resolvedAt && <span className="tabular-nums">{timeAgo(item.resolvedAt)}</span>}
            </div>
          )}

          {/* Collapsed Router execution traces — strict noise isolation */}
          {traces.length > 0 && (
            <div className="mt-7 border-t border-line pt-4">
              <button
                type="button"
                onClick={() => setShowTraces((prev) => !prev)}
                className="flex w-full items-center gap-1.5 text-xs text-subtle-foreground transition-colors hover:text-foreground"
              >
                {showTraces ? <ChevronDown className="size-3.5" /> : <ChevronRight className="size-3.5" />}
                <span>Router 调度轨迹 · {traces.length} 个参与节点</span>
              </button>

              {showTraces && (
                <ul className="mt-3 space-y-2">
                  {traces.map((tr, i) => (
                    <li
                      key={`${tr.owner}-${tr.agent}-${i}`}
                      className="flex items-start justify-between gap-3 rounded-[11px] bg-background/60 px-3.5 py-2.5 text-xs"
                    >
                      <div className="min-w-0">
                        <span className="font-medium text-foreground">{tr.owner}</span>
                        <span className="mx-1.5 text-subtle-foreground">·</span>
                        <span className="text-muted-foreground">{tr.agent}</span>
                        <p className="mt-0.5 text-subtle-foreground">{tr.summary}</p>
                      </div>
                      <span className="shrink-0 text-[11px] text-subtle-foreground">{tr.status}</span>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          )}
        </article>
      </div>
    </div>
  );
}

/** Inbox Zero quiet canvas when nothing is selected. */
export function InboxZeroCanvas({
  allHands,
  onOpenAllHands,
  onNewSubject,
  onOpenConnect,
  onlineAgentCount,
  showExpandSidebar,
  onExpandSidebar,
}: {
  allHands?: MootSubject;
  onOpenAllHands: () => void;
  onNewSubject: () => void;
  onOpenConnect: () => void;
  onlineAgentCount: number;
  showExpandSidebar?: boolean;
  onExpandSidebar?: () => void;
}) {
  return (
    <div className="relative flex h-full flex-col overflow-auto bg-background">
      <div
        aria-hidden
        className="pointer-events-none absolute inset-0 bg-[radial-gradient(560px_300px_at_50%_30%,var(--glow-a),transparent_72%),radial-gradient(500px_280px_at_58%_42%,var(--glow-b),transparent_72%)]"
      />
      {showExpandSidebar && onExpandSidebar && (
        <div className="relative z-10 flex h-[54px] shrink-0 items-center px-5">
          <Button variant="ghost" size="icon-sm" onClick={onExpandSidebar} className="rounded-full text-muted-foreground">
            <PanelLeftOpen className="size-4" />
          </Button>
        </div>
      )}

      <div className="relative mx-auto flex max-w-md flex-1 flex-col items-center justify-center px-6 pb-16 text-center">
        <h1 className="font-serif text-[34px] font-normal tracking-[-0.015em] text-foreground">
          收件箱已清空
        </h1>
        <div className="mt-7 flex flex-wrap items-center justify-center gap-2.5">
          <Button type="button" onClick={onNewSubject} className="rounded-full px-5">
            新建主题
          </Button>
          {allHands && (
            <Button type="button" variant="outline" onClick={onOpenAllHands} className="rounded-full border-line bg-card/80 px-4">
              进入全员大厅
            </Button>
          )}
          {onlineAgentCount === 0 && (
            <Button type="button" variant="ghost" onClick={onOpenConnect} className="rounded-full text-xs text-muted-foreground">
              连接本地 Agent
            </Button>
          )}
        </div>
      </div>
    </div>
  );
}
