'use client';

import { ThreadList } from '@/components/threads/thread-list';

/**
 * The left conversation panel: a quiet linen sheet holding group chats, direct
 * messages, the local-agent status anchor and the account row.
 */
export function ListPanel() {
  return (
    <div className="my-2.5 ms-2.5 flex min-w-0 flex-1 flex-col overflow-hidden rounded-panel border border-line bg-card shadow-panel">
      <ThreadList />
    </div>
  );
}
