'use client';

import { useEffect, useState } from 'react';
import { Bot, FileText, PencilLine, Share2, SlidersHorizontal, Users, X } from 'lucide-react';
import { workspaceApi } from '@/lib/api';
import { toast } from 'sonner';
import { THREAD_PARTICIPANTS_CHANGED } from '@/lib/thread-participants';
import { useWorkspace } from '@/lib/workspace-context';
import { useLayout } from '@/components/layout/layout-context';
import { useT } from '@/lib/i18n';
import { agentLabel } from '@/lib/helpers';
import { cn } from '@/lib/utils';
import type { ChannelParticipants, WorkspaceMessage, WorkspaceSession } from '@/lib/types';
import { Button } from '@/components/ui/button';
import { ScrollArea } from '@/components/ui/scroll-area';
import { Textarea } from '@/components/ui/textarea';
import { AgentAvatar } from '@/components/agents/agent-avatar';
import { HumanAvatar } from './human-avatar';
import { AgentOwnershipBadge, useThreadCollaboration } from './agent-message-access';
import { AddThreadParticipants } from './add-thread-participants';
import { ResponseModeControl } from './response-mode-control';
import { ThreadPrivacyControl, threadPrivacyApplies } from './thread-privacy-control';
import { ThreadSettings } from './thread-settings';
import { useQueuedMessages, type PendingQueueEntry } from './use-queued-messages';

interface ThreadDetailDrawerProps {
  sessionId: string;
  session: WorkspaceSession | undefined;
  isDM: boolean;
  queueMessages: WorkspaceMessage[];
  pendingQueue: PendingQueueEntry[];
  onShare: () => void;
  onClose: () => void;
}

/**
 * On-demand right-hand drawer holding everything that should not clutter the
 * conversation canvas: people & local agents in this chat, per-thread agent
 * instructions, generated/uploaded files, queued turns, and quiet settings.
 */
export function ThreadDetailDrawer({
  sessionId,
  session,
  isDM,
  queueMessages,
  pendingQueue,
  onShare,
  onClose,
}: ThreadDetailDrawerProps) {
  const t = useT();
  const { agents, files, setSessionOrchestration } = useWorkspace();
  const { openArtifact, setSelectedAgentName } = useLayout();
  const collaboration = useThreadCollaboration();
  const [participants, setParticipants] = useState<ChannelParticipants | null>(null);
  const [editingAgent, setEditingAgent] = useState<string | null>(null);
  const [instruction, setInstruction] = useState('');
  const [saving, setSaving] = useState(false);

  const isGroup = !isDM && threadPrivacyApplies(sessionId) && !!session;
  const sessionParticipants = session?.participants || [];
  const sessionAgents = isDM ? [] : agents.filter((a) => sessionParticipants.includes(a.agentName));
  const documents = files.filter((f) => f.channelName === sessionId && !f.filename.endsWith('/.keep'));
  const { queued, cancel: cancelQueued } = useQueuedMessages(sessionId, queueMessages, pendingQueue, agents);

  useEffect(() => {
    if (!isGroup) {
      setParticipants(null);
      return;
    }
    let active = true;
    const load = () => {
      workspaceApi.getChannelParticipants(sessionId)
        .then((data) => { if (active) setParticipants(data); })
        .catch(() => {});
    };
    load();
    const onChanged = (event: Event) => {
      if ((event as CustomEvent<string>).detail === sessionId) load();
    };
    window.addEventListener(THREAD_PARTICIPANTS_CHANGED, onChanged);
    return () => {
      active = false;
      window.removeEventListener(THREAD_PARTICIPANTS_CHANGED, onChanged);
    };
  }, [isGroup, sessionId]);

  const selectedAgent = sessionAgents.find((a) => a.agentName === editingAgent);
  const canEditSelected = !!selectedAgent && collaboration.canEdit(selectedAgent);

  return (
    <aside
      aria-label={t('threadSettings.title')}
      className="my-2.5 me-2.5 flex w-[312px] shrink-0 flex-col overflow-hidden rounded-panel border border-line bg-card shadow-panel"
    >
      <div className="flex h-[52px] shrink-0 items-center justify-between border-b border-line px-4">
        <span className="text-[13.5px] font-medium tracking-[-0.01em] text-foreground">
          {t('threadSettings.title')}
        </span>
        <Button
          type="button"
          variant="ghost"
          size="icon-xs"
          onClick={onClose}
          aria-label={t('common.close')}
          className="rounded-full text-subtle-foreground hover:bg-hover hover:text-foreground"
        >
          <X className="size-4" />
        </Button>
      </div>

      <ScrollArea className="min-h-0 flex-1" viewportClassName="px-4 py-4">
        <div className="space-y-6">
          {/* Local Agents in this conversation */}
          {isGroup && (
            <section className="space-y-2.5">
              <div className="flex items-center justify-between">
                <h3 className="flex items-center gap-1.5 text-[11.5px] font-medium tracking-[0.04em] text-subtle-foreground uppercase">
                  <Bot className="size-3.5" />
                  {t('threadResources.agents')} ({sessionAgents.length})
                </h3>
                <AddThreadParticipants key={`drawer-add-agent:${sessionId}`} channelName={sessionId} kind="agent" />
              </div>

              {sessionAgents.length === 0 ? (
                <p className="text-xs text-subtle-foreground">{t('chat.noAgentsOnline')}</p>
              ) : (
                <ul className="space-y-1.5">
                  {sessionAgents.map((agent) => {
                    const roleText = collaboration.roles[agent.agentName]?.instructions || agent.description?.trim();
                    return (
                      <li
                        key={agent.agentName}
                        className="flex items-center gap-2.5 rounded-[12px] border border-line/70 bg-background/50 px-2.5 py-2"
                      >
                        <button
                          type="button"
                          onClick={() => setSelectedAgentName(agent.agentName)}
                          className="flex min-w-0 flex-1 items-center gap-2.5 text-left"
                        >
                          <AgentAvatar name={agent.agentName} agentType={agent.agentType} size={28} status={agent.status} showStatus />
                          <span className="min-w-0 flex-1">
                            <span className="block truncate text-[13px] font-medium text-foreground">
                              {agentLabel(agent)}
                            </span>
                            <AgentOwnershipBadge agent={agent} compact />
                            {roleText && (
                              <span className="mt-0.5 block truncate text-[11px] text-subtle-foreground">
                                {roleText}
                              </span>
                            )}
                          </span>
                        </button>
                        <Button
                          type="button"
                          variant="ghost"
                          size="icon-xs"
                          aria-label={t('threadResources.instructAgent', { agent: agentLabel(agent) })}
                          onClick={() => {
                            setEditingAgent(agent.agentName);
                            setInstruction(collaboration.roles[agent.agentName]?.instructions || '');
                          }}
                          className="rounded-full text-subtle-foreground hover:bg-hover hover:text-foreground"
                        >
                          <PencilLine className="size-3.5" />
                        </Button>
                      </li>
                    );
                  })}
                </ul>
              )}

              {selectedAgent && (
                <form
                  className="space-y-2 rounded-[12px] border border-line bg-background/80 p-3"
                  onSubmit={(event) => {
                    event.preventDefault();
                    if (saving || !canEditSelected) return;
                    setSaving(true);
                    void workspaceApi
                      .saveThreadCollaboration(
                        sessionId,
                        selectedAgent.agentName,
                        instruction.trim(),
                        collaboration.roles[selectedAgent.agentName]?.review_after || null,
                      )
                      .then(() => {
                        window.dispatchEvent(new Event(THREAD_PARTICIPANTS_CHANGED));
                        setEditingAgent(null);
                        toast.success(t('threadCollaboration.saved'));
                      })
                      .catch((err) => toast.error(err instanceof Error ? err.message : t('files.loadFailed')))
                      .finally(() => setSaving(false));
                  }}
                >
                  <div className="flex items-center justify-between text-xs">
                    <span className="truncate font-medium">{agentLabel(selectedAgent)}</span>
                    <button
                      type="button"
                      onClick={() => setEditingAgent(null)}
                      className="text-subtle-foreground hover:text-foreground"
                    >
                      <X className="size-3.5" />
                    </button>
                  </div>
                  <Textarea
                    value={instruction}
                    readOnly={!canEditSelected}
                    onChange={(e) => setInstruction(e.target.value)}
                    rows={2}
                    placeholder={t('threadResources.placeholder')}
                    className="min-h-0 resize-none text-xs"
                  />
                  <div className="flex justify-end">
                    <Button type="submit" size="xs" disabled={saving || !canEditSelected}>
                      {t('common.save')}
                    </Button>
                  </div>
                </form>
              )}
            </section>
          )}

          {/* People in this group */}
          {isGroup && participants && (
            <section className="space-y-2.5">
              <div className="flex items-center justify-between">
                <h3 className="flex items-center gap-1.5 text-[11.5px] font-medium tracking-[0.04em] text-subtle-foreground uppercase">
                  <Users className="size-3.5" />
                  {t('threadSettings.people')} ({participants.humans.length})
                </h3>
                <AddThreadParticipants key={`drawer-add-human:${sessionId}`} channelName={sessionId} kind="human" />
              </div>
              <ul className="space-y-1">
                {participants.humans.map((human) => (
                  <li key={human.email} className="flex items-center gap-2.5 py-1">
                    <HumanAvatar email={human.email} className="size-6" />
                    <span className="truncate text-[13px] text-foreground/90">
                      {human.display_name || human.email}
                    </span>
                  </li>
                ))}
              </ul>
            </section>
          )}

          {/* Files / Artifacts generated or shared in this chat */}
          <section className="space-y-2.5">
            <h3 className="flex items-center gap-1.5 text-[11.5px] font-medium tracking-[0.04em] text-subtle-foreground uppercase">
              <FileText className="size-3.5" />
              {t('artifactPanel.title')} ({documents.length})
            </h3>
            {documents.length === 0 ? (
              <p className="text-xs text-subtle-foreground">{t('threadResources.empty')}</p>
            ) : (
              <ul className="space-y-1">
                {documents.map((file) => (
                  <li key={file.id}>
                    <button
                      type="button"
                      onClick={() => openArtifact({ kind: 'file', id: file.id })}
                      className={cn(
                        'flex w-full items-center gap-2 rounded-[10px] px-2.5 py-2 text-left text-[13px] text-foreground/85 transition-colors hover:bg-hover hover:text-foreground',
                      )}
                    >
                      <FileText className="size-3.5 shrink-0 text-subtle-foreground" />
                      <span className="min-w-0 flex-1 truncate">{file.filename}</span>
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </section>

          {/* Queued messages (only when non-empty) */}
          {queued.length > 0 && (
            <section className="space-y-2">
              <h3 className="text-[11.5px] font-medium tracking-[0.04em] text-subtle-foreground uppercase">
                {t('threadResources.queue')} ({queued.length})
              </h3>
              <ul className="space-y-1.5">
                {queued.map((q, idx) => (
                  <li key={q.queueId} className="rounded-[11px] border border-line bg-background/60 p-2.5">
                    <div className="mb-1 flex items-center justify-between gap-2">
                      <span className="text-[11px] text-subtle-foreground">
                        {q.pending ? t('threadResources.queuing') : t('threadResources.queuedPosition', { position: idx + 1 })}
                      </span>
                      {!q.pending && (
                        <Button variant="ghost" size="xs" onClick={() => void cancelQueued(q.queueId)}>
                          {t('common.cancel')}
                        </Button>
                      )}
                    </div>
                    <p className="line-clamp-3 text-xs text-foreground/85">{q.content}</p>
                  </li>
                ))}
              </ul>
            </section>
          )}

          {/* Quiet conversation controls */}
          <section className="space-y-2.5 border-t border-line pt-4">
            <h3 className="flex items-center gap-1.5 text-[11.5px] font-medium tracking-[0.04em] text-subtle-foreground uppercase">
              <SlidersHorizontal className="size-3.5" />
              {t('threadSettings.title')}
            </h3>
            <div className="flex flex-wrap items-center gap-2">
              {isGroup && session && (
                <ThreadPrivacyControl channelName={sessionId} />
              )}
              {isGroup && session && (
                <ResponseModeControl
                  key={`drawer-response-mode:${sessionId}`}
                  session={session}
                  onChange={(updates) => setSessionOrchestration(sessionId, updates)}
                />
              )}
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={onShare}
                className="h-8 gap-1.5 rounded-full border-line bg-background/60 text-xs font-normal"
              >
                <Share2 className="size-3.5" />
                {t('chat.shareConversation')}
              </Button>
              {isGroup && session && (
                <ThreadSettings key={`drawer-settings:${sessionId}`} session={session} />
              )}
            </div>
          </section>
        </div>
      </ScrollArea>
    </aside>
  );
}
