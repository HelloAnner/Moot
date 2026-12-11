'use client';

import { workspaceApi } from '@/lib/api';
import { ArtifactPanel } from '@/components/artifacts/artifact-panel';
import { useThreadArtifactPreview } from '@/components/artifacts/thread-artifact-controller';
import { threadPath, messagePath, requestedThreadId, requestedMessageId } from '@/lib/thread-link';
import { Activity, useEffect, useRef } from 'react';
import { useSignalNotifications } from './use-signal-notifications';
import { useLandingNote } from './use-landing-note';
import { SidebarInset, SidebarProvider } from '@/components/ui/sidebar';
import { AppSidebar } from './app-sidebar';
import { ArtifactSplitView } from './artifact-split-view';
import { MobileShell } from './mobile-shell';
import { ImportSessionsHost } from '@/components/agents/import-sessions-host';
import { useLayout, LIST_PANEL_WIDTH } from './layout-context';
import { ChatView } from '@/components/chat/chat-view';
import { ConnectAgentView } from '@/components/connect/connect-agent-view';
import { AgentProfilePanel } from '@/components/agents/agent-profile-panel';
import { useWorkspace } from '@/lib/workspace-context';
import { dmCounterpart, myAddress } from '@/lib/dm';
import { NewThreadDialogHost } from '@/components/threads/new-thread-dialog-host';
import { WorkspaceLoadError } from './workspace-load-error';
import { WorkspaceLoadingScreen } from './workspace-loading-screen';

/** Minimum width of the desktop workspace shell. */
export const WORKSPACE_MIN_WIDTH = 860;

export function Wrapper() {
  useThreadArtifactPreview();
  useSignalNotifications();
  useLandingNote();
  const {
    isMobile, viewMode, isAgentPanelOpen, isSidebarOpen, setSidebarOpen,
    showArtifactPreview, conversationWidth, setConversationWidth,
    selectedAgentName, setSelectedAgentName,
  } = useLayout();

  const { workspaceLoadError, retryWorkspace, loading, currentSessionId, currentUser } = useWorkspace();

  // Keep the browser URL synchronized with the active thread; never expose DM participants.
  useEffect(() => {
    if (loading || workspaceLoadError) return;
    let active = true;
    const update = async () => {
      const url = new URL(window.location.href);
      const workspaceSlug = decodeURIComponent(url.pathname.split('/')[1]);
      if (viewMode === 'threads' && currentSessionId) {
        try {
          const link = await workspaceApi.getThreadLink(currentSessionId);
          if (!active) return;
          const linkedThread = requestedThreadId(url.href);
          const messageId = linkedThread === link.id || linkedThread === currentSessionId ? requestedMessageId(url.href) : null;
          url.pathname = messageId ? messagePath(workspaceSlug, link.id, messageId) : threadPath(workspaceSlug, link.id);
        } catch { return; }
      } else {
        url.pathname = `/${encodeURIComponent(workspaceSlug)}`;
      }
      for (const key of ['thread', 'issue', 'file', 'message']) url.searchParams.delete(key);
      if (active && url.href !== window.location.href) window.history.replaceState(window.history.state, '', url);
    };
    void update();
    return () => { active = false; };
  }, [loading, workspaceLoadError, currentSessionId, viewMode, currentUser.id]);

  // Cmd/Ctrl + B toggles the left conversation list.
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 'b') {
        event.preventDefault();
        setSidebarOpen(!isSidebarOpen);
      }
    };
    document.addEventListener('keydown', onKeyDown);
    return () => document.removeEventListener('keydown', onKeyDown);
  }, [isSidebarOpen, setSidebarOpen]);

  const visitedViews = useRef(new Set([viewMode]));
  visitedViews.current.add(viewMode);

  // Auto-dismiss the docked agent profile when navigating to a different conversation.
  const prevNavRef = useRef<{ session: string | null; view: string }>({ session: currentSessionId, view: viewMode });
  useEffect(() => {
    const navChanged =
      prevNavRef.current.session !== currentSessionId || prevNavRef.current.view !== viewMode;
    prevNavRef.current = { session: currentSessionId, view: viewMode };
    if (!navChanged || !selectedAgentName) return;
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
    return (
      <>
        <MobileShell />
        <ImportSessionsHost />
      </>
    );
  }

  const shellWidth = isSidebarOpen ? LIST_PANEL_WIDTH : 0;

  return (
    <div className="h-[calc(100vh-var(--oa-banner-h,0px))] w-full overflow-x-auto overflow-y-hidden bg-background">
      <SidebarProvider
        open={isSidebarOpen}
        onOpenChange={setSidebarOpen}
        className="relative h-full min-h-0 bg-background"
        style={{
          minWidth: WORKSPACE_MIN_WIDTH,
          '--sidebar-width': `${shellWidth}px`,
          '--sidebar-width-icon': '0px',
          '--header-height': '52px',
        } as React.CSSProperties}
      >
        <AppSidebar />

        <SidebarInset className="min-w-0 overflow-hidden bg-transparent">
          <div className="relative flex min-h-0 grow overflow-hidden">
            {viewMode === 'threads' && showArtifactPreview ? (
              <ArtifactSplitView
                width={conversationWidth}
                onResize={setConversationWidth}
                conversation={
                  <>
                    <div className="h-full">
                      <ChatView />
                    </div>
                    {isAgentPanelOpen && <AgentProfilePanel />}
                  </>
                }
                preview={<ArtifactPanel />}
              />
            ) : (
              <div className="relative flex-1 min-w-0 overflow-hidden">
                {visitedViews.current.has('threads') && (
                  <Activity mode={viewMode === 'threads' ? 'visible' : 'hidden'}>
                    <div className="flex h-full">
                      <div className="relative flex-1 min-w-0 overflow-hidden">
                        <ChatView />
                      </div>
                      {isAgentPanelOpen && viewMode === 'threads' && <AgentProfilePanel docked />}
                    </div>
                  </Activity>
                )}
                {visitedViews.current.has('connect') && (
                  <Activity mode={viewMode === 'connect' ? 'visible' : 'hidden'}>
                    <ConnectAgentView />
                  </Activity>
                )}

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
