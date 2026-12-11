'use client';

import { AgentMessageAccessProvider } from './agent-message-access';
import { useRef, useState, useEffect, useMemo } from 'react';
import { ChatMessages } from './chat-messages';
import { ChatInput } from './chat-input';
import { ReplyCitation, citationFor } from './reply-citation';
import { ThreadStatusBar } from './thread-status-bar';
import { ThreadDetailDrawer } from './thread-detail-drawer';
import { useWorkspace } from '@/lib/workspace-context';
import { useMessagePolling } from '@/hooks/use-polling';
import { useComposingSignal } from '@/hooks/use-composing-signal';
import { Spinner } from '@/components/ui/spinner';
import { ShareDialog } from './share-dialog';
import { HumanProfile } from './human-profile';
import { arrangeQueuedMessages, queueHolder } from './use-queued-messages';
import { useLayout } from '@/components/layout/layout-context';
import type { WorkspaceMessage } from '@/lib/types';
import { useT } from '@/lib/i18n';
import { useBrief } from './work-brief';
import { useMe } from '@/hooks/use-me';
import { messageCache, messagesForSession, normalizeAgentAddress } from './chat-message-cache';
import { useThreadDraft } from './use-thread-draft';
import { useSessionPrefetch } from './use-session-prefetch';
import { useAgentProbes } from './use-agent-probes';
import { useThreadOptimistic } from './use-thread-optimistic';
import { usePendingQueue } from './use-pending-queue';
import { useThreadActivity } from './use-thread-activity';
import { useThreadDm } from './use-thread-dm';
import { useChatSend, type ReplyTargets } from './use-chat-send';
import { ChatViewHeader } from './chat-view-header';
import { ConnectAgentNotice, OfflineAgentsBanner, ProbeFailureBanner, type FailingProbe } from './chat-view-banners';
import { NoThreadSelected, ThreadEmpty } from './chat-view-empty';

export { resetOptimisticStoreForTests } from './chat-message-cache';

export function ChatView() {
  const {
    workspace, agents, loading: workspaceLoading, workspaceLoadError, currentUser,
    currentSessionId, setCurrentSessionId, sessions, markSessionUnarchived, consumeSkipFocus,
    activeSessionIds, stoppingSessionIds, stopAllAgents,
  } = useWorkspace();
  const hasConnectedAgent = agents.some((agent) => agent.status === 'online');
  const needsConnection = !workspaceLoading && !workspaceLoadError && !hasConnectedAgent;
  const t = useT();
  const { agentProbes, dismissedProbes, dismissProbe, retesting, retestAgent } = useAgentProbes();
  const { openView, viewMode, openNewThread, isThreadDrawerOpen, setThreadDrawerOpen, isMobile } = useLayout();
  const currentSessionIdRef = useSessionPrefetch(sessions, currentSessionId);

  const initialMessagesRef = useRef<WorkspaceMessage[] | undefined>(undefined);
  const initialMessagesSessionRef = useRef<string | null>(null);
  if (currentSessionId !== initialMessagesSessionRef.current) {
    initialMessagesRef.current = currentSessionId
      ? messagesForSession(currentSessionId, messageCache.get(currentSessionId) || [])
      : undefined;
    initialMessagesSessionRef.current = currentSessionId;
  }

  const { messages, loading, forceRefresh, loadOlder, hasOlder, loadingOlder } = useMessagePolling({
    sessionId: currentSessionId,
    initialMessages: initialMessagesRef.current,
  });
  const { notifyFocus, notifyBlur, notifyTyping } = useComposingSignal(currentSessionId);
  const [shareDialogOpen, setShareDialogOpen] = useState(false);

  const workspaceKey = workspace?.workspaceId ?? '';
  const sessionMessages = useMemo(
    () => currentSessionId ? messagesForSession(currentSessionId, messages) : [],
    [currentSessionId, messages],
  );
  const { displayMessages, setOptimisticMessages, setOptimisticSessionId } = useThreadOptimistic(workspaceKey, currentSessionId, sessionMessages);
  const [scrollKey, setScrollKey] = useState(0);
  const [replyTargets, setReplyTargets] = useState<ReplyTargets>({});
  const replyTarget = currentSessionId ? replyTargets[currentSessionId] : undefined;
  const { currentDraft, setCurrentDraft, handleDraftChange, focusKey, focusComposer, prevSessionIdRef } = useThreadDraft({
    currentSessionId, currentSessionIdRef, messages, notifyTyping, consumeSkipFocus,
    onSwitch: setOptimisticSessionId,
  });

  const dm = useThreadDm(currentSessionId, currentUser, agents);
  const { isDM, writable: dmWritable, withPerson: dmWithPerson } = dm;
  const currentSession = sessions.find((s) => s.sessionId === currentSessionId);
  const [profileEmail, setProfileEmail] = useState<string | null>(null);
  useEffect(() => { setProfileEmail(null); }, [currentSessionId, viewMode]);

  const me = useMe(workspace?.workspaceId);
  const { brief } = useBrief(!isDM ? currentSessionId : null, sessionMessages.length);
  const myEmail = (me?.email || (currentUser.id.includes('@') ? currentUser.id : '')).trim().toLowerCase();
  const composerHint = dmWithPerson
    ? dm.self ? t('peopleMessaging.selfDmHint') : t('peopleMessaging.dmPersonHint', { name: dm.title ?? '' })
    : brief?.directorEmail && myEmail && brief.directorEmail !== myEmail
      ? t('brief.composerHint')
      : null;

  const { sessionPendingQueue, setPendingQueue } = usePendingQueue(currentSessionId);
  const chatLogMessages = useMemo(
    () => arrangeQueuedMessages(displayMessages, sessionPendingQueue, queueHolder(agents, currentSessionId, displayMessages)),
    [displayMessages, sessionPendingQueue, agents, currentSessionId],
  );
  useThreadActivity(currentSessionId, chatLogMessages, displayMessages);

  const handleSend = useChatSend({
    currentSessionId, currentSession, currentUser, agents, displayMessages, dm, replyTarget, setReplyTargets,
    setOptimisticMessages, setPendingQueue, setScrollKey, setCurrentSessionId, markSessionUnarchived,
    forceRefresh, prevSessionIdRef, setCurrentDraft,
  });

  if (!currentSessionId) {
    return <NoThreadSelected canStart={agents.length > 0} onNewThread={openNewThread} />;
  }

  const participants = currentSession?.participants || [];
  const failingProbes: FailingProbe[] = participants.flatMap((name) => {
    const entry = agentProbes.get(name);
    if (!entry || entry.probe.ok !== false || entry.probe.code === 'static_only') return [];
    const dismissKey = JSON.stringify([workspaceKey, currentSessionId, entry.nodeId, name, entry.probe.since || entry.probe.at]);
    return dismissedProbes.has(dismissKey) ? [] : [{ name, entry, dismissKey }];
  });
  const canCompose = !isDM || dmWritable;
  const isRunning = activeSessionIds.has(currentSessionId);
  const isStopping = stoppingSessionIds.has(currentSessionId);

  const appendMention = (email: string) => {
    const separator = currentDraft && !/\s$/.test(currentDraft) ? ' ' : '';
    handleDraftChange(`${currentDraft}${separator}@${email} `);
  };

  return (
    <AgentMessageAccessProvider>
      <div className="flex h-full min-w-0">
        <div data-thread-conversation className="flex h-full min-w-0 flex-1 flex-col">
          <ChatViewHeader
            sessionId={currentSessionId}
            session={currentSession}
            dm={dm}
            onOpenProfile={setProfileEmail}
            onShare={() => setShareDialogOpen(true)}
          />

          {!needsConnection && <OfflineAgentsBanner participants={participants} agents={agents} />}
          <ProbeFailureBanner failing={failingProbes} retesting={retesting} onRetest={retestAgent} onDismiss={dismissProbe} />
          {needsConnection && !dmWithPerson && <ConnectAgentNotice onConnect={() => openView('connect')} />}

          {/* Messages */}
          <div className="relative flex min-h-0 flex-1 flex-col overflow-hidden">
            {loading ? (
              <div className="flex flex-1 items-center justify-center">
                <Spinner className="size-5 text-subtle-foreground" />
              </div>
            ) : displayMessages.length === 0 ? (
              <ThreadEmpty dm={dm} hasConnectedAgent={hasConnectedAgent} />
            ) : (
              <ChatMessages
                messages={chatLogMessages}
                agents={agents}
                scrollKey={scrollKey}
                loadOlder={loadOlder}
                hasOlder={hasOlder}
                loadingOlder={loadingOlder}
                targetSessionId={currentSessionId}
                onReply={canCompose ? (message) => {
                  setReplyTargets((previous) => ({ ...previous, [currentSessionId]: message }));
                  const email = message.senderType === 'agent'
                    ? normalizeAgentAddress(message.senderAddress || message.senderName)
                    : (message.senderAddress || '').replace(/^human:/, '');
                  if (email && (message.senderType === 'agent' || email.includes('@')) && !currentDraft.includes(`@${email}`)) appendMention(email);
                  focusComposer();
                } : undefined}
                onMentionPerson={canCompose ? (email) => {
                  appendMention(email);
                  focusComposer();
                } : undefined}
                onSuggestion={canCompose ? (text, metadata) => {
                  void handleSend(text, [], [], [], metadata ? { metadata } : {});
                } : undefined}
                className="flex-1 overflow-y-auto pt-4 pb-8"
              />
            )}

            {canCompose && (
              <div className="mx-auto w-full max-w-[780px] px-5 pt-2 pb-4">
                <ThreadStatusBar channelName={currentSessionId} />
                {replyTarget && (
                  <ReplyCitation
                    citation={citationFor(replyTarget)}
                    onCancel={() => setReplyTargets((previous) => ({ ...previous, [currentSessionId]: undefined }))}
                  />
                )}
                <ChatInput
                  conversationId={currentSessionId}
                  onSend={handleSend}
                  agents={agents}
                  draft={currentDraft}
                  onDraftChange={handleDraftChange}
                  onFocusChange={(focused) => focused ? notifyFocus() : notifyBlur()}
                  focusKey={focusKey}
                  hint={composerHint}
                  disabled={!currentUser.name.trim()}
                  isRunning={isRunning}
                  isStopping={isStopping}
                  onStop={() => stopAllAgents(currentSessionId)}
                />
              </div>
            )}

            <HumanProfile email={profileEmail} onClose={() => setProfileEmail(null)} />

            <ShareDialog
              key={currentSessionId}
              open={shareDialogOpen}
              onOpenChange={setShareDialogOpen}
              sessionId={currentSessionId}
            />
          </div>
        </div>

        {!isMobile && isThreadDrawerOpen && (
          <ThreadDetailDrawer
            sessionId={currentSessionId}
            session={currentSession}
            isDM={isDM}
            queueMessages={displayMessages}
            pendingQueue={sessionPendingQueue}
            onShare={() => setShareDialogOpen(true)}
            onClose={() => setThreadDrawerOpen(false)}
          />
        )}
      </div>
    </AgentMessageAccessProvider>
  );
}
