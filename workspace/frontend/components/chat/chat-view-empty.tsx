'use client';

import { MessageSquare, Plus } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Empty, EmptyContent, EmptyDescription, EmptyHeader, EmptyMedia, EmptyTitle } from '@/components/ui/empty';
import { useT } from '@/lib/i18n';
import { EmptyConversation } from './empty-state';

/** Nothing is open yet: a routines hint, or the prompt to start a thread. */
export function NoThreadSelected({ canStart, onNewThread }: { canStart: boolean; onNewThread: () => void }) {
  const t = useT();
  return (
    <Empty className="h-full">
      <EmptyHeader>
        <EmptyMedia variant="icon"><MessageSquare /></EmptyMedia>
        <EmptyTitle>{t('chat.newSessionTitle')}</EmptyTitle>
        <EmptyDescription>{t('chat.newSessionBody')}</EmptyDescription>
      </EmptyHeader>
      {canStart && (
        <EmptyContent>
          <Button onClick={onNewThread}>
            <Plus data-icon="inline-start" />
            {t('chat.newThread')}
          </Button>
        </EmptyContent>
      )}
    </Empty>
  );
}
export function ThreadEmpty({ dm, hasConnectedAgent }: {
  dm: { isDM: boolean; title: string | null; withPerson: boolean; self: boolean };
  hasConnectedAgent: boolean;
}) {
  if (dm.isDM) return <EmptyConversation name={dm.title || undefined} human={dm.withPerson} self={dm.self} />;
  return <EmptyConversation human={!hasConnectedAgent} />;
}
