'use client';
import { ArtifactPanel } from '@/components/artifacts/artifact-panel';
import { AgentProfilePanel } from '@/components/agents/agent-profile-panel';
import { AgentDirectoryView } from '@/components/agents/agent-directory-view';
import { ChatView } from '@/components/chat/chat-view';
import { ConnectAgentView } from '@/components/connect/connect-agent-view';
import { FileList } from '@/components/files/file-list';
import { FilePreview } from '@/components/files/file-preview';
import { TrashView } from '@/components/files/trash-view';
import { InboxView } from '@/components/inbox/inbox-view';
import { IssuesView } from '@/components/issues/issues-view';
import { NewThreadDialogHost } from '@/components/threads/new-thread-dialog-host';
import { ThreadList } from '@/components/threads/thread-list';
import { useLayout } from './layout-context';
import { MobileHeader } from './mobile-header';

/**
 * The phone layout: one pane at a time with list/detail switching. Only on a
 * phone or tablet held narrow (see useIsMobile); a narrow desktop window keeps
 * the desktop shell.
 */
export function MobileShell() {
  const { viewMode, isAgentPanelOpen, mobilePane, showArtifactPreview, filesSection } = useLayout();
  return (
    <div className="flex flex-col h-[calc(100vh-var(--oa-banner-h,0px))] w-full [&_.container-fluid]:px-5">
      <MobileHeader />
      <div className="flex-1 min-h-0 pt-[var(--header-height-mobile)] pb-[calc(48px+env(safe-area-inset-bottom))]">
        {/* Full-screen views (no list/detail split) */}
        {viewMode === 'connect' ? (
          <div className="h-full bg-background overflow-hidden">
            <ConnectAgentView />
          </div>
        ) : viewMode === 'issues' ? (
          <div className="h-full bg-background overflow-hidden"><IssuesView /></div>
        ) : viewMode === 'inbox' ? (
          <div className="h-full bg-background overflow-hidden">
            <InboxView />
          </div>
        ) : viewMode === 'agents' ? (
          <div className="h-full bg-background overflow-hidden">
            <AgentDirectoryView />
          </div>
        ) : viewMode === 'threads' && showArtifactPreview ? (
          <div className="h-full overflow-hidden bg-background"><ArtifactPanel /></div>
        ) : mobilePane === 'list' ? (
          /* List pane — full width */
          <div className="flex h-full flex-col bg-background overflow-hidden">
            {viewMode === 'threads' && <ThreadList />}
            {viewMode === 'files' && <FileList />}
          </div>
        ) : (
          /* Detail pane — full width, edge-to-edge on mobile */
          <div className="relative h-full bg-background overflow-hidden">
            {viewMode === 'threads' && (
              <div className="h-full">
                <ChatView />
              </div>
            )}
            {viewMode === 'files' && (filesSection === 'trash' ? <TrashView /> : <FilePreview />)}
          </div>
        )}
      </div>

      {isAgentPanelOpen && <AgentProfilePanel />}

      <NewThreadDialogHost />
    </div>
  );
}
