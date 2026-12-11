import { addressName, dmCounterpart } from '@/lib/dm';
import type { MessageKey } from '@/lib/i18n';
import { UNREAD_COUNT_CLASS } from '@/components/ui/unread-badge';

// ── DM helpers ──

export function dmDisplayTitle(pair: string[], me: string): string {
  const counterpart = dmCounterpart(pair, me);
  if (counterpart) return addressName(counterpart);
  return pair.map(addressName).join(' ↔ ');
}

export function dmDedupKey(pair: string[], me: string): string {
  const counterpart = dmCounterpart(pair, me);
  return counterpart ? `counterpart:${counterpart}` : `pair:${pair.join(',')}`;
}

export const dmRowId = (agents: readonly string[]) => `dm:${agents[0]},${agents[1]}`;

// ── Filter tabs ──

export type FilterTab = 'all' | 'channels' | 'starred' | 'archived' | 'dms';

export const TABS: { id: FilterTab; labelKey: MessageKey }[] = [
  { id: 'all', labelKey: 'threads.tabAll' },
  { id: 'dms', labelKey: 'threads.tabDms' },
  { id: 'channels', labelKey: 'threads.tabChannels' },
  { id: 'starred', labelKey: 'threads.tabStarred' },
  { id: 'archived', labelKey: 'threads.tabArchived' },
];

export type SortOrder = 'recent' | 'oldest' | 'title';

export interface SearchHit {
  channelName: string;
  snippet: string;
  messageId: string;
}

export function highlightMatch(text: string, query: string): React.ReactNode {
  if (!query) return text;
  const idx = text.toLowerCase().indexOf(query.toLowerCase());
  if (idx === -1) return text;
  return (
    <>
      {text.slice(0, idx)}
      <mark className="rounded-sm bg-selected px-0.5 font-medium text-foreground">
        {text.slice(idx, idx + query.length)}
      </mark>
      {text.slice(idx + query.length)}
    </>
  );
}

// ── Row surface, shared by group and DM rows ──

export const ROW_BASE =
  'group relative my-0.5 flex shrink-0 cursor-pointer items-center gap-3 rounded-[13px] px-2.5 py-2.5 transition-colors duration-150 ' +
  'focus-visible:ring-1 focus-visible:ring-ring focus-visible:ring-inset focus-visible:outline-none';
export const ROW_SELECTED = 'bg-selected';
export const ROW_IDLE = 'hover:bg-hover has-data-[state=open]:bg-hover';

export const UNREAD_ACCENT = UNREAD_COUNT_CLASS;
export const MENTION_ACCENT = UNREAD_COUNT_CLASS;
