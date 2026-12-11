'use client';

import { ArrowLeft, ArrowRight } from 'lucide-react';
import { useT } from '@/lib/i18n';
import { Button } from '@/components/ui/button';

/**
 * Quiet editorial intro banner for first-device pairing — warm ambient glow,
 * refined serif heading, zero visual clutter.
 */
export function OnboardingConnectionHero({ workspaceName, onBack, onSetup }: { workspaceName: string; onBack?: () => void; onSetup?: () => void }) {
  const t = useT();
  const openSetup = () => {
    onSetup?.();
    const scroll = () => {
      const reduceMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
      document.getElementById('onboarding-device-setup')?.scrollIntoView({ behavior: reduceMotion ? 'instant' : 'smooth', block: 'start' });
    };
    if (document.getElementById('onboarding-device-setup')) scroll();
    else window.requestAnimationFrame(scroll);
  };

  return (
    <section
      className="relative isolate overflow-hidden border-b border-line bg-card/55 px-6 py-8 sm:px-10"
      aria-labelledby="onboarding-connection-title"
    >
      <div
        aria-hidden="true"
        className="pointer-events-none absolute inset-0 -z-10 bg-[radial-gradient(520px_260px_at_24%_20%,var(--glow-a),transparent_72%),radial-gradient(460px_260px_at_78%_50%,var(--glow-b),transparent_72%)]"
      />

      <div className="mx-auto max-w-3xl">
        {onBack && (
          <Button
            type="button"
            variant="ghost"
            size="xs"
            onClick={onBack}
            className="mb-3 -ml-2 rounded-full text-muted-foreground hover:bg-hover hover:text-foreground"
          >
            <ArrowLeft data-icon="inline-start" />
            {t('connect.nodeBack')}
          </Button>
        )}

        <p className="text-[11px] font-medium tracking-[0.14em] text-subtle-foreground uppercase">
          {workspaceName} · {t('nav.connectAgent')}
        </p>
        <h1
          id="onboarding-connection-title"
          className="mt-2.5 max-w-xl font-serif text-[28px] leading-[1.2] font-normal tracking-[-0.015em] text-balance text-foreground sm:text-[32px]"
        >
          {t('onboarding.connectionTitle')}
        </h1>
        <p className="mt-2.5 max-w-lg text-sm leading-relaxed text-muted-foreground">
          {t('onboarding.visualIntro')}
        </p>
        <Button
          type="button"
          variant="link"
          size="sm"
          onClick={openSetup}
          className="group/cta mt-3 h-auto px-0 text-xs font-medium text-foreground hover:no-underline"
        >
          {t('onboarding.visualSetupCta')}
          <ArrowRight data-icon="inline-end" className="size-3.5 transition-transform group-hover/cta:translate-x-0.5 motion-reduce:transform-none" />
        </Button>
      </div>
    </section>
  );
}
