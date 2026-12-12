'use client';

import { useState } from 'react';
import { ChevronDown, ChevronRight, Cpu, PanelLeftClose, Plus } from 'lucide-react';
import type { InboxStatus, MootInboxItem, MootLocalAgent, MootSubject } from '@/lib/moot-api';
import { useFormatters } from '@/lib/i18n';
import { MootMark } from '@/components/brand/moot-mark';
import { AgentAvatar } from '@/components/agents/agent-avatar';
import { UserMenu } from '@/components/layout/user-menu';
import { Button } from '@/components/ui/button';
import { ScrollArea } from '@/components/ui/scroll-area';
import { cn } from '@/lib/utils';

export type MootNavSelection =
  | { kind: 'inbox'; itemId: string }
  | { kind: 'subject'; channelName: string }
  | { kind: 'agents' }
  | { kind: 'invite_link'; token: string }
  | { kind: 'empty' };

interface MootSidebarProps {
  workspaceName: string;
  inboxTab: InboxStatus;
  onInboxTabChange: (tab: InboxStatus) => void;
  inboxItems: MootInboxItem[];
  subjects: MootSubject[];
  myAgents: MootLocalAgent[];
  selection: MootNavSelection;
  onSelect: (sel: MootNavSelection) => void;
  onOpenNewSubject: () => void;
  onCollapse?: () => void;
}

export function MootSidebar({
  workspaceName,
  inboxTab,
  onInboxTabChange,
  inboxItems,
  subjects,
  myAgents,
  selection,
  onSelect,
  onOpenNewSubject,
  onCollapse,
}: MootSidebarProps) {
  const { timeAgo } = useFormatters();
  const [subjectsExpanded, setSubjectsExpanded] = useState(true);

  const pendingItems = inboxItems.filter((i) => i.status === 'pending');
  const archivedItems = inboxItems.filter((i) => i.status === 'archived');
  const inFlightSubjects = subjects.filter((s) => !s.isAllHands && s.stage !== 'done');

  const onlineAgents = myAgents.filter((a) => a.status === 'online');

  const tabs: { id: InboxStatus; label: string; count: number; amber?: boolean }[] = [
    { id: 'pending', label: '待处理', count: pendingItems.length, amber: true },
    { id: 'in_flight', label: '流转中', count: inFlightSubjects.length },
    { id: 'archived', label: '已归档', count: archivedItems.length },
  ];

  return (
    <aside className="flex h-full flex-col bg-card">
      {/* Quiet top bar */}
      <div className="flex h-[54px] shrink-0 items-center justify-between gap-2 px-3.5 pt-0.5">
        <div className="flex min-w-0 items-center gap-2.5">
          <MootMark size={26} />
          <span className="truncate text-[14.5px] font-medium tracking-[-0.015em] text-foreground">
            {workspaceName}
          </span>
        </div>

        <div className="flex shrink-0 items-center gap-0.5">
          <Button
            type="button"
            variant="ghost"
            size="icon-sm"
            onClick={onOpenNewSubject}
            aria-label="新建主题"
            className="rounded-full text-muted-foreground hover:bg-hover hover:text-foreground"
          >
            <Plus className="size-4" />
          </Button>
          {onCollapse && (
            <Button
              type="button"
              variant="ghost"
              size="icon-sm"
              onClick={onCollapse}
              aria-label="收起侧栏"
              className="rounded-full text-subtle-foreground hover:bg-hover hover:text-foreground"
            >
              <PanelLeftClose className="size-4" />
            </Button>
          )}
        </div>
      </div>

      {/* Decision Inbox 3-state switch */}
      <div className="flex shrink-0 items-center gap-4 px-4 pt-1 pb-2.5 text-[12.5px]">
        {tabs.map((tab) => {
          const active = inboxTab === tab.id;
          return (
            <button
              key={tab.id}
              type="button"
              onClick={() => onInboxTabChange(tab.id)}
              className={cn(
                'relative flex items-center gap-1.5 pb-1 transition-colors',
                active ? 'font-medium text-foreground' : 'text-subtle-foreground hover:text-muted-foreground',
              )}
            >
              <span>{tab.label}</span>
              {tab.count > 0 && (
                <span
                  className={cn(
                    'text-[11px] tabular-nums',
                    tab.amber
                      ? 'rounded-full bg-attention-soft px-1.5 py-px font-medium text-attention-ink'
                      : 'text-subtle-foreground',
                  )}
                >
                  {tab.count}
                </span>
              )}
              {active && <span className="absolute inset-x-0 bottom-0 h-[1.5px] rounded-full bg-foreground/75" />}
            </button>
          );
        })}
      </div>

      {/* Scrollable Inbox + Subjects */}
      <ScrollArea className="min-h-0 flex-1" viewportClassName="px-2 pb-4">
        {/* Inbox list */}
        <div className="space-y-0.5">
          {inboxTab === 'in_flight' ? (
            inFlightSubjects.length === 0 ? (
              <p className="px-2.5 py-6 text-center text-xs text-subtle-foreground">暂无流转中的主题</p>
            ) : (
              inFlightSubjects.map((sub) => {
                const selected = selection.kind === 'subject' && selection.channelName === sub.channelName;
                const activeStage = sub.stages.find((st) => st.id === sub.stage)?.label || sub.stage;
                return (
                  <button
                    key={sub.id}
                    type="button"
                    onClick={() => onSelect({ kind: 'subject', channelName: sub.channelName })}
                    className={cn(
                      'flex w-full flex-col gap-1 rounded-[12px] px-3 py-2.5 text-left transition-colors',
                      selected ? 'bg-selected' : 'hover:bg-hover',
                    )}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="truncate text-[13.5px] font-medium text-foreground">{sub.title}</span>
                      <span className="size-1.5 shrink-0 rounded-full bg-success" />
                    </div>
                    <div className="flex items-center justify-between gap-2 text-[11.5px] text-subtle-foreground">
                      <span className="truncate">{sub.routerShort} · {activeStage}</span>
                      <span className="shrink-0 tabular-nums">
                        {sub.updatedAt ? timeAgo(sub.updatedAt) : ''}
                      </span>
                    </div>
                  </button>
                );
              })
            )
          ) : (
            (inboxTab === 'pending' ? pendingItems : archivedItems).length === 0 ? (
              <p className="px-2.5 py-6 text-center text-xs text-subtle-foreground">
                {inboxTab === 'pending' ? '收件箱已清空' : '暂无已归档函件'}
              </p>
            ) : (
              (inboxTab === 'pending' ? pendingItems : archivedItems).map((item) => {
                const selected = selection.kind === 'inbox' && selection.itemId === item.id;
                const isInvite = item.kind === 'subject_invite';
                return (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => onSelect({ kind: 'inbox', itemId: item.id })}
                    className={cn(
                      'flex w-full flex-col gap-1 rounded-[12px] px-3 py-2.5 text-left transition-colors',
                      selected ? 'bg-selected' : 'hover:bg-hover',
                    )}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className={cn(
                        'truncate text-[13.5px]',
                        item.status === 'pending' ? 'font-medium text-foreground' : 'font-normal text-foreground/80',
                      )}>
                        {item.title}
                      </span>
                      {item.status === 'pending' && (
                        <span className="size-1.5 shrink-0 rounded-full bg-attention" />
                      )}
                    </div>
                    <div className="flex items-center justify-between gap-2 text-[11.5px] text-subtle-foreground">
                      <span className="truncate">
                        {item.routerShort} · {isInvite ? '主题邀请' : item.status === 'pending' ? '待签发' : '已归档'}
                      </span>
                      <span className="shrink-0 tabular-nums">
                        {item.createdAt ? timeAgo(item.createdAt) : ''}
                      </span>
                    </div>
                  </button>
                );
              })
            )
          )}
        </div>

        {/* Subjects directory */}
        <div className="mt-5 border-t border-line pt-3.5">
          <button
            type="button"
            onClick={() => setSubjectsExpanded((prev) => !prev)}
            className="mb-1.5 flex w-full items-center justify-between px-2.5 text-[11.5px] font-medium tracking-[0.04em] text-subtle-foreground hover:text-muted-foreground"
          >
            <span className="flex items-center gap-1">
              {subjectsExpanded ? <ChevronDown className="size-3" /> : <ChevronRight className="size-3" />}
              <span>主题</span>
            </span>
            <span className="tabular-nums">{subjects.length}</span>
          </button>

          {subjectsExpanded && (
            <div className="space-y-0.5">
              {subjects.map((sub) => {
                const selected = selection.kind === 'subject' && selection.channelName === sub.channelName;
                const hasBound = !!sub.myBinding?.boundAgentName;
                return (
                  <button
                    key={sub.id}
                    type="button"
                    onClick={() => onSelect({ kind: 'subject', channelName: sub.channelName })}
                    className={cn(
                      'flex w-full items-center justify-between gap-2 rounded-[11px] px-3 py-2 text-left transition-colors',
                      selected ? 'bg-selected text-foreground' : 'text-foreground/80 hover:bg-hover hover:text-foreground',
                    )}
                  >
                    <div className="flex min-w-0 items-center gap-2">
                      <span
                        className={cn(
                          'size-1.5 shrink-0 rounded-full',
                          sub.isAllHands
                            ? 'bg-foreground/45'
                            : hasBound
                              ? 'bg-success'
                              : 'bg-subtle-foreground/40',
                        )}
                      />
                      <span className={cn('truncate text-[13px]', selected ? 'font-medium' : 'font-normal')}>
                        {sub.title}
                      </span>
                    </div>
                    <span className="shrink-0 text-[11px] text-subtle-foreground">
                      {sub.routerShort}
                    </span>
                  </button>
                );
              })}
            </div>
          )}
        </div>
      </ScrollArea>

      {/* Bottom dock: Local Agent connection + account */}
      <div className="shrink-0 space-y-1.5 border-t border-line px-2.5 pt-2.5 pb-2.5">
        <button
          type="button"
          onClick={() => onSelect(selection.kind === 'agents' ? { kind: 'empty' } : { kind: 'agents' })}
          className={cn(
            'flex w-full items-center gap-2.5 rounded-[13px] border px-3 py-2.5 text-left transition-colors',
            selection.kind === 'agents'
              ? 'border-line-strong bg-selected text-foreground'
              : 'border-line bg-background/60 hover:border-line-strong hover:bg-hover',
          )}
        >
          <span className="relative flex size-7 shrink-0 items-center justify-center rounded-full bg-card text-muted-foreground">
            <Cpu className="size-3.5 stroke-[1.75]" />
            <span
              className={cn(
                'absolute -right-0.5 -bottom-0.5 size-2 rounded-full ring-2 ring-card',
                onlineAgents.length > 0 ? 'bg-success' : 'bg-subtle-foreground/35',
              )}
            />
          </span>

          <div className="min-w-0 flex-1">
            <p className="truncate text-[12.5px] font-medium leading-tight text-foreground">
              我的本地 Agent
            </p>
            <p className="mt-0.5 truncate text-[11px] leading-tight text-subtle-foreground">
              {onlineAgents.length > 0 ? `${onlineAgents.length} 个在线` : '未连接设备'}
            </p>
          </div>

          {onlineAgents.length > 0 && (
            <div className="flex shrink-0 -space-x-1.5">
              {onlineAgents.slice(0, 3).map((agent) => (
                <span key={agent.agentName} className="rounded-full ring-2 ring-card">
                  <AgentAvatar name={agent.agentName} agentType={agent.agentType || undefined} size={18} />
                </span>
              ))}
            </div>
          )}
        </button>

        <div className="pt-0.5">
          <UserMenu variant="row" side="top" align="start" />
        </div>
      </div>
    </aside>
  );
}
