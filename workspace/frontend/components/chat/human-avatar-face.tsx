import { cn } from '@/lib/utils';

/** The letter a person's avatar shows: their name's first letter, else their email's. */
export function humanInitial(seed: string, name?: string | null): string {
  const source = (name || '').trim() || seed.replace(/^human:/, '').trim();
  const letter = Array.from(source)[0] || '?';
  return letter.toUpperCase();
}

/**
 * A person's avatar without the roster lookup: the photo when there is one,
 * else a neutral initial. People stay black-and-white so that colour in a
 * thread always means an agent. The workspace's HumanAvatar resolves the
 * photo and name from the team roster; the shared thread pages (no roster)
 * render this directly with the same seed.
 */
export function HumanAvatarFace({ seed, name, url, onError, className }: {
  seed: string;
  name?: string | null;
  url?: string | null;
  onError?: () => void;
  className?: string;
}) {
  return (
    <span
      className={cn('flex size-7 shrink-0 items-center justify-center overflow-hidden rounded-full border bg-muted font-semibold text-muted-foreground [container-type:size]', className)}
      aria-hidden="true"
    >
      {url
        ? <img src={url} alt="" className="size-full object-cover" onError={onError} />
        // Drawn from an attribute so the letter stays out of the row's text
        // content (screen readers and text matching see only the name).
        : <span data-initial={humanInitial(seed, name)} className="text-[44cqh] leading-none before:content-[attr(data-initial)]" />}
    </span>
  );
}
