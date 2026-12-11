'use client';

import { Sidebar } from '@/components/ui/sidebar';
import { cn } from '@/lib/utils';
import { ListPanel } from './list-panel';

/**
 * Minimal two-column shell sidebar: just the quiet conversation list panel,
 * without an extra icon rail. Collapsing hides it smoothly so the conversation
 * canvas can breathe full-width.
 */
export function AppSidebar() {
  return (
    <Sidebar
      collapsible="none"
      className={cn(
        'h-full shrink-0 overflow-hidden bg-transparent transition-[width] duration-200 ease-out',
      )}
    >
      <div className="flex h-full min-h-0 w-full">
        <ListPanel />
      </div>
    </Sidebar>
  );
}
