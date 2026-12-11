'use client';

import { MessageCircle, Pin, Users } from 'lucide-react';
import { cn } from '@/lib/utils';
import { useT } from '@/lib/i18n';
import { AgentAvatar } from '@/components/agents/agent-avatar';
import { DmUnreadBadge } from '@/components/layout/dm-unread-badge';
import type { WorkspaceAgent, WorkspaceSession } from '@/lib/types';
import { MENTION_ACCENT, ROW_BASE, ROW_IDLE, ROW_SELECTED, UNREAD_ACCENT } from './thread-list-utils';

function AvatarStack({ agents, session }: { agents: WorkspaceAgent[]; session: WorkspaceSession }) {
  const t = useT();
  if (session.icon) {
    return (
      <span
        className="flex size-9 shrink-0 items-center justify-center rounded-full bg-muted/90 text-base"
        aria-label={t('threadSettings.icon')}
      >
        {session.icon}
      </span>
    );
  }

  const shown = agents.slice(0, 2);

  if (shown.length === 1 && (session.humanCount || 0) <= 1) {
    return (
      <AgentAvatar
        name={shown[0].agentName}
        agentType={shown[0].agentType}
        size={36}
        status={shown[0].status}
        showStatus
      />
    );
  }

  if (shown.length >= 2) {
    return (
      <div className="relative flex size-9 shrink-0 items-center justify-center rounded-full bg-muted/80">
        <div className="flex items-center -space-x-2">
          {shown.map((agent) => (
            <div key={agent.agentName} className="rounded-full ring-2 ring-card">
              <AgentAvatar name={agent.agentName} agentType={agent.agentType} size={20} />
            </div>
          ))}
        </div>
      </div>
    );
  }

  if ((session.humanCount || 0) > 1 || agents.length > 0) {
    return (
      <span className="flex size-9 shrink-0 items-center justify-center rounded-full bg-muted/85 text-muted-foreground">
        <Users className="size-4 stroke-[1.75]" />
      </span>
    );
  }

  return (
    <div className="flex size-9 shrink-0 items-center justify-center rounded-full bg-muted/85 text-subtle-foreground">
      <MessageCircle className="size-4 stroke-[1.75]" />
    </div>
  );
}

function MentionPill({ count }: { count: number }) {
  const t = useT();
  return (
    <span
      className={cn('inline-flex h-4 shrink-0 items-center gap-px rounded-full px-1.5 text-[11px] leading-none font-medium tabular-nums', MENTION_ACCENT)}
      aria-label={t('slackSignals.mentionCount', { count })}
      title={t('slackSignals.mentionCount', { count })}
    >
      @{count > 1 ? <span>{count > 99 ? '99+' : count}</span> : null}
    </span>
  );
}

export function DmUnreadMarker({ count }: { count: number }) {
  const t = useT();
  return (
    <span
      className={cn('inline-flex h-4 min-w-4 shrink-0 items-center justify-center rounded-full px-1 text-[11px] leading-none font-medium tabular-nums', UNREAD_ACCENT)}
      aria-label={t('slackSignals.dmUnreadCount', { count })}
    >
      {count > 99 ? '99+' : count}
    </span>
  );
}

export function UnreadDot({ show, pulse }: { show: boolean; pulse?: boolean }) {
  const t = useT();
  if (!show) return null;
  return (
    <span
      className={cn('size-1.5 shrink-0 rounded-full bg-foreground', pulse && 'animate-pulse')}
      aria-label={t('threads.unread')}
    />
  );
}

export function rowTimeClass(isUnread: boolean) {
  return cn('text-[11px] whitespace-nowrap tabular-nums', isUnread ? 'font-medium text-muted-foreground' : 'text-subtle-foreground/85');
}

interface ThreadRowProps {
  session: WorkspaceSession;
  agents: WorkspaceAgent[];
  isSelected: boolean;
  isUnread: boolean;
  unreadCount?: number;
  mentionCount?: number;
  isRunning: boolean;
  isCompleted: boolean;
  preview: React.ReactNode;
  previewIsStatus: boolean;
  displayTime: string;
  shortcutKey: number | null;
  title: React.ReactNode;
  muted?: boolean;
  onSelect: () => void;
  actions: React.ReactNode;
}

export function ThreadRow({
  session, agents, isSelected, isUnread, unreadCount = 0, mentionCount = 0, isRunning, preview, previewIsStatus,
  displayTime, title, muted, onSelect, actions,
}: ThreadRowProps) {
  const t = useT();
  const participants = agents.filter((a) => session.participants.includes(a.agentName));

  return (
    <div
      role="listitem"
      tabIndex={0}
      aria-pressed={isSelected}
      onClick={onSelect}
      onKeyDown={(e) => {
        if (e.key === 'Enter' || e.key === ' ') {
          e.preventDefault();
          onSelect();
        }
      }}
      className={cn(
        ROW_BASE,
        isSelected ? ROW_SELECTED : ROW_IDLE,
        isRunning && 'thread-wip',
        muted && 'opacity-55',
      )}
    >
      <div className="shrink-0">
        <AvatarStack agents={participants} session={session} />
      </div>

      <div className="flex min-w-0 flex-1 flex-col gap-0.5">
        <div className="flex items-center justify-between gap-2">
          <div className="flex min-w-0 items-center gap-1.5">
            {session.pinned && <Pin className="size-3 shrink-0 text-subtle-foreground" aria-label={t('threads.pinned')} />}
            <span
              className={cn(
                'truncate text-[13.5px] leading-snug tracking-[-0.008em]',
                isUnread ? 'font-semibold text-foreground' : isSelected ? 'font-medium text-foreground' : 'font-normal text-foreground/85',
              )}
            >
              {title}
            </span>
          </div>

          <div className="flex shrink-0 items-center gap-1.5">
            {isRunning && (
              <span className="size-1.5 rounded-full bg-success animate-pulse" aria-label={t('threads.unread')} />
            )}
            <span className={rowTimeClass(isUnread)}>{displayTime}</span>
          </div>
        </div>

        <div className="flex items-center justify-between gap-2">
          <p className={cn('min-w-0 flex-1 truncate text-[12px] leading-snug text-subtle-foreground', previewIsStatus && 'italic')}>
            {preview}
          </p>
          <div className="flex shrink-0 items-center gap-1">
            {mentionCount > 0 ? (
              <MentionPill count={mentionCount} />
            ) : unreadCount > 0 ? (
              <DmUnreadBadge count={unreadCount} />
            ) : (
              <UnreadDot show={isUnread} pulse={isRunning} />
            )}
            <div className="w-5 shrink-0 flex justify-end">
              {actions}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
