'use client';

import { useState, type KeyboardEvent } from 'react';
import { ArrowUp, Cpu, PanelLeftOpen, ShieldCheck } from 'lucide-react';
import { AgentAvatar } from '@/components/agents/agent-avatar';
import { useLayout } from '@/components/layout/layout-context';
import { Button } from '@/components/ui/button';
import { WithTooltip } from '@/components/ui/with-tooltip';
import { agentLabel } from '@/lib/helpers';
import { dmSessionId, myAddress } from '@/lib/dm';
import { useT } from '@/lib/i18n';
import { cn } from '@/lib/utils';
import { useWorkspace } from '@/lib/workspace-context';
import { EmptyConversation } from './empty-state';

let pendingHomeDraft = '';

/** Hands the home composer's text to a newly created thread, once. */
export function takeHomeDraft(): string {
  const text = pendingHomeDraft;
  pendingHomeDraft = '';
  return text;
}

/**
 * Quiet, Swan Song home canvas when no conversation is selected: warm ambient
 * light, serif heading, a generous floating composer, and one-tap pills to
 * message an online local agent or connect your computer.
 */
export function NoThreadSelected({ canStart, onNewThread }: { canStart: boolean; onNewThread: () => void }) {
  const t = useT();
  const { agents, pendingApprovals, currentUser, setCurrentSessionId } = useWorkspace();
  const { openView, isSidebarOpen, setSidebarOpen, isMobile, openMobileDetail } = useLayout();
  const [draft, setDraft] = useState('');
  const pending = pendingApprovals.length;
  const shownAgents = [...agents]
    .sort((a, b) => Number(b.status === 'online') - Number(a.status === 'online'))
    .slice(0, 6);

  const start = () => {
    if (!canStart) {
      openView('connect');
      return;
    }
    pendingHomeDraft = draft.trim();
    onNewThread();
  };

  const openAgentDm = (agentName: string) => {
    setCurrentSessionId(dmSessionId(myAddress(currentUser), `openagents:${agentName}`));
    if (isMobile) openMobileDetail();
  };

  const onKeyDown = (event: KeyboardEvent<HTMLTextAreaElement>) => {
    if (event.key === 'Enter' && !event.shiftKey && !event.nativeEvent.isComposing) {
      event.preventDefault();
      start();
    }
  };

  return (
    <div className="relative flex h-full flex-col overflow-auto">
      <div
        aria-hidden
        className="pointer-events-none absolute inset-0 bg-[radial-gradient(600px_320px_at_48%_24%,var(--glow-a),transparent_72%),radial-gradient(540px_320px_at_58%_34%,var(--glow-b),transparent_72%)]"
      />

      {!isMobile && !isSidebarOpen && (
        <div className="relative z-10 flex h-[54px] shrink-0 items-center px-5">
          <WithTooltip label={t('nav.expandSidebar')}>
            <Button
              type="button"
              variant="ghost"
              size="icon-sm"
              onClick={() => setSidebarOpen(true)}
              aria-label={t('nav.expandSidebar')}
              className="rounded-full text-muted-foreground hover:bg-hover hover:text-foreground"
            >
              <PanelLeftOpen className="size-4" />
            </Button>
          </WithTooltip>
        </div>
      )}

      <div className="relative mx-auto flex w-full max-w-[700px] flex-1 flex-col items-center justify-center px-6 pb-16">
        <h1 className="mb-3 text-center font-serif text-[32px] leading-[1.2] font-normal tracking-[-0.015em] text-foreground sm:text-[38px]">
          {t('chat.homeTitle')}
        </h1>
        <p className="mb-9 max-w-md text-center text-[14.5px] leading-relaxed text-muted-foreground">
          {t('chat.homeLead')}
        </p>

        <div className="w-full rounded-[24px] border border-line bg-card/95 py-3.5 pr-3.5 pl-5 shadow-pop transition-colors focus-within:border-line-strong">
          <textarea
            value={draft}
            onChange={(event) => setDraft(event.target.value)}
            onKeyDown={onKeyDown}
            rows={2}
            placeholder={t('chat.homePlaceholder')}
            aria-label={t('chat.homeTitle')}
            className="block min-h-8 w-full resize-none bg-transparent text-[15px] leading-[1.65] text-foreground outline-none placeholder:text-subtle-foreground"
          />
          <div className="mt-2 flex items-center justify-between gap-2">
            <button
              type="button"
              onClick={() => openView('connect')}
              className="inline-flex h-8 items-center gap-1.5 rounded-full px-2.5 text-xs text-subtle-foreground transition-colors hover:bg-hover hover:text-foreground"
            >
              <Cpu className="size-3.5" />
              <span>{agents.length > 0 ? t('nav.manageAgents') : t('nav.connectAgent')}</span>
            </button>
            <Button
              type="button"
              size="icon"
              onClick={start}
              aria-label={t('chat.homeStart')}
              title={t('chat.homeStart')}
              className="size-[34px] rounded-full"
            >
              <ArrowUp className="size-4" />
            </Button>
          </div>
        </div>

        {pending > 0 && pendingApprovals[0]?.channelName && (
          <button
            type="button"
            onClick={() => setCurrentSessionId(pendingApprovals[0].channelName!)}
            className="mt-5 inline-flex h-9 items-center gap-2 rounded-full border border-attention-line bg-attention-soft px-3.5 text-xs font-medium text-attention-ink transition-colors hover:border-attention"
          >
            <ShieldCheck className="size-3.5" />
            <span>{t('chat.homePending')}</span>
            <span className="grid h-4.5 min-w-4.5 place-items-center rounded-full bg-attention px-1.5 text-[11px] font-semibold text-attention-foreground tabular-nums">
              {pending}
            </span>
          </button>
        )}

        {shownAgents.length > 0 && (
          <section className="mt-10 w-full">
            <h3 className="mb-3 text-center text-[11.5px] font-medium tracking-[0.06em] text-subtle-foreground uppercase">
              {t('chat.homeAgents')}
            </h3>
            <div className="flex flex-wrap justify-center gap-2">
              {shownAgents.map((agent) => {
                const online = agent.status === 'online';
                return (
                  <button
                    key={agent.agentName}
                    type="button"
                    onClick={() => openAgentDm(agent.agentName)}
                    className={cn(
                      'inline-flex items-center gap-2 rounded-full border border-line bg-card/80 py-1.5 pr-3.5 pl-1.5 text-[13px] transition-all hover:border-line-strong hover:bg-card',
                      !online && 'opacity-55',
                    )}
                  >
                    <AgentAvatar
                      name={agent.agentName}
                      agentType={agent.agentType}
                      size={24}
                      status={agent.status}
                      showStatus
                    />
                    <span className="font-normal text-foreground">{agentLabel(agent)}</span>
                  </button>
                );
              })}
            </div>
          </section>
        )}
      </div>
    </div>
  );
}

export function ThreadEmpty({ dm, hasConnectedAgent }: {
  dm: { isDM: boolean; title: string | null; withPerson: boolean; self: boolean };
  hasConnectedAgent: boolean;
}) {
  if (dm.isDM) return <EmptyConversation name={dm.title || undefined} human={dm.withPerson} self={dm.self} />;
  return <EmptyConversation human={!hasConnectedAgent} />;
}
