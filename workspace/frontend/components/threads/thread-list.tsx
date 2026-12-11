'use client';

import { toast } from 'sonner';
import { useState, useMemo } from 'react';
import { ChevronRight, Cpu, MessageSquarePlus, PanelLeftClose, Plus, ShieldAlert, Users } from 'lucide-react';
import { isIssueWorkSession, mergeConversationRows, sessionActivityTime, type ConversationRow } from '@/lib/conversation-list';
import { agentLabel } from '@/lib/helpers';
import { useWorkspace } from '@/lib/workspace-context';
import { useLayout } from '@/components/layout/layout-context';
import { useFormatters, useT } from '@/lib/i18n';
import { workspaceApi } from '@/lib/api';
import { addressName, dmCounterpart, dmSessionId, LEGACY_HUMAN, myAddress } from '@/lib/dm';
import { onlineMemberNames } from '@/lib/sidebar-members';
import { useHumanNames, useTeamRoster } from '@/hooks/use-team-roster';
import { filterMentionPeople } from '@/lib/people-mentions';
import type { DMConversation, WorkspaceSession } from '@/lib/types';
import { Button } from '@/components/ui/button';
import { ScrollArea } from '@/components/ui/scroll-area';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { MootMark } from '@/components/brand/moot-mark';
import { AgentAvatar } from '@/components/agents/agent-avatar';
import { HumanAvatarFace } from '@/components/chat/human-avatar-face';
import { SearchMenu } from '@/components/layout/search-menu';
import { UserMenu } from '@/components/layout/user-menu';
import { WithTooltip } from '@/components/ui/with-tooltip';
import { cn } from '@/lib/utils';
import { DmRow } from './dm-row';
import { buildThreadPreview } from './thread-preview';
import { ThreadRow } from './thread-row';
import { ThreadRowMenu } from './thread-row-menu';
import { useThreadShortcuts } from './use-thread-list-input';
import { dmDedupKey, dmDisplayTitle, dmRowId } from './thread-list-utils';
import { threadPrivacyApplies } from '@/components/chat/thread-privacy-control';
import { prefetchChannelParticipants } from '@/lib/channel-participants-store';

type QuietFilter = 'all' | 'groups' | 'dms';

export function ThreadList() {
  const {
    workspace, sessions, currentSessionId, setCurrentSessionId, agents, lastMessageBySession,
    activeSessionIds, completedSessionIds, dmConversations, pendingApprovals,
    unreadSessionIds, unreadThreadCounts, unreadDmSessionIds, unreadSignals,
    refreshDMConversations, currentUser, onlineUsers,
  } = useWorkspace();
  const me = myAddress(currentUser);
  const humanNames = useHumanNames();
  const {
    isMobile, openMobileDetail, openNewThread, openView, viewMode,
    setSidebarOpen, setSelectedAgentName,
  } = useLayout();
  const t = useT();
  const { timeAgo } = useFormatters();

  const [scope, setScope] = useState<QuietFilter>('all');
  const [showArchived, setShowArchived] = useState(false);

  const sortedSessions = useMemo(() => {
    return [...sessions]
      .filter((s) =>
        s.status !== 'deleted' && !isIssueWorkSession(s) &&
        !s.sessionId.startsWith('dm:'))
      .sort((a, b) => {
        if (!!a.pinned !== !!b.pinned) return a.pinned ? -1 : 1;
        return sessionActivityTime(b) - sessionActivityTime(a);
      });
  }, [sessions]);

  const activeSessions = useMemo(() => sortedSessions.filter((s) => s.status === 'active'), [sortedSessions]);
  const archivedSessions = useMemo(() => sortedSessions.filter((s) => s.status === 'archived'), [sortedSessions]);

  const visibleDMs = useMemo(() => {
    const filtered = [...dmConversations]
      .filter((c) => !!dmCounterpart(c.agents, me))
      .sort((a, b) => b.lastMessage.timestamp - a.lastMessage.timestamp);
    const seen = new Set<string>();
    return filtered.filter((c) => {
      const key = dmDedupKey(c.agents, me);
      if (seen.has(key)) return false;
      seen.add(key);
      return true;
    });
  }, [dmConversations, me]);

  const dmTitle = (convo: DMConversation) => {
    const counterpart = dmCounterpart(convo.agents, me);
    if (!counterpart) return dmDisplayTitle(convo.agents, me);
    if (counterpart === me) return t('threads.you');
    const name = addressName(counterpart);
    const agent = agents.find((a) => a.agentName === name);
    return agent ? agentLabel(agent) : humanNames[name.toLowerCase()] || name;
  };

  const allRows = useMemo(
    () => mergeConversationRows(activeSessions, visibleDMs, 'recent', dmTitle),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [activeSessions, visibleDMs, agents, humanNames, me],
  );
  const groupRows = useMemo(
    () => mergeConversationRows(activeSessions, [], 'recent', dmTitle),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [activeSessions, agents, humanNames, me],
  );
  const dmRows = useMemo(
    () => mergeConversationRows([], visibleDMs, 'recent', dmTitle),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [visibleDMs, agents, humanNames, me],
  );

  const displayedRows: ConversationRow[] = scope === 'groups' ? groupRows : scope === 'dms' ? dmRows : allRows;
  const shortcutIds = displayedRows.map((r) => r.id);

  const selectSession = (sessionId: string) => {
    setSelectedAgentName(null);
    setCurrentSessionId(sessionId);
    if (viewMode !== 'threads') openView('threads');
    if (isMobile) openMobileDetail();
  };

  useThreadShortcuts({ shortcutIds, currentSessionId, isMobile, setCurrentSessionId, openMobileDetail });

  const previewContext = {
    isSearching: false,
    searchQuery: '',
    hitsByChannel: new Map(),
    lastMessageBySession,
    agents,
    humanNames,
    t,
  };

  const team = useTeamRoster();
  const onlinePeople = useMemo(() => onlineMemberNames(team, onlineUsers), [team, onlineUsers]);
  const dmPeople = useMemo(
    () => [
      ...(me !== LEGACY_HUMAN ? [{ email: addressName(me), name: t('threads.you') }] : []),
      ...filterMentionPeople(team, '', currentUser.id.includes('@') ? currentUser.id : null),
    ],
    [team, currentUser.id, me, t],
  );
  const onlineAgents = useMemo(() => agents.filter((a) => a.status === 'online'), [agents]);
  const startDM = (address: string) => selectSession(dmSessionId(me, address));

  const [pendingDm, setPendingDm] = useState<string | null>(null);
  const changeDMPreference = async (id: string, update: { pinned?: boolean; starred?: boolean }) => {
    if (pendingDm) return;
    setPendingDm(id);
    try { await workspaceApi.updateDMPreference(id, update); await refreshDMConversations(); }
    catch { toast.error(t('threads.preferenceFailed')); }
    finally { setPendingDm(null); }
  };

  const renderSessionRow = (session: WorkspaceSession, muted = false) => {
    const { node, isStatus } = buildThreadPreview(session.sessionId, previewContext);
    const activityMs = session.lastEventAt;
    return (
      <div
        key={session.sessionId}
        onPointerEnter={() => {
          if (threadPrivacyApplies(session.sessionId)) prefetchChannelParticipants(session.sessionId);
        }}
      >
        <ThreadRow
          session={session}
          agents={agents}
          isSelected={viewMode === 'threads' && session.sessionId === currentSessionId}
          isUnread={unreadSessionIds.has(session.sessionId)}
          unreadCount={unreadThreadCounts[session.sessionId] || 0}
          mentionCount={session.sessionId === currentSessionId ? 0 : unreadSignals[session.sessionId]?.mentions ?? 0}
          isRunning={activeSessionIds.has(session.sessionId)}
          isCompleted={completedSessionIds.has(session.sessionId) && !activeSessionIds.has(session.sessionId)}
          preview={node}
          previewIsStatus={isStatus}
          displayTime={activityMs ? timeAgo(new Date(activityMs).toISOString()) : session.createdAt ? timeAgo(session.createdAt) : ''}
          shortcutKey={null}
          title={session.title || t('threads.untitled')}
          muted={muted}
          onSelect={() => selectSession(session.sessionId)}
          actions={<ThreadRowMenu session={session} />}
        />
      </div>
    );
  };

  const renderDmRow = (convo: DMConversation) => (
    <DmRow
      key={dmRowId(convo.agents)}
      convo={convo}
      shortcutKey={null}
      onlinePeople={onlinePeople}
      pendingDm={pendingDm}
      onSelect={selectSession}
      onPreference={(id, update) => void changeDMPreference(id, update)}
    />
  );

  const workspaceLabel = workspace?.name || t('nav.workspaceFallback');
  const firstPendingApproval = pendingApprovals[0];

  return (
    <div className="flex h-full flex-col bg-card">
      {/* Quiet top bar: mark + workspace name on left; search, compose and collapse on right */}
      <div className="flex h-[54px] shrink-0 items-center justify-between gap-2 px-3.5 pt-1">
        <div className="flex min-w-0 items-center gap-2.5">
          <MootMark size={26} />
          <span className="truncate text-[14.5px] font-medium tracking-[-0.015em] text-foreground">
            {workspaceLabel}
          </span>
        </div>

        <div className="flex shrink-0 items-center gap-0.5">
          <SearchMenu iconOnly />

          <DropdownMenu>
            <WithTooltip label={t('threads.newThread')}>
              <DropdownMenuTrigger asChild>
                <Button
                  type="button"
                  variant="ghost"
                  size="icon-sm"
                  aria-label={t('threads.newThread')}
                  className="rounded-full text-muted-foreground hover:bg-hover hover:text-foreground"
                >
                  <Plus className="size-4" />
                </Button>
              </DropdownMenuTrigger>
            </WithTooltip>
            <DropdownMenuContent align="end" className="w-60">
              <DropdownMenuGroup>
                <DropdownMenuItem onSelect={() => openNewThread()}>
                  <Users />
                  <span>{t('threads.newThread')}</span>
                </DropdownMenuItem>
              </DropdownMenuGroup>

              {onlineAgents.length > 0 && (
                <>
                  <DropdownMenuSeparator />
                  <DropdownMenuGroup>
                    <DropdownMenuLabel className="text-[11px] font-normal text-subtle-foreground">
                      {t('threads.dmAgents')}
                    </DropdownMenuLabel>
                    {onlineAgents.map((agent) => (
                      <DropdownMenuItem
                        key={agent.agentName}
                        onSelect={() => startDM(`openagents:${agent.agentName}`)}
                      >
                        <AgentAvatar name={agent.agentName} agentType={agent.agentType} size={18} status="online" showStatus />
                        <span className="truncate">{agentLabel(agent)}</span>
                      </DropdownMenuItem>
                    ))}
                  </DropdownMenuGroup>
                </>
              )}

              {dmPeople.length > 0 && (
                <>
                  <DropdownMenuSeparator />
                  <DropdownMenuGroup>
                    <DropdownMenuLabel className="text-[11px] font-normal text-subtle-foreground">
                      {t('threads.dmPeople')}
                    </DropdownMenuLabel>
                    {dmPeople.map((p) => (
                      <DropdownMenuItem key={p.email} onSelect={() => startDM(`human:${p.email}`)}>
                        <HumanAvatarFace seed={p.email} name={p.name} className="size-4.5" />
                        <span className="truncate">{p.name}</span>
                      </DropdownMenuItem>
                    ))}
                  </DropdownMenuGroup>
                </>
              )}
            </DropdownMenuContent>
          </DropdownMenu>

          {!isMobile && (
            <WithTooltip label={t('nav.collapseSidebar')}>
              <Button
                type="button"
                variant="ghost"
                size="icon-sm"
                aria-label={t('nav.collapseSidebar')}
                onClick={() => setSidebarOpen(false)}
                className="rounded-full text-subtle-foreground hover:bg-hover hover:text-foreground"
              >
                <PanelLeftClose className="size-4" />
              </Button>
            </WithTooltip>
          )}
        </div>
      </div>

      {/* Whisper-quiet conversation scope switch */}
      <div className="flex shrink-0 items-center gap-4 px-4 pt-1 pb-2 text-[12.5px]">
        {([
          { id: 'all', label: t('threads.tabAll') },
          { id: 'groups', label: t('views.threads') },
          { id: 'dms', label: t('threads.tabDms') },
        ] as const).map((item) => {
          const active = scope === item.id;
          return (
            <button
              key={item.id}
              type="button"
              onClick={() => setScope(item.id)}
              className={cn(
                'relative pb-1 transition-colors',
                active
                  ? 'font-medium text-foreground'
                  : 'text-subtle-foreground hover:text-muted-foreground',
              )}
            >
              {item.label}
              {active && (
                <span className="absolute inset-x-0 bottom-0 h-[1.5px] rounded-full bg-foreground/75" />
              )}
            </button>
          );
        })}
      </div>

      {/* Conversation list */}
      <div className="flex min-h-0 flex-1 flex-col">
        <ScrollArea className="h-full" viewportClassName="px-2 pb-3">
          {displayedRows.length === 0 ? (
            <div className="flex flex-col items-center justify-center px-6 py-16 text-center">
              <p className="text-sm text-muted-foreground">
                {scope === 'dms' ? t('threads.emptyDms') : t('threads.emptyAll')}
              </p>
              <Button
                type="button"
                variant="ghost"
                size="sm"
                onClick={openNewThread}
                className="mt-3 gap-1.5 rounded-full text-xs text-muted-foreground hover:bg-hover hover:text-foreground"
              >
                <MessageSquarePlus className="size-3.5" />
                {t('threads.newThread')}
              </Button>
            </div>
          ) : (
            <div role="list" className="flex flex-col">
              {displayedRows.map((row) =>
                row.kind === 'thread' ? renderSessionRow(row.thread) : renderDmRow(row.dm),
              )}
            </div>
          )}

          {archivedSessions.length > 0 && scope !== 'dms' && (
            <div className="mt-4 px-2">
              <button
                type="button"
                onClick={() => setShowArchived((prev) => !prev)}
                className="flex w-full items-center gap-1.5 py-1.5 text-[11.5px] text-subtle-foreground transition-colors hover:text-muted-foreground"
              >
                <ChevronRight className={cn('size-3 transition-transform', showArchived && 'rotate-90')} />
                <span>{t('threads.tabArchived')} ({archivedSessions.length})</span>
              </button>
              {showArchived && (
                <div className="mt-1 flex flex-col">
                  {archivedSessions.map((session) => renderSessionRow(session, true))}
                </div>
              )}
            </div>
          )}
        </ScrollArea>
      </div>

      {/* Quiet bottom dock: pending human approval (only if waiting) + Local Agents anchor + User */}
      <div className="shrink-0 space-y-1.5 border-t border-line px-2.5 pt-2.5 pb-2.5">
        {pendingApprovals.length > 0 && firstPendingApproval && (
          <button
            type="button"
            onClick={() => {
              if (firstPendingApproval.channelName) {
                selectSession(firstPendingApproval.channelName);
              }
            }}
            className="flex w-full items-center gap-2.5 rounded-[12px] border border-attention-line bg-attention-soft px-3 py-2 text-left transition-colors hover:bg-attention/15"
          >
            <ShieldAlert className="size-4 shrink-0 text-attention-ink" />
            <span className="min-w-0 flex-1 truncate text-[12.5px] font-medium text-attention-ink">
              {t('chat.homePending')}
            </span>
            <span className="inline-flex h-5 min-w-5 items-center justify-center rounded-full bg-attention px-1.5 text-[11px] font-semibold text-attention-foreground tabular-nums">
              {pendingApprovals.length}
            </span>
          </button>
        )}

        <button
          type="button"
          onClick={() => openView(viewMode === 'connect' ? 'threads' : 'connect')}
          className={cn(
            'group flex w-full items-center gap-2.5 rounded-[13px] border px-3 py-2.5 text-left transition-all duration-150',
            viewMode === 'connect'
              ? 'border-line-strong bg-selected text-foreground'
              : 'border-line bg-background/65 text-foreground hover:border-line-strong hover:bg-hover',
          )}
        >
          <span className="relative flex size-7 shrink-0 items-center justify-center rounded-full bg-card text-muted-foreground shadow-[0_1px_2px_rgba(0,0,0,0.03)]">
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
              {onlineAgents.length > 0 ? t('nav.manageAgents') : t('nav.connectAgent')}
            </p>
            <p className="mt-0.5 truncate text-[11px] leading-tight text-subtle-foreground">
              {onlineAgents.length > 0
                ? `${onlineAgents.length} ${t('agentStatus.online')}`
                : t('chat.noAgentsOnline')}
            </p>
          </div>

          {onlineAgents.length > 0 && (
            <div className="flex shrink-0 -space-x-1.5">
              {onlineAgents.slice(0, 3).map((agent) => (
                <span key={agent.agentName} className="rounded-full ring-2 ring-card">
                  <AgentAvatar name={agent.agentName} agentType={agent.agentType} size={18} />
                </span>
              ))}
            </div>
          )}
        </button>

        <div className="pt-0.5">
          <UserMenu variant="row" side="top" align="start" />
        </div>
      </div>
    </div>
  );
}
