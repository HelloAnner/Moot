'use client';

import { useRef, useState } from 'react';
import { ChevronLeft, PanelLeftOpen, PanelRight } from 'lucide-react';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { useLayout } from '@/components/layout/layout-context';
import { useWorkspace } from '@/lib/workspace-context';
import { useT } from '@/lib/i18n';
import { cn } from '@/lib/utils';
import type { WorkspaceSession } from '@/lib/types';
import { AgentAvatar } from '@/components/agents/agent-avatar';
import { DmAvatars } from './dm-avatars';
import { ForkTag } from './fork-thread';
import { threadPrivacyApplies } from './thread-privacy-control';
import { AddThreadParticipants } from './add-thread-participants';
import { WithTooltip } from '@/components/ui/with-tooltip';

export type ChatViewDm = {
  isDM: boolean;
  counterpart: string | null;
  pairAddrs: string[];
  title: string | null;
  writable: boolean;
};

/**
 * Whisper-quiet conversation header: only the sidebar reopen button (when
 * collapsed), the title, subtle participant avatars, and at most two soft
 * right-hand actions (invite local agent/member + open detail drawer).
 */
export function ChatViewHeader({ sessionId, session, dm, onOpenProfile }: {
  sessionId: string;
  session: WorkspaceSession | undefined;
  dm: ChatViewDm;
  onOpenProfile: (email: string) => void;
  onShare: () => void;
}) {
  const t = useT();
  const { agents } = useWorkspace();
  const {
    isMobile, openMobileList, isSidebarOpen, setSidebarOpen,
    isThreadDrawerOpen, toggleThreadDrawer,
  } = useLayout();
  const { isDM } = dm;
  const channel = !isDM && threadPrivacyApplies(sessionId) && session;
  const participants = session?.participants || [];
  const sessionAgents = agents.filter((a) => participants.includes(a.agentName));

  return (
    <header className="flex h-[54px] shrink-0 items-center justify-between gap-3 px-5">
      <div className="flex min-w-0 items-center gap-2.5">
        {isMobile ? (
          <Button
            variant="ghost"
            size="icon-sm"
            onClick={openMobileList}
            className="-ml-1 rounded-full text-muted-foreground"
            aria-label={t('common.back')}
          >
            <ChevronLeft className="size-4" />
          </Button>
        ) : !isSidebarOpen ? (
          <WithTooltip label={t('nav.expandSidebar')}>
            <Button
              type="button"
              variant="ghost"
              size="icon-sm"
              onClick={() => setSidebarOpen(true)}
              aria-label={t('nav.expandSidebar')}
              className="-ml-1 rounded-full text-muted-foreground hover:bg-hover hover:text-foreground"
            >
              <PanelLeftOpen className="size-4" />
            </Button>
          </WithTooltip>
        ) : null}

        {isDM ? (
          <DmTitle dm={dm} onOpenProfile={onOpenProfile} />
        ) : (
          <ThreadTitle sessionId={sessionId} session={session} />
        )}

        {!isDM && sessionAgents.length > 0 && (
          <button
            type="button"
            onClick={toggleThreadDrawer}
            className="hidden items-center -space-x-1.5 rounded-full py-0.5 pl-1 pr-2 transition-colors hover:bg-hover sm:flex"
            aria-label={t('threadResources.agents')}
          >
            {sessionAgents.slice(0, 4).map((agent) => (
              <span key={agent.agentName} className="rounded-full ring-2 ring-background">
                <AgentAvatar
                  name={agent.agentName}
                  agentType={agent.agentType}
                  size={20}
                  status={agent.status}
                  showStatus
                />
              </span>
            ))}
            {sessionAgents.length > 4 && (
              <span className="pl-2 text-[11px] text-subtle-foreground">
                +{sessionAgents.length - 4}
              </span>
            )}
          </button>
        )}
      </div>

      <div className="flex shrink-0 items-center gap-1">
        {channel && (
          <AddThreadParticipants key={`add-participants:${sessionId}`} channelName={sessionId} />
        )}

        <WithTooltip label={t('threadSettings.title')}>
          <Button
            type="button"
            variant="ghost"
            size="icon-sm"
            onClick={toggleThreadDrawer}
            aria-label={t('threadSettings.title')}
            aria-pressed={isThreadDrawerOpen}
            className={cn(
              'rounded-full text-muted-foreground hover:bg-hover hover:text-foreground',
              isThreadDrawerOpen && 'bg-selected text-foreground',
            )}
          >
            <PanelRight className="size-4" />
          </Button>
        </WithTooltip>
      </div>
    </header>
  );
}

function DmTitle({ dm, onOpenProfile }: { dm: ChatViewDm; onOpenProfile: (email: string) => void }) {
  const t = useT();
  const { setSelectedAgentName } = useLayout();
  const { counterpart } = dm;
  return (
    <h2 className="flex min-w-0 items-center gap-2 truncate text-[15px] font-medium tracking-[-0.012em]">
      <DmAvatars addresses={counterpart ? [counterpart] : dm.pairAddrs} />
      <Button
        variant="ghost"
        size="sm"
        className="-mx-1 min-w-0 shrink rounded-full px-1.5 text-[15px] font-medium disabled:opacity-100"
        disabled={!counterpart}
        onClick={() => {
          if (counterpart?.startsWith('openagents:')) setSelectedAgentName(counterpart.slice('openagents:'.length));
          else if (counterpart?.startsWith('human:')) onOpenProfile(counterpart.slice('human:'.length));
        }}
      >
        <span className="truncate">{dm.title}</span>
      </Button>
      {!dm.writable && <Badge variant="secondary">{t('header.readOnly')}</Badge>}
    </h2>
  );
}

function ThreadTitle({ sessionId, session }: { sessionId: string; session: WorkspaceSession | undefined }) {
  const t = useT();
  const { renameSession } = useWorkspace();
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState('');
  const inputRef = useRef<HTMLInputElement>(null);

  const start = () => {
    setDraft(session?.title || '');
    setEditing(true);
    setTimeout(() => inputRef.current?.select(), 0);
  };
  const commit = () => {
    setEditing(false);
    const trimmed = draft.trim();
    if (trimmed && trimmed !== session?.title) renameSession(sessionId, trimmed);
  };

  if (editing) {
    return (
      <Input
        ref={inputRef}
        value={draft}
        onChange={(e) => setDraft(e.target.value)}
        onBlur={commit}
        onKeyDown={(e) => {
          if (e.key === 'Enter') commit();
          if (e.key === 'Escape') setEditing(false);
        }}
        aria-label={t('threads.renameTitle')}
        className="h-8 min-w-0 max-w-xs rounded-[10px] text-[15px] font-medium"
        autoFocus
      />
    );
  }
  return (
    <>
      <h2 className="flex min-w-0">
        <WithTooltip label={t('header.clickToRename')}>
          <Button
            variant="ghost"
            size="sm"
            onClick={start}
            className="-mx-1 min-w-0 shrink rounded-full px-2 text-[15px] font-medium tracking-[-0.012em] text-foreground hover:bg-hover"
          >
            <span className="truncate">{session?.title || t('header.untitledThread')}</span>
          </Button>
        </WithTooltip>
      </h2>
      {session?.forkedFrom && <ForkTag forkedFrom={session.forkedFrom} />}
    </>
  );
}
