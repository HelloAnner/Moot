import { cn } from '@/lib/utils';

/**
 * The Moot logo mark. Until the final logo is chosen this is a placeholder
 * "M" on an inverted rounded square (black on light, white on dark), as in
 * docs/design/moot-ui-mockup.html. Swap the artwork here and every use of the
 * mark follows.
 */
export function MootMark({ size = 30, className, title }: {
  /** Edge length in px. Corner radius and glyph scale with it. */
  size?: number;
  className?: string;
  /** Accessible name; leave empty when the mark sits next to the word "Moot". */
  title?: string;
}) {
  return (
    <span
      role={title ? 'img' : undefined}
      aria-label={title || undefined}
      aria-hidden={title ? undefined : true}
      className={cn('inline-grid shrink-0 select-none place-items-center bg-primary font-bold leading-none tracking-[-0.02em] text-primary-foreground', className)}
      style={{ width: size, height: size, borderRadius: Math.round(size * 0.3), fontSize: Math.round(size * 0.5) }}
    >
      M
    </span>
  );
}
