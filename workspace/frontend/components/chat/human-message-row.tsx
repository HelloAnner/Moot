'use client';

import type { WorkspaceAgent, WorkspaceMessage, ApprovalRequest } from '@/lib/types';
import { Badge } from '@/components/ui/badge';
import { Message, MessageAvatar, MessageContent, MessageHeader } from '@/components/ui/message';
import { useWorkspace } from '@/lib/workspace-context';
import { useT } from '@/lib/i18n';
import { isMyAddress, myAddress } from '@/lib/dm';
import { humanMessageContent } from '@/lib/message-content';
import { ApprovalCard } from './approval-card';
import { HumanAvatar } from './human-avatar';
import { MarkdownContent } from './markdown-content';
import { MessageAttachments, type MessageAttachment } from './message-attachments';
import { MessageAudience } from './message-audience';
import { MessageReactions } from './message-reactions';
import { ReplyCitation, type ReplyCitationData } from './reply-citation';
import { Button } from '@/components/ui/button';
import { WithTooltip } from '@/components/ui/with-tooltip';

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export interface HumanMessageRowProps {
  message: WorkspaceMessage;
  agents: WorkspaceAgent[];
  agentNames: string[];
  agentLabels: Record<string, string>;
  humanNames: Record<string, string>;
  selfMention?: string;
  timestamp: string | null;
  attachments: MessageAttachment[];
  approval: ApprovalRequest | null;
  onMentionPerson?: (email: string) => void;
  onReply?: (message: WorkspaceMessage) => void;
  onRecall?: (message: WorkspaceMessage) => Promise<void>;
}

// People's turns are grey bubbles on the right, Grok-style; agent turns are
// unboxed prose on the left (agent-message-row). Other people's bubbles carry
// their name above, so a shared thread still says who spoke.
export function HumanMessageRow({ message, agents, agentNames, agentLabels, humanNames, selfMention, timestamp, attachments, approval, onMentionPerson, onReply, onRecall }: HumanMessageRowProps) {
  const { currentUser } = useWorkspace();
  const t = useT();
  // In DMs the sender address identifies the viewer too — including legacy
  // conversations stored under the shared `human:user` address.
  const isCurrentUser = (!!message.senderId && message.senderId === currentUser.id)
    || (!!message.senderAddress && (message.sessionId || '').startsWith('dm:')
      && isMyAddress(message.senderAddress, myAddress(currentUser)));
  const senderEmail = [message.senderAddress?.replace(/^human:/, ''), message.senderId, message.metadata?.sender_email]
    .find((value): value is string => typeof value === 'string' && EMAIL.test(value));
  const mentionEmail = senderEmail;
  const seed = message.senderId || message.senderName || 'human';
  const displayName = isCurrentUser
    ? 'You'
    : ((mentionEmail && humanNames[mentionEmail.toLowerCase()]) || (message.senderName && message.senderName !== 'user' ? message.senderName : 'User'));
  const humanContent = humanMessageContent(message.content, attachments);
  const recalled = !!message.metadata.recalled;
  const canRecall = isCurrentUser && onRecall && !message.messageId.startsWith('optimistic-')
    && message.targetAgents?.length === 1 && message.targetAgents[0] === '__no_response__'
    && !message.metadata.routing_assignment && !message.metadata.approval_id
    && (message.metadata.routing_choice as { status?: string } | undefined)?.status !== 'assigned';

  return (
    <Message align="end" className="gap-2.5 py-[11px]">
      <MessageAvatar className="self-start bg-transparent">
        <HumanAvatar email={senderEmail || (isCurrentUser ? currentUser.id : seed)} className="size-7" />
      </MessageAvatar>
      <MessageContent className="items-end gap-1">
        <MessageHeader className="flex-wrap items-baseline justify-end gap-x-2 gap-y-1 px-0 text-subtle-foreground">
          {/* v1.1 M5 — information vs execution in directed threads */}
          {message.metadata?.informational === true && (
            <WithTooltip label={t('brief.infoTagHint')}><Badge variant="outline">{t('brief.infoTag')}</Badge></WithTooltip>
          )}
          {message.metadata?.from_non_director === true && (
            <WithTooltip label={t('brief.nonDirectorHint')}><Badge variant="secondary">{t('brief.nonDirectorTag')}</Badge></WithTooltip>
          )}
          {/* Your own bubbles need no name: they are the ones on the right. */}
          {isCurrentUser ? null : onMentionPerson && mentionEmail ? (
            <WithTooltip label={t('peopleMessaging.mentionName', { name: displayName })}>
              <Button variant="link" onClick={() => onMentionPerson(mentionEmail.toLowerCase())}
                className="h-auto p-0 text-xs font-medium text-muted-foreground">
                {displayName}
              </Button>
            </WithTooltip>
          ) : <span className="text-xs font-medium text-muted-foreground">{displayName}</span>}
          {timestamp && <span className="font-normal">{timestamp}</span>}
        </MessageHeader>
        {approval ? (
          <div className="w-full"><ApprovalCard approval={approval} /></div>
        ) : (
          <div
            data-slot="human-bubble"
            className="max-w-[min(74%,36rem)] min-w-0 self-end rounded-[20px_20px_6px_20px] bg-muted/85 px-4 py-2.5 text-[14.5px] leading-[1.68] text-foreground [&_.markdown-content>*:last-child]:mb-0"
          >
            {recalled ? <p className="text-xs text-muted-foreground italic">{t('messageReply.recalled')}</p> : <>
              <ReplyCitation citation={message.metadata.reply_to as ReplyCitationData | undefined} />
              {humanContent && <MarkdownContent content={humanContent} agentNames={agentNames} agentLabels={agentLabels} humanNames={humanNames} selfMention={selfMention} />}
              <MessageAttachments items={attachments} />
            </>}
          </div>
        )}
        {!approval && !recalled && <div className="flex flex-col items-end"><MessageAudience message={message} isSender={isCurrentUser} agents={agents} /></div>}
        {!approval && !recalled && <div className="flex justify-end"><MessageReactions messageId={message.messageId}
          onReply={onReply ? () => onReply(message) : undefined}
          onRecall={canRecall ? () => onRecall(message) : undefined} /></div>}
      </MessageContent>
    </Message>
  );
}
