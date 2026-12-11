'use client';

import { useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import { Bot, Cpu, MessageSquare, Search } from 'lucide-react';
import { useMe } from '@/hooks/use-me';
import { canAccessSettingsSection } from '@/components/settings/admin-context';
import { SETTINGS_GROUPS } from '@/components/settings/settings-nav';
import { currentRouteSearch } from '@/lib/route-search';
import {
  Command,
  CommandDialog,
  CommandEmpty,
  CommandGroup,
  CommandInput,
  CommandItem,
  CommandList,
  CommandShortcut,
} from '@/components/ui/command';
import { AgentAvatar } from '@/components/agents/agent-avatar';
import { agentLabel, isRecentAgent } from '@/lib/helpers';
import { dmSessionId, myAddress } from '@/lib/dm';
import { useWorkspace } from '@/lib/workspace-context';
import { useT } from '@/lib/i18n';
import { useModKey } from '@/hooks/use-mod-key';
import { Button } from '@/components/ui/button';
import { WithTooltip } from '@/components/ui/with-tooltip';
import { useLayout } from './layout-context';

const SETTING_KEYWORDS: Record<string, string[]> = {
  devices: ['device', 'computer', 'node', '设备', '电脑'],
  members: ['invite', 'people', '邀请', '成员'],
};

/**
 * Quiet ⌘K command palette over conversations, local agents, local device
 * setup and account/workspace settings.
 */
export function SearchMenu({ iconOnly = true }: { iconOnly?: boolean } = {}) {
  const [open, setOpen] = useState(false);
  const { workspace, sessions, agents, currentUser, setCurrentSessionId } = useWorkspace();
  const { openView, openMobileDetail } = useLayout();
  const me = useMe(workspace?.slug || workspace?.workspaceId);
  const router = useRouter();
  const t = useT();
  const mod = useModKey();
  const shortcut = `${mod}${mod === '⌘' ? '' : '+'}K`;

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key.toLowerCase() === 'k' && (e.metaKey || e.ctrlKey)) {
        e.preventDefault();
        setOpen((prev) => !prev);
      }
    };
    document.addEventListener('keydown', onKeyDown);
    return () => document.removeEventListener('keydown', onKeyDown);
  }, []);

  const threads = sessions.filter((s) => s.status !== 'deleted' && !s.sessionId.startsWith('dm:'));
  const recentAgents = agents.filter(isRecentAgent);
  const settings = SETTINGS_GROUPS.flatMap((group) => group.sections)
    .filter(({ slug }) => canAccessSettingsSection(me, slug));

  const run = (fn: () => void) => {
    fn();
    setOpen(false);
  };

  return (
    <>
      <WithTooltip label={t('search.trigger', { shortcut })}>
        <Button
          type="button"
          variant="ghost"
          size={iconOnly ? 'icon-sm' : 'sm'}
          onClick={() => setOpen(true)}
          aria-label={t('search.trigger', { shortcut })}
          className="rounded-full text-muted-foreground hover:bg-hover hover:text-foreground"
        >
          <Search className="size-4" />
          {!iconOnly && <span className="truncate">{t('search.label')}</span>}
        </Button>
      </WithTooltip>

      <CommandDialog
        open={open}
        onOpenChange={setOpen}
        title={t('search.dialogTitle')}
        description={t('search.dialogDescription')}
      >
        <Command>
          <CommandInput placeholder={t('search.placeholder')} />
          <CommandList>
            <CommandEmpty>{t('search.empty')}</CommandEmpty>

            {threads.length > 0 && (
              <CommandGroup heading={t('search.groupThreads')}>
                {threads.map((session) => (
                  <CommandItem
                    key={session.sessionId}
                    value={`thread ${session.title} ${session.sessionId}`}
                    onSelect={() =>
                      run(() => {
                        openView('threads');
                        setCurrentSessionId(session.sessionId);
                        openMobileDetail();
                      })
                    }
                  >
                    <MessageSquare />
                    <span className="truncate">{session.title || t('search.untitledThread')}</span>
                  </CommandItem>
                ))}
              </CommandGroup>
            )}

            {recentAgents.length > 0 && (
              <CommandGroup heading={t('search.groupAgents')}>
                {recentAgents.map((agent) => (
                  <CommandItem
                    key={agent.agentName}
                    value={`agent ${agent.agentName} ${agentLabel(agent)}`}
                    onSelect={() =>
                      run(() => {
                        openView('threads');
                        setCurrentSessionId(dmSessionId(myAddress(currentUser), `openagents:${agent.agentName}`));
                        openMobileDetail();
                      })
                    }
                  >
                    <AgentAvatar
                      name={agent.agentName}
                      size={20}
                      status={agent.status}
                      className="[&_svg]:size-full!"
                    />
                    <span className="truncate">{agentLabel(agent)}</span>
                    <CommandShortcut className="tracking-normal">
                      {agent.status === 'online' ? t('agentStatus.online') : t('agentStatus.offline')}
                    </CommandShortcut>
                  </CommandItem>
                ))}
              </CommandGroup>
            )}

            <CommandGroup heading={t('search.groupPages')}>
              <CommandItem
                value={`connect local agent ${t('nav.connectAgent')} ${t('nav.manageAgents')}`}
                keywords={['device', 'local', 'agent', '本地', '设备']}
                onSelect={() => run(() => openView('connect'))}
              >
                <Cpu />
                <span className="truncate">{agents.length > 0 ? t('nav.manageAgents') : t('nav.connectAgent')}</span>
              </CommandItem>
              <CommandItem
                value={`threads ${t('views.threads')}`}
                onSelect={() => run(() => openView('threads'))}
              >
                <Bot />
                <span className="truncate">{t('views.threads')}</span>
              </CommandItem>
            </CommandGroup>

            {settings.length > 0 && workspace && (
              <CommandGroup heading={t('search.groupSettings')}>
                {settings.map(({ slug, labelKey, icon: Icon }) => (
                  <CommandItem
                    key={slug}
                    value={`setting ${t(labelKey)}`}
                    keywords={SETTING_KEYWORDS[slug]}
                    onSelect={() => run(() => router.push(`/${workspace.slug}/settings/${slug}${currentRouteSearch()}`))}
                  >
                    <Icon />
                    <span className="truncate">{t(labelKey)}</span>
                  </CommandItem>
                ))}
              </CommandGroup>
            )}
          </CommandList>
        </Command>
      </CommandDialog>
    </>
  );
}
