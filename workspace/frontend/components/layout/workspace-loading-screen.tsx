'use client';

import { useT } from '@/lib/i18n';
import { MootMark } from '@/components/brand/moot-mark';

export function WorkspaceLoadingScreen() {
  const t = useT();

  return (
    <div className="fixed inset-0 z-50 flex flex-col items-center justify-center bg-background">
      <div
        aria-hidden
        className="pointer-events-none absolute inset-0 bg-[radial-gradient(520px_300px_at_50%_40%,var(--glow-a),transparent_72%)]"
      />
      <div className="relative flex flex-col items-center gap-4">
        <MootMark size={48} className="animate-[pulse_2.6s_ease-in-out_infinite]" />
        <div className="text-center">
          <h1 className="font-serif text-[22px] font-normal tracking-[-0.015em] text-foreground">Moot</h1>
          <p className="mt-0.5 text-xs tracking-[0.04em] text-subtle-foreground">{t('nav.workspaceFallback')}</p>
        </div>
      </div>
    </div>
  );
}
