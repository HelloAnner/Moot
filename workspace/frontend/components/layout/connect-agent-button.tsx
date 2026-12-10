'use client';

import { useState } from 'react';
import { CirclePlus } from 'lucide-react';
import { SidebarMenuButton } from '@/components/ui/sidebar';
import { useWorkspace } from '@/lib/workspace-context';
import { cn } from '@/lib/utils';
import { hasAddedWorkspaceAgent } from '@/lib/first-run-entry';
import styles from './connect-agent-button.module.css';

type ConnectAgentButtonProps = {
  label: string;
  active: boolean;
  showLabels?: boolean;
  onClick: () => void;
};

/** Shared connection entry point for the desktop rail and mobile drawer. */
export function ConnectAgentButton({ label, active, showLabels = true, onClick }: ConnectAgentButtonProps) {
  const { agents, loading, workspaceLoadError } = useWorkspace();
  const needsAgent = !loading && !workspaceLoadError && !hasAddedWorkspaceAgent(agents);
  // Expanded, the tooltip only earns its place when the label is cut off
  // (long translations): checked on hover, before the tooltip's open delay.
  const [truncated, setTruncated] = useState(false);
  return (
    <SidebarMenuButton
      aria-label={label}
      // Expanded, the inbox envelope sits to the right, so the tooltip drops below.
      tooltip={{ children: label, hidden: showLabels && !truncated, side: showLabels ? 'bottom' : 'right' }}
      isActive={active}
      aria-current={active ? 'page' : undefined}
      onClick={onClick}
      onPointerEnter={(event) => {
        const text = event.currentTarget.querySelector<HTMLElement>('[data-label]');
        setTruncated(!!text && text.scrollWidth > text.clientWidth);
      }}
      // An icon like the rest of the rail when collapsed; expanded, an
      // outlined row so it still reads as the primary action.
      className={cn(
        'min-w-8 gap-2 text-subtle-foreground duration-200 ease-linear hover:bg-hover hover:text-foreground',
        'data-active:bg-selected data-active:text-foreground',
        'focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-sidebar',
        showLabels ? 'rounded-[9px] border border-line-strong bg-raised text-foreground' : 'mx-auto size-[38px]! justify-center! rounded-[11px] px-0',
        needsAgent && !active && styles.attention,
      )}
    >
      <CirclePlus aria-hidden="true" />
      {/* truncate clips at the span's box, which is exactly one line tall: on
          Windows' CJK fonts at fractional display scaling the glyph bottoms
          fell outside it and were cut off. The padding gives them room. */}
      {showLabels && <span data-label className="min-w-0 truncate py-0.5">{label}</span>}
    </SidebarMenuButton>
  );
}
