import { cn } from '@/lib/utils';

/**
 * The Moot logo mark — a quiet, sculptural monogram in warm ink.
 * Uses a fine editorial serif "M" inside a softly rounded square.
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
      className={cn(
        'inline-grid shrink-0 select-none place-items-center bg-primary font-serif font-normal leading-none tracking-[-0.02em] text-primary-foreground shadow-[inset_0_1px_0_rgba(255,255,255,0.12)]',
        className,
      )}
      style={{
        width: size,
        height: size,
        borderRadius: Math.round(size * 0.34),
        fontSize: Math.round(size * 0.56),
      }}
    >
      M
    </span>
  );
}
