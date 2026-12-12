'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ArrowLeft } from 'lucide-react';
import { toast } from 'sonner';
import {
  mootApi,
  type AgentPolicy,
  type InboxStatus,
  type MootBootstrapData,
  type MootSubject,
} from '@/lib/moot-api';
import { useWorkspace } from '@/lib/workspace-context';
import { useWorkspaceAuth } from '@/lib/workspace-auth-context';
import { useIsMobile } from '@/hooks/use-mobile';
import { SidebarProvider } from '@/components/ui/sidebar';
import { Button } from '@/components/ui/button';
import { Spinner } from '@/components/ui/spinner';
import { ConnectAgentView } from '@/components/connect/connect-agent-view';
import { WorkspaceLoadError } from '@/components/layout/workspace-load-error';
import { WorkspaceLoadingScreen } from '@/components/layout/workspace-loading-screen';
import { MootSidebar, type MootNavSelection } from './moot-sidebar';
import { DecisionLetterView, InboxZeroCanvas, InviteLetterView } from './decision-letter-view';
import { SubjectRoomView } from './subject-room-view';
import { NewSubjectDialog } from './new-subject-dialog';

/**
 * Brand-new Moot Workspace Shell:
 *   - Left 268px panel: Decision Inbox (Pending / In-Flight / Archived) + Subjects + My Local Agent
 *   - Right calm canvas: Decision Letter / Subject Invite / Subject Discussion / Local Agent Connector
 * Completely replaces the legacy Slack/Thread shell while preserving local auth & agent-connector.
 */
export function MootShell() {
  const { workspace, token, loading: wsLoading, workspaceLoadError, retryWorkspace, refreshAgents } = useWorkspace();
  const { idToken } = useWorkspaceAuth();
  const isMobile = useIsMobile();

  const auth = useMemo(
    () => ({
      network: workspace?.slug || workspace?.workspaceId || '',
      token: token || undefined,
      bearerToken: idToken || undefined,
    }),
    [workspace?.slug, workspace?.workspaceId, token, idToken],
  );

  const [data, setData] = useState<MootBootstrapData | null>(null);
  const [bootError, setBootError] = useState<string | null>(null);
  const [sidebarOpen, setSidebarOpen] = useState(true);
  const [inboxTab, setInboxTab] = useState<InboxStatus>('pending');
  const [selection, setSelection] = useState<MootNavSelection>({ kind: 'empty' });
  const [newSubjectOpen, setNewSubjectOpen] = useState(false);
  const [invitePreview, setInvitePreview] = useState<MootSubject | null>(null);
  const [mobileDetail, setMobileDetail] = useState(false);
  const initializedRef = useRef(false);

  const loadBootstrap = useCallback(async () => {
    if (!auth.network) return;
    try {
      const next = await mootApi.bootstrap(auth);
      setData(next);
      setBootError(null);

      // Initial landing rule:
      // 1. Direct `?join=<token>` invite link takes priority
      // 2. Else open the newest pending Decision Inbox item if any
      // 3. Else open the default All-Hands subject (Product Guide Announcement)
      if (!initializedRef.current) {
        initializedRef.current = true;
        const params = new URLSearchParams(window.location.search);
        const joinToken = params.get('join');
        if (joinToken) {
          setSelection({ kind: 'invite_link', token: joinToken });
          setMobileDetail(true);
          try {
            const preview = await mootApi.previewInviteToken(auth, joinToken);
            setInvitePreview(preview);
          } catch {
            toast.error('该主题邀请链接已失效');
          }
          return;
        }
        const firstPending = next.inbox.find((i) => i.status === 'pending');
        if (firstPending) {
          setInboxTab('pending');
          setSelection({ kind: 'inbox', itemId: firstPending.id });
        } else {
          const allHands = next.subjects.find((s) => s.isAllHands) || next.subjects[0];
          if (allHands) {
            setSelection({ kind: 'subject', channelName: allHands.channelName });
          }
        }
      }
    } catch (err) {
      setBootError(err instanceof Error ? err.message : '加载失败');
    }
  }, [auth]);

  useEffect(() => {
    if (wsLoading || workspaceLoadError || !auth.network) return;
    void loadBootstrap();
    const timer = window.setInterval(() => { void loadBootstrap(); }, 8000);
    return () => window.clearInterval(timer);
  }, [wsLoading, workspaceLoadError, auth.network, loadBootstrap]);

  // Cmd/Ctrl + B toggles sidebar
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'b') {
        e.preventDefault();
        setSidebarOpen((prev) => !prev);
      }
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, []);

  if (wsLoading) return <WorkspaceLoadingScreen />;
  if (workspaceLoadError) return <WorkspaceLoadError status={workspaceLoadError.status} onRetry={retryWorkspace} />;

  if (!data) {
    if (bootError) {
      return (
        <div className="flex h-screen flex-col items-center justify-center gap-3 bg-background px-6 text-center">
          <p className="text-sm text-muted-foreground">{bootError}</p>
          <Button variant="outline" size="sm" onClick={() => void loadBootstrap()}>重试</Button>
        </div>
      );
    }
    return (
      <div className="flex h-screen items-center justify-center bg-background">
        <Spinner className="size-5 text-subtle-foreground" />
      </div>
    );
  }

  const handleSelect = (next: MootNavSelection) => {
    setSelection(next);
    if (isMobile) setMobileDetail(true);
  };

  const activeSubject =
    selection.kind === 'subject'
      ? data.subjects.find((s) => s.channelName === selection.channelName)
      : undefined;

  const activeInboxItem =
    selection.kind === 'inbox'
      ? data.inbox.find((i) => i.id === selection.itemId)
      : undefined;

  const allHands = data.subjects.find((s) => s.isAllHands);
  const onlineAgentCount = data.myAgents.filter((a) => a.status === 'online').length;

  const clearJoinParam = () => {
    const url = new URL(window.location.href);
    url.searchParams.delete('join');
    window.history.replaceState(window.history.state, '', url);
  };

  const mainContent = (() => {
    if (selection.kind === 'agents') {
      return (
        <ConnectAgentView
          onDismiss={() => {
            void refreshAgents();
            void loadBootstrap();
            if (allHands) setSelection({ kind: 'subject', channelName: allHands.channelName });
            else setSelection({ kind: 'empty' });
          }}
        />
      );
    }

    if (selection.kind === 'invite_link' && invitePreview) {
      return (
        <InviteLetterView
          title={invitePreview.title}
          routerName={invitePreview.routerName}
          inviterName={invitePreview.createdByName}
          stages={invitePreview.stages}
          announcement={invitePreview.announcement}
          myAgents={data.myAgents}
          showExpandSidebar={!isMobile && !sidebarOpen}
          onExpandSidebar={() => setSidebarOpen(true)}
          onOpenConnect={() => handleSelect({ kind: 'agents' })}
          onRespond={async (opts) => {
            const res = await mootApi.acceptInviteToken(auth, selection.token, opts);
            clearJoinParam();
            setInvitePreview(null);
            await loadBootstrap();
            if (res.accepted) {
              toast.success('已加入主题');
              setSelection({ kind: 'subject', channelName: res.channelName });
            } else {
              setSelection({ kind: 'empty' });
            }
          }}
        />
      );
    }

    if (activeInboxItem) {
      return (
        <DecisionLetterView
          item={activeInboxItem}
          myAgents={data.myAgents}
          showExpandSidebar={!isMobile && !sidebarOpen}
          onExpandSidebar={() => setSidebarOpen(true)}
          onOpenConnect={() => handleSelect({ kind: 'agents' })}
          onOpenSubject={(channelName) => handleSelect({ kind: 'subject', channelName })}
          onRespondInvite={async (itemId, opts) => {
            const res = await mootApi.respondInboxInvite(auth, itemId, opts);
            await loadBootstrap();
            if (res.accepted) {
              toast.success('已加入主题');
              setSelection({ kind: 'subject', channelName: res.channelName });
            } else {
              setSelection({ kind: 'empty' });
            }
          }}
          onDecide={async (itemId, opts) => {
            await mootApi.decideInboxForm(auth, itemId, opts);
            toast.success(opts.decision === 'approve' ? '已确认并下发至本机执行' : '已退回补充');
            await loadBootstrap();
            const nextPending = data.inbox.find((i) => i.status === 'pending' && i.id !== itemId);
            if (nextPending) setSelection({ kind: 'inbox', itemId: nextPending.id });
            else setSelection({ kind: 'empty' });
          }}
        />
      );
    }

    if (activeSubject) {
      const relatedInbox = data.inbox.filter((i) => i.channelName === activeSubject.channelName);
      return (
        <SubjectRoomView
          subject={activeSubject}
          myEmail={data.me.email}
          teammates={data.teammates}
          myAgents={data.myAgents}
          relatedInbox={relatedInbox}
          showExpandSidebar={!isMobile && !sidebarOpen}
          onExpandSidebar={() => setSidebarOpen(true)}
          onOpenConnect={() => handleSelect({ kind: 'agents' })}
          onOpenInboxItem={(itemId) => handleSelect({ kind: 'inbox', itemId })}
          onSendMessage={async (content) => {
            const res = await mootApi.postMessage(auth, activeSubject.channelName, content);
            await loadBootstrap();
            return res;
          }}
          onDispatchRouter={async (instruction, references) => {
            const res = await mootApi.dispatchRouter(auth, activeSubject.channelName, instruction, references);
            await loadBootstrap();
            return res;
          }}
          onSaveMyAgent={async (agentName, policy: AgentPolicy) => {
            await mootApi.updateMyAgent(auth, activeSubject.channelName, agentName, policy);
            await loadBootstrap();
          }}
          onInvitePeople={async (emails) => {
            await mootApi.invitePeople(auth, activeSubject.channelName, emails);
            await loadBootstrap();
          }}
          onSaveAnnouncement={async (text) => {
            await mootApi.updateAnnouncement(auth, activeSubject.channelName, text);
            await loadBootstrap();
          }}
        />
      );
    }

    return (
      <InboxZeroCanvas
        allHands={allHands}
        onlineAgentCount={onlineAgentCount}
        showExpandSidebar={!isMobile && !sidebarOpen}
        onExpandSidebar={() => setSidebarOpen(true)}
        onOpenAllHands={() => {
          if (allHands) handleSelect({ kind: 'subject', channelName: allHands.channelName });
        }}
        onNewSubject={() => setNewSubjectOpen(true)}
        onOpenConnect={() => handleSelect({ kind: 'agents' })}
      />
    );
  })();

  const sidebar = (
    <MootSidebar
      workspaceName={workspace?.name || 'Moot'}
      inboxTab={inboxTab}
      onInboxTabChange={setInboxTab}
      inboxItems={data.inbox}
      subjects={data.subjects}
      myAgents={data.myAgents}
      selection={selection}
      onSelect={handleSelect}
      onOpenNewSubject={() => setNewSubjectOpen(true)}
      onCollapse={isMobile ? undefined : () => setSidebarOpen(false)}
    />
  );

  return (
    <SidebarProvider open={sidebarOpen} onOpenChange={setSidebarOpen} className="h-screen w-full overflow-hidden bg-background">
      {isMobile ? (
        <div className="flex h-full w-full flex-col overflow-hidden bg-background">
          {mobileDetail ? (
            <>
              <div className="flex h-12 shrink-0 items-center border-b border-line px-3">
                <Button variant="ghost" size="sm" onClick={() => setMobileDetail(false)} className="gap-1.5 rounded-full text-xs text-muted-foreground">
                  <ArrowLeft className="size-3.5" />
                  <span>返回</span>
                </Button>
              </div>
              <div className="min-h-0 flex-1 overflow-hidden">{mainContent}</div>
            </>
          ) : (
            <div className="h-full w-full overflow-hidden">{sidebar}</div>
          )}
        </div>
      ) : (
        <div className="flex h-full w-full overflow-hidden bg-background">
          {sidebarOpen && (
            <div className="my-2.5 ms-2.5 flex w-[268px] shrink-0 flex-col overflow-hidden rounded-panel border border-line bg-card shadow-panel">
              {sidebar}
            </div>
          )}
          <main className="min-w-0 flex-1 overflow-hidden">{mainContent}</main>
        </div>
      )}

      <NewSubjectDialog
        open={newSubjectOpen}
        onOpenChange={setNewSubjectOpen}
        routers={data.routers}
        teammates={data.teammates}
        myEmail={data.me.email}
        myAgents={data.myAgents}
        onCreate={async (input) => {
          const res = await mootApi.createSubject(auth, input);
          await loadBootstrap();
          return res.subject;
        }}
        onCreatedSelect={(channelName) => handleSelect({ kind: 'subject', channelName })}
      />
    </SidebarProvider>
  );
}
