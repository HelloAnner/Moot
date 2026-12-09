'use client';

import {
  Bot, CircleDot, FileText, Inbox, MessageSquare,
} from 'lucide-react';
import { Badge } from '@/components/ui/badge';
import { UnreadBadge } from '@/components/ui/unread-badge';
import {
  SidebarGroup,
  SidebarGroupContent,
  SidebarGroupLabel,
  SidebarMenu,
  SidebarMenuBadge,
  SidebarMenuButton,
  SidebarMenuItem,
} from '@/components/ui/sidebar';
import { useWorkspace } from '@/lib/workspace-context';
import { isRecentAgent } from '@/lib/helpers';
import { countFiles } from '@/components/files/file-utils';
import { latestUnreadIssueId, unreadIssueCounts } from '@/lib/signals';
import { useT } from '@/lib/i18n';
import { cn } from '@/lib/utils';
import type { KeyboardEvent } from 'react';
import { useLayout, type ViewMode } from './layout-context';

interface NavItem {
  mode: ViewMode;
  label: string;
  icon: React.ReactNode;
  count?: number;
  /** Render the count as a red attention badge (something needs the user). */
  urgent?: boolean;
  /** Attention dot beside the label (unread threads, mentions, DMs). */
  unread?: boolean;
}

/** `onNavigate` lets the mobile drawer close itself once a view is picked. */
export function NavMain({ onNavigate }: { onNavigate?: () => void }) {
  const { viewMode, openView, setThreadFilter, setPendingIssueId } = useLayout();
  const { workspace, agents, unreadNotificationCount, unreadThreadsTotal, unreadSignals } = useWorkspace();
  const t = useT();
  const unreadIssues = Object.values(unreadIssueCounts(unreadSignals)).reduce((sum, n) => sum + n, 0);
  // The issues badge opens the newest unread issue; the row itself still opens the list.
  const openLatestUnreadIssue = () => {
    const issueId = latestUnreadIssueId(unreadSignals);
    openView('issues');
    if (issueId) setPendingIssueId(issueId);
    onNavigate?.();
  };

  const hasAgents = agents.filter((a) => isRecentAgent(a) && !a.builtin).length > 0;
  const items: NavItem[] = [
    {
          mode: 'threads',
          label: t('views.threads'),
          icon: <MessageSquare />,
          count: unreadThreadsTotal,
        },
    {
      mode: 'issues',
      label: t('views.issues'),
      icon: <CircleDot />,
      count: unreadIssues,
      urgent: true,
    },
    ...(hasAgents
      ? ([
          { mode: 'files', label: t('views.files'), icon: <FileText /> },
          {
            mode: 'inbox',
            label: t('views.inbox'),
            icon: <Inbox />,
            count: unreadNotificationCount > 0 ? unreadNotificationCount : undefined,
          },
          // v1.1 M2: team specialists directory
          { mode: 'agents', label: t('collab.viewAgents'), icon: <Bot /> },
        ] as NavItem[])
      : []),
  ];

  return (
    <SidebarGroup>
      <SidebarGroupLabel>{t('nav.collaboration')}</SidebarGroupLabel>
      <SidebarGroupContent>
        <SidebarMenu className="gap-0.25">
          {items.filter((item) => item.mode !== 'agents' || workspace?.settings?.services_enabled === true).map((item) => (
            <SidebarMenuItem key={item.mode}>
              <SidebarMenuButton
                tooltip={item.label}
                isActive={viewMode === item.mode}
                onClick={() => {
                  if (item.mode === 'threads') { setThreadFilter('all'); }
                  openView(item.mode);
                  onNavigate?.();
                }}
              >
                {item.icon}
                <span>{item.label}</span>

              </SidebarMenuButton>
              {item.count !== undefined && item.count > 0 && (
                <SidebarMenuBadge
                  className={cn('group-data-[collapsible=icon]:hidden', item.mode === 'issues' && 'pointer-events-auto cursor-pointer hover:ring-2 hover:ring-destructive/30 rounded-full')}
                  {...(item.mode === 'issues' ? {
                    role: 'button',
                    tabIndex: 0,
                    title: t('nav.openLatestUnreadIssue'),
                    'aria-label': t('nav.openLatestUnreadIssue'),
                    onClick: openLatestUnreadIssue,
                    onKeyDown: (e: KeyboardEvent) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); openLatestUnreadIssue(); } },
                  } : {})}
                >
                  {item.urgent || item.mode === 'inbox' || item.mode === 'threads' ? (
                    <UnreadBadge count={item.count} />
                  ) : (
                    <Badge variant="secondary" className="h-4 min-w-4 justify-center px-1 tabular-nums">
                      {item.count > 99 ? '99+' : item.count}
                    </Badge>
                  )}
                </SidebarMenuBadge>
              )}
            </SidebarMenuItem>
          ))}
        </SidebarMenu>
      </SidebarGroupContent>
    </SidebarGroup>
  );
}
