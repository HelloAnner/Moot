'use client';

import { useEffect, useState, type ReactNode } from 'react';
import { useT } from '@/lib/i18n';
import { cn } from '@/lib/utils';
import { MootMark } from './moot-mark';

/** Inputs on sign-in and invitation screens: quiet warm-paper fields. */
export const AUTH_INPUT = 'h-[44px] rounded-[13px] border-line bg-card/90 px-4 text-sm shadow-none transition-colors dark:bg-card focus-visible:border-line-strong focus-visible:ring-4 focus-visible:ring-hover';
/** Primary submit action under auth forms. */
export const AUTH_BUTTON = 'h-11 w-full rounded-[13px] font-medium tracking-[-0.01em]';
/** Quiet field label above its input. */
export const AUTH_LABEL = 'mb-1.5 block text-[12.5px] tracking-[0.01em] text-muted-foreground';

/**
 * Quiet, centered frame for sign-in and invitation pages — warm morning
 * ambient glow, sculptural serif title, generous breathing space.
 */
export function AuthShell({ title, lead, children, footer, className }: {
  title?: ReactNode;
  lead?: ReactNode;
  children: ReactNode;
  footer?: ReactNode;
  className?: string;
}) {
  const t = useT();
  const [host, setHost] = useState('');
  useEffect(() => setHost(window.location.host), []);
  return (
    <main className="relative grid min-h-screen place-items-center bg-background p-6">
      <div
        aria-hidden
        className="pointer-events-none absolute inset-0 bg-[radial-gradient(620px_380px_at_50%_32%,var(--glow-a),transparent_72%),radial-gradient(520px_340px_at_58%_48%,var(--glow-b),transparent_72%)]"
      />
      <div className={cn('relative w-full max-w-[368px]', className)}>
        <MootMark size={44} className="mx-auto mb-6 grid" />
        {title && (
          <h1 className="mb-2 text-center font-serif text-[28px] leading-[1.2] font-normal tracking-[-0.015em] text-foreground">
            {title}
          </h1>
        )}
        {lead && <p className="mb-8 text-center text-sm leading-relaxed text-muted-foreground">{lead}</p>}
        <div className="rounded-[22px] border border-line bg-card/75 p-6 shadow-panel backdrop-blur-sm">
          {children}
        </div>
        {footer && <div className="mt-6 text-center text-[13px] text-subtle-foreground">{footer}</div>}
      </div>
      {host && (
        <p className="absolute inset-x-0 bottom-6 text-center text-xs tracking-[0.02em] text-subtle-foreground/80">
          {t('localAccount.selfHosted')} · {host}
        </p>
      )}
    </main>
  );
}
