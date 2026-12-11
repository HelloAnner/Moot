'use client';

import { ArtifactPanel } from '@/components/artifacts/artifact-panel';
import { AgentProfilePanel } from '@/components/agents/agent-profile-panel';
import { ChatView } from '@/components/chat/chat-view';
import { ConnectAgentView } from '@/components/connect/connect-agent-view';
import { NewThreadDialogHost } from '@/components/threads/new-thread-dialog-host';
import { ThreadList } from '@/components/threads/thread-list';
import { useLayout } from './layout-context';
import { MobileHeader } from './mobile-header';

/**
 * Minimal phone layout: conversations list ↔ conversation detail, plus the
 * local-agent view. No bottom tab bar clutter.
 */
export function MobileShell() {
  const { viewMode, isAgentPanelOpen, mobilePane, showArtifactPreview } = useLayout();
  return (
    <div className="flex h-[calc(100vh-var(--oa-banner-h,0px))] w-full flex-col bg-background">
      <MobileHeader />
      <div className="min-h-0 flex-1 pt-[var(--header-height-mobile)] pb-[env(safe-area-inset-bottom)]">
        {viewMode === 'connect' ? (
          <div className="h-full overflow-hidden bg-background">
            <ConnectAgentView />
          </div>
        ) : showArtifactPreview ? (
          <div className="h-full overflow-hidden bg-background">
            <ArtifactPanel />
          </div>
        ) : mobilePane === 'list' ? (
          <div className="flex h-full flex-col overflow-hidden bg-card">
            <ThreadList />
          </div>
        ) : (
          <div className="relative h-full overflow-hidden bg-background">
            <ChatView />
          </div>
        )}
      </div>

      {isAgentPanelOpen && <AgentProfilePanel />}
      <NewThreadDialogHost />
    </div>
  );
}
