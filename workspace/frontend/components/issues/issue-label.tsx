'use client';
import { X } from 'lucide-react';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { useT } from '@/lib/i18n';
import { cn } from '@/lib/utils';

/**
 * Labels are free text. They render as neutral outlined chips — colour in the
 * interface is reserved for agents and for things waiting on a person — and
 * the dot's shade, hashed from the label, still tells labels apart.
 */
const LABEL_PALETTE = [
  'text-foreground',
  'text-foreground [&>span:first-child]:opacity-45',
  'text-muted-foreground',
  'text-foreground [&>span:first-child]:opacity-25',
  'text-muted-foreground [&>span:first-child]:opacity-40',
];

/** The same label keeps its color across the list, board, and issue details. */
export function IssueLabel({ label, onRemove, disabled }: {
  label: string; onRemove?: () => void; disabled?: boolean;
}) {
  const t = useT();
  const hash = Array.from(label.toLowerCase()).reduce((value, char) => (value * 31 + char.codePointAt(0)!) >>> 0, 0);
  return <Badge variant="outline" title={label} className={cn('max-w-full gap-1.5', onRemove && 'overflow-visible pr-1', LABEL_PALETTE[hash % LABEL_PALETTE.length])}>
    <span aria-hidden className="size-1.5 shrink-0 rounded-full bg-current opacity-70" />
    <span className="truncate">{label}</span>
    {onRemove && <Button type="button" variant="ghost" size="icon-xs" disabled={disabled} onClick={onRemove} aria-label={t('issues.removeLabel', { label })}
      className="size-4 rounded-full text-current opacity-50 hover:bg-current/10 hover:text-current hover:opacity-100 focus-visible:opacity-100"><X /></Button>}
  </Badge>;
}
