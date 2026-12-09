'use client';

import type { ReactNode } from 'react';
import { Check, Copy, Trash2 } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { WithTooltip } from '@/components/ui/with-tooltip';
import { useCopyToClipboard } from '@/hooks/use-copy-to-clipboard';
import { useT } from '@/lib/i18n';
import { ProfileCollapsibleSection } from './agent-profile-section';

export interface InfoItem { icon: ReactNode; label: string; value: string; copyable?: boolean }

/** Where the agent runs and how to address it. */
export function ConnectionDetailsCard({ items }: { items: InfoItem[] }) {
  const t = useT();
  const { isCopied, copyToClipboard } = useCopyToClipboard();
  return (
    <ProfileCollapsibleSection title={t('agents.connectionDetails')}>
      <dl className="flex flex-col gap-4">
        {items.map((item) => {
          const copyLabel = t('agents.copyField', { field: item.label });
          return (
            <div key={item.label} className="min-w-0">
              <dt className="mb-1 flex items-center gap-1.5 text-xs text-muted-foreground">{item.icon}{item.label}</dt>
              <dd className="flex min-w-0 items-start justify-between gap-2">
                <span className="min-w-0 break-all font-mono text-xs leading-relaxed">{item.value}</span>
                {item.copyable && (
                  <WithTooltip label={copyLabel}><Button variant="ghost" size="icon-xs" className="shrink-0 text-muted-foreground" aria-label={copyLabel} onClick={() => copyToClipboard(item.value)}>
                        {isCopied ? <Check /> : <Copy />}
                      </Button></WithTooltip>
                )}
              </dd>
            </div>
          );
        })}
      </dl>
    </ProfileCollapsibleSection>
  );
}

export function DangerZoneCard({ onRemove }: { onRemove: () => void }) {
  const t = useT();
  return (
    <ProfileCollapsibleSection title={t('agents.dangerZone')}>
      <div className="flex flex-col items-start gap-3">
        <p className="text-xs leading-relaxed text-muted-foreground">{t('agents.removeAgentHint')}</p>
        <Button variant="destructive" size="sm" onClick={onRemove}><Trash2 data-icon="inline-start" />{t('agents.remove')}</Button>
      </div>
    </ProfileCollapsibleSection>
  );
}
