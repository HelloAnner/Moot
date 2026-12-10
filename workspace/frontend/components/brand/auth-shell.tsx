'use client';

import { useEffect, useState, type ReactNode } from 'react';
import { useT } from '@/lib/i18n';
import { cn } from '@/lib/utils';
import { MootMark } from './moot-mark';

/** Inputs on the sign-in and invite pages: taller, rounder fields (mockup `.field input`). */
export const AUTH_INPUT = 'h-[42px] rounded-[12px] border-line-strong bg-card px-3.5 text-sm shadow-none dark:bg-card focus-visible:border-subtle-foreground focus-visible:ring-4 focus-visible:ring-hover';
/** The full-width primary button under an auth form (mockup `.big-btn`). */
export const AUTH_BUTTON = 'h-11 w-full rounded-[12px] font-semibold';
/** A field label above its input. */
export const AUTH_LABEL = 'mb-1.5 block text-[13px] text-muted-foreground';

/**
 * The frame for pages outside a workspace — sign-in and invitations: a soft
 * glow on the canvas, the Moot mark, a centred 380px column, and the host it
 * is served from at the bottom.
 */
export function AuthShell({ title, lead, children, footer, className }: {
  title?: ReactNode;
  lead?: ReactNode;
  children: ReactNode;
  footer?: ReactNode;
  className?: string;
}) {
  const t = useT();
  // Read after mount so server and client render the same markup.
  const [host, setHost] = useState('');
  useEffect(() => setHost(window.location.host), []);
  return (
    <main className="relative grid min-h-screen place-items-center bg-background p-6">
      <div aria-hidden className="pointer-events-none absolute inset-0 bg-[radial-gradient(560px_320px_at_50%_38%,var(--glow-a),transparent_70%),radial-gradient(480px_300px_at_56%_46%,var(--glow-b),transparent_70%)]" />
      <div className={cn('relative w-full max-w-[380px]', className)}>
        <MootMark size={44} className="mx-auto mb-5 grid" />
        {title && <h1 className="mb-1.5 text-center text-2xl font-[650] tracking-[-0.02em]">{title}</h1>}
        {lead && <p className="mb-7 text-center text-muted-foreground">{lead}</p>}
        {children}
        {footer && <div className="mt-[22px] text-center text-[13px] text-subtle-foreground">{footer}</div>}
      </div>
      {host && <p className="absolute inset-x-0 bottom-[22px] text-center text-xs text-subtle-foreground">{t('localAccount.selfHosted')} · {host}</p>}
    </main>
  );
}
