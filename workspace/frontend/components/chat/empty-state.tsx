'use client';

import { useT } from '@/lib/i18n';

export function EmptyConversation({ name, human = false, self = false }: { name?: string; human?: boolean; self?: boolean }) {
  const t = useT();
  const title = self
    ? t('peopleMessaging.selfDmTitle')
    : name
      ? t('onboarding.conversationWith', { name })
      : t('onboarding.allSetTitle');
  const body = t(self ? 'peopleMessaging.selfDmBody' : human ? 'onboarding.humanConversationBody' : 'onboarding.allSetBody');

  return (
    <div className="flex h-full flex-col items-center justify-center px-6 text-center">
      <h2 className="font-serif text-[26px] leading-snug font-normal tracking-[-0.015em] text-foreground">
        {title}
      </h2>
      <p className="mt-2.5 max-w-sm text-sm leading-relaxed text-muted-foreground">
        {body}
      </p>
    </div>
  );
}
