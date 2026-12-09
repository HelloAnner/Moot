'use client';
import { workspaceApi } from '@/lib/api';
import { ArtifactPanel } from '@/components/artifacts/artifact-panel';
import { useThreadArtifactPreview } from '@/components/artifacts/thread-artifact-controller';
import { resourcePath } from '@/lib/resource-link';
import { threadPath, messagePath, requestedThreadId, requestedMessageId } from '@/lib/thread-link';
import { desktopHost } from '@/lib/desktop-host';
import { Activity, useEffect, useRef } from 'react';
import { useDesktopWorkspaceState } from './use-desktop-workspace-state';
import { useSignalNotifications } from './use-signal-notifications';
import { useLandingNote } from './use-landing-note';
import { useDesktopThreadLinks } from './use-desktop-thread-links';
import { SidebarInset, SidebarProvider } from '@/components/ui/sidebar';
import { AppSidebar } from './app-sidebar';
import { ArtifactSplitView } from './artifact-split-view';
import { AppHeader } from './app-header';
import { MobileShell } from './mobile-shell';
import { ImportSessionsHost } from '@/components/agents/import-sessions-host';
import { useLayout, RAIL_WIDTH_COLLAPSED, RAIL_WIDTH_EXPANDED } from './layout-context';
import { cn } from '@/lib/utils';
import { ChatView } from '@/components/chat/chat-view';
import { FilePreview } from '@/components/files/file-preview';
import { TrashView } from '@/components/files/trash-view';
import { ConnectAgentView } from '@/components/connect/connect-agent-view';
import { AgentProfilePanel } from '@/components/agents/agent-profile-panel';
import { MonitorGrid } from '@/components/monitor/monitor-grid';
import { IssuesView } from '@/components/issues/issues-view';
import { InboxView } from '@/components/inbox/inbox-view';
import { AgentDirectoryView } from '@/components/agents/agent-directory-view';
 // v1.1 M2
import { useWorkspace } from '@/lib/workspace-context';
import { dmCounterpart, myAddress } from '@/lib/dm';
import { NewThreadDialogHost } from '@/components/threads/new-thread-dialog-host';
import { WorkspaceLoadError } from './workspace-load-error';
import { WorkspaceLoadingScreen } from './workspace-loading-screen';

/** Narrowest the workspace shell lays out at — the desktop app's minimum window width. */
export const WORKSPACE_MIN_WIDTH = 960;

export function Wrapper() {
  useThreadArtifactPreview();
  useDesktopWorkspaceState();
  useSignalNotifications();
  useDesktopThreadLinks();
  useLandingNote();
  const {
    isMobile, viewMode, isAgentPanelOpen, isSidebarOpen, setSidebarOpen,
    hasListPanel, splitBrowser, showBrowserPreview, isRailExpanded, conversationWidth, setConversationWidth,
    filesSection, selectedAgentName, setSelectedAgentName, openView,
  } = useLayout();

  // v1.1 M2: `#?agent=<name>` (where an agent invite lands) opens the agent
  // directory; the directory itself picks the agent out of the hash.
  useEffect(() => {
    const hash = window.location.hash;
    const q = hash.indexOf('?');
    if (q >= 0 && new URLSearchParams(hash.slice(q + 1)).has('agent')) openView('agents');
  }, []); // eslint-disable-line react-hooks/exhaustive-deps
  const { workspaceLoadError, retryWorkspace, monitorMode, loading, currentSessionId, currentUser, selectedFileId } = useWorkspace();
  // Resolve a stable identity before writing the URL; never expose DM participants.
  useEffect(() => {
    if (loading || workspaceLoadError || desktopHost()) return;
    let active = true;
    const update = async () => {
      const url = new URL(window.location.href);
      const workspaceSlug = decodeURIComponent(url.pathname.split('/')[1]);
      if (viewMode === 'issues') return;
      if (viewMode === 'files') {
        url.pathname = resourcePath(workspaceSlug, viewMode, selectedFileId);
      } else if (viewMode === 'threads' && currentSessionId) {
        try {
          const link = await workspaceApi.getThreadLink(currentSessionId);
          if (!active) return;
          const linkedThread = requestedThreadId(url.href);
          const messageId = linkedThread === link.id || linkedThread === currentSessionId ? requestedMessageId(url.href) : null;
          url.pathname = messageId ? messagePath(workspaceSlug, link.id, messageId) : threadPath(workspaceSlug, link.id);
        } catch { return; }
      } else if (viewMode !== 'threads') {
        url.pathname = `/${encodeURIComponent(workspaceSlug)}`;
      }
      for (const key of ['thread', 'issue', 'file', 'message']) url.searchParams.delete(key);
      if (active && url.href !== window.location.href) window.history.replaceState(window.history.state, '', url);
    };
    void update();
    return () => { active = false; };
  }, [loading, workspaceLoadError, currentSessionId, viewMode, selectedFileId, currentUser.id]);
  const visitedViews = useRef(new Set([viewMode]));
  visitedViews.current.add(viewMode);

  // Auto-dismiss the docked agent-profile panel when the user navigates away:
  // switching to another thread (incl. starting a new chat) or to another view
  // should not leave the profile pinned to the right. It stays open only while
  // the selected agent's own DM is the active session in the threads view.
  // Compared against previous values so merely *opening* the panel (which sets
  // session+view+agent in the same tick) doesn't immediately close it.
  const prevNavRef = useRef<{ session: string | null; view: string }>({ session: currentSessionId, view: viewMode });
  useEffect(() => {
    const navChanged =
      prevNavRef.current.session !== currentSessionId || prevNavRef.current.view !== viewMode;
    prevNavRef.current = { session: currentSessionId, view: viewMode };
    if (!navChanged || !selectedAgentName) return;
    // Either the viewer's own DM id or a legacy `human:user` one with this agent.
    const isAgentDm = dmCounterpart(currentSessionId, myAddress(currentUser)) === `openagents:${selectedAgentName}`;
    if (viewMode !== 'threads' || !isAgentDm) setSelectedAgentName(null);
  }, [currentSessionId, viewMode, selectedAgentName, setSelectedAgentName, currentUser]);

  if (loading) {
    return <WorkspaceLoadingScreen />;
  }

  if (workspaceLoadError) {
    return <WorkspaceLoadError status={workspaceLoadError.status} onRetry={retryWorkspace} />;
  }

  if (isMobile) {
    return <>
      <MobileShell />
      <ImportSessionsHost />
    </>;
  }

  const listSuppressed = viewMode === 'threads' && monitorMode;
  const sidebarOpen = isSidebarOpen && hasListPanel && !listSuppressed;

  // The shell sizes itself: rail width plus the list panel when it is showing.
  // Expanding the rail to show labels widens the shell by the same amount.
  const railWidth = isRailExpanded ? RAIL_WIDTH_EXPANDED : RAIL_WIDTH_COLLAPSED;
  const shellWidth = railWidth + (sidebarOpen ? 388 : 0);

  return (
    <div className="h-[calc(100vh-var(--oa-banner-h,0px))] w-full overflow-x-auto overflow-y-hidden">
    <SidebarProvider
      open={sidebarOpen}
      onOpenChange={setSidebarOpen}
      className="relative h-full min-h-0 bg-sidebar [&_.container-fluid]:px-5"
      style={{
        minWidth: WORKSPACE_MIN_WIDTH,
        '--sidebar-width': `${shellWidth}px`,
        '--sidebar-width-icon': `${railWidth}px`,
        '--header-height': '48px',
      } as React.CSSProperties}
    >
      <AppSidebar />

      <SidebarInset
        className={cn(
          'my-2 me-2 min-w-0 overflow-hidden rounded-e-xl border-y border-e',
          !sidebarOpen && 'rounded-s-xl border-s',
        )}
      >
        {viewMode !== 'connect' && <AppHeader />}
        <div className="relative flex min-h-0 grow overflow-hidden">
          {viewMode === 'threads' && monitorMode ? (
            /* Monitor mode: 2x3 grid over the whole detail area */
            <div className="relative flex-1 min-w-0">
              <MonitorGrid />
              {isAgentPanelOpen && <AgentProfilePanel />}
            </div>
          ) : viewMode === 'threads' && splitBrowser && showBrowserPreview ? (
            /* Split view: conversation + artifact side by side */
            <ArtifactSplitView width={conversationWidth} onResize={setConversationWidth} conversation={
              <>
                <div className="h-full">
                  <ChatView />
                </div>
                {isAgentPanelOpen && <AgentProfilePanel />}
              </>
            } preview={<ArtifactPanel />} />
          ) : (
            <div className="relative flex-1 min-w-0 overflow-hidden bg-background">
              {visitedViews.current.has('threads') && (
                <Activity mode={viewMode === 'threads' ? 'visible' : 'hidden'}>
                  <div className="h-full flex">
                    <div className="relative flex-1 min-w-0 overflow-hidden">
                      <ChatView />
                    </div>
                    {isAgentPanelOpen && viewMode === 'threads' && <AgentProfilePanel docked />}
                  </div>
                </Activity>
              )}
              {visitedViews.current.has('files') && (
                <Activity mode={viewMode === 'files' ? 'visible' : 'hidden'}>
                  {filesSection === 'trash' ? <TrashView /> : <FilePreview />}
                </Activity>
              )}
              {visitedViews.current.has('connect') && <Activity mode={viewMode === 'connect' ? 'visible' : 'hidden'}><ConnectAgentView /></Activity>}
              {visitedViews.current.has('issues') && <Activity mode={viewMode === 'issues' ? 'visible' : 'hidden'}><IssuesView /></Activity>}
              {visitedViews.current.has('inbox') && <Activity mode={viewMode === 'inbox' ? 'visible' : 'hidden'}><InboxView /></Activity>}
              {visitedViews.current.has('agents') && <Activity mode={viewMode === 'agents' ? 'visible' : 'hidden'}><AgentDirectoryView /></Activity>}

              {/* Agent profile slide-over (non-chat views keep the overlay) */}
              {isAgentPanelOpen && viewMode !== 'threads' && <AgentProfilePanel />}
            </div>
          )}
        </div>
      </SidebarInset>

      <NewThreadDialogHost />
      <ImportSessionsHost />
    </SidebarProvider>
    </div>
  );
}
