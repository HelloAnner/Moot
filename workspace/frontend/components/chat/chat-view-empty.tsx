'use client';

import { useState, type KeyboardEvent } from 'react';
import { ArrowUp, CircleDot, Plug, ShieldCheck } from 'lucide-react';
import { AgentAvatar } from '@/components/agents/agent-avatar';
import { useLayout } from '@/components/layout/layout-context';
import { Button } from '@/components/ui/button';
import { agentLabel } from '@/lib/helpers';
import { useT } from '@/lib/i18n';
import { cn } from '@/lib/utils';
import { useWorkspace } from '@/lib/workspace-context';
import { EmptyConversation } from './empty-state';

/**
 * What was typed on the home composer, waiting for the thread it starts.
 * The New Thread dialog picks the participants; once the thread exists its
 * composer opens with this text as the draft (see NewThreadDialogHost).
 */
let pendingHomeDraft = '';

/** Hands the home composer's text to a newly created thread, once. */
export function takeHomeDraft(): string {
  const text = pendingHomeDraft;
  pendingHomeDraft = '';
  return text;
}

const CHIP = 'inline-flex h-[34px] items-center gap-[7px] rounded-full border bg-card px-3 text-sm font-medium text-foreground transition-colors hover:border-line-strong';

/**
 * Nothing is open yet: the workspace home. "What shall we discuss today?",
 * a large composer that starts a thread, quick actions, and who is online.
 */
export function NoThreadSelected({ canStart, onNewThread }: { canStart: boolean; onNewThread: () => void }) {
  const t = useT();
  const { agents, pendingApprovalsByAgent } = useWorkspace();
  const { openView } = useLayout();
  const [draft, setDraft] = useState('');
  const pending = Object.values(pendingApprovalsByAgent).reduce((sum, n) => sum + n, 0);
  const shownAgents = [...agents]
    .sort((a, b) => Number(b.status === 'online') - Number(a.status === 'online'))
    .slice(0, 6);

  const start = () => {
    if (!canStart) { openView('connect'); return; }
    // The text stays here too, so cancelling the dialog loses nothing.
    pendingHomeDraft = draft.trim();
    onNewThread();
  };
  const onKeyDown = (event: KeyboardEvent<HTMLTextAreaElement>) => {
    if (event.key === 'Enter' && !event.shiftKey && !event.nativeEvent.isComposing) {
      event.preventDefault();
      start();
    }
  };

  return (
    <div className="relative flex h-full flex-col items-center overflow-auto px-6 pb-10">
      <div aria-hidden className="pointer-events-none absolute inset-0 bg-[radial-gradient(520px_260px_at_46%_24%,var(--glow-a),transparent_70%),radial-gradient(520px_300px_at_60%_30%,var(--glow-b),transparent_70%)]" />
      <div className="relative mt-[15vh] w-full max-w-[760px]">
        <h1 className="mb-2 text-center text-[32px] leading-tight font-[650] tracking-[-0.025em]">{t('chat.homeTitle')}</h1>
        <p className="mb-7 text-center text-muted-foreground">{t('chat.homeLead')}</p>

        <div className="rounded-[24px] border border-line-strong bg-card py-3.5 pr-3.5 pl-[18px] shadow-pop transition-colors focus-within:border-subtle-foreground">
          <textarea
            value={draft}
            onChange={(event) => setDraft(event.target.value)}
            onKeyDown={onKeyDown}
            rows={2}
            placeholder={t('chat.homePlaceholder')}
            aria-label={t('chat.homeTitle')}
            className="block min-h-7 w-full resize-none bg-transparent text-[15px] leading-[1.6] text-foreground outline-none placeholder:text-subtle-foreground"
          />
          <div className="mt-1.5 flex items-center gap-1">
            <span className="flex-1" />
            <Button
              type="button"
              size="icon"
              onClick={start}
              aria-label={t('chat.homeStart')}
              title={t('chat.homeStart')}
              className="size-[34px] rounded-full"
            >
              <ArrowUp />
            </Button>
          </div>
        </div>

        <div className="mt-4 flex flex-wrap justify-center gap-2">
          <button type="button" className={CHIP} onClick={() => openView('connect')}>
            <Plug className="size-4" />{t('nav.connectAgent')}
          </button>
          <button type="button" className={CHIP} onClick={() => openView('issues')}>
            <CircleDot className="size-4" />{t('chat.homeNewIssue')}
          </button>
          {/* Amber only when something is actually waiting on this person. */}
          {pending > 0 && (
            <button type="button" className={cn(CHIP, 'border-attention-line bg-attention-soft text-attention-ink hover:border-attention')} onClick={() => openView('inbox')}>
              <ShieldCheck className="size-4" />{t('chat.homePending')}
              <span className="grid h-5 min-w-5 place-items-center rounded-full bg-attention px-1.5 text-[11.5px] font-semibold text-attention-foreground">{pending}</span>
            </button>
          )}
        </div>

        {shownAgents.length > 0 && (
          <section className="mt-11">
            <h3 className="mb-2.5 ml-0.5 text-[12.5px] font-medium text-subtle-foreground">{t('chat.homeAgents')}</h3>
            <div className="flex flex-wrap gap-2">
              {shownAgents.map((agent) => {
                const online = agent.status === 'online';
                return (
                  <span key={agent.agentName} className={cn('flex items-center gap-2.5 rounded-full border bg-card py-2 pr-3 pl-2', !online && 'opacity-55')}>
                    <AgentAvatar name={agent.agentName} agentType={agent.agentType} size={28} />
                    <span className="text-[13px] font-medium">{agentLabel(agent)}</span>
                    {online
                      ? <span className="size-1.5 rounded-full bg-success" aria-hidden />
                      : <span className="text-xs text-subtle-foreground">{t('chat.homeAgentOffline')}</span>}
                  </span>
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
