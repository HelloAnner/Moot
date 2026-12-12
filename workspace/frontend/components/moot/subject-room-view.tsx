'use client';

import { useEffect, useMemo, useRef, useState, type KeyboardEvent } from 'react';
import { ArrowUp, ArrowUpRight, Megaphone, PanelLeftOpen, PanelRight, Sparkles } from 'lucide-react';
import { toast } from 'sonner';
import type {
  AgentPolicy,
  MootInboxItem,
  MootLocalAgent,
  MootRouterSuggestion,
  MootSubject,
  MootTeammate,
} from '@/lib/moot-api';
import { useMessagePolling } from '@/hooks/use-polling';
import { useFormatters } from '@/lib/i18n';
import { HumanAvatar } from '@/components/chat/human-avatar';
import { Button } from '@/components/ui/button';
import { Spinner } from '@/components/ui/spinner';
import { cn } from '@/lib/utils';
import { SubjectDrawer } from './subject-drawer';

interface SubjectRoomViewProps {
  subject: MootSubject;
  myEmail: string;
  teammates: MootTeammate[];
  myAgents: MootLocalAgent[];
  relatedInbox: MootInboxItem[];
  onSendMessage: (content: string) => Promise<{ dispatched: { inboxItemIds: string[] } | null; suggestion: MootRouterSuggestion | null }>;
  onDispatchRouter: (instruction: string, references: string[]) => Promise<{ inboxItemIds: string[] }>;
  onSaveMyAgent: (agentName: string | null, policy: AgentPolicy) => Promise<void>;
  onInvitePeople: (emails: string[]) => Promise<void>;
  onSaveAnnouncement: (text: string) => Promise<void>;
  onOpenInboxItem: (itemId: string) => void;
  onOpenConnect: () => void;
  showExpandSidebar?: boolean;
  onExpandSidebar?: () => void;
}

export function SubjectRoomView({
  subject,
  myEmail,
  teammates,
  myAgents,
  relatedInbox,
  onSendMessage,
  onDispatchRouter,
  onSaveMyAgent,
  onInvitePeople,
  onSaveAnnouncement,
  onOpenInboxItem,
  onOpenConnect,
  showExpandSidebar,
  onExpandSidebar,
}: SubjectRoomViewProps) {
  const { formatTime } = useFormatters();
  const { messages, loading, forceRefresh } = useMessagePolling({
    sessionId: subject.channelName,
  });

  const [draft, setDraft] = useState('');
  const [sending, setSending] = useState(false);
  const [showAnnouncement, setShowAnnouncement] = useState(subject.isAllHands);
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [suggestion, setSuggestion] = useState<MootRouterSuggestion | null>(null);
  const [dispatching, setDispatching] = useState(false);
  const endRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    setShowAnnouncement(subject.isAllHands);
    setSuggestion(null);
    setDrawerOpen(false);
    setDraft('');
  }, [subject.channelName, subject.isAllHands]);

  const peopleByEmail = useMemo(() => {
    const map: Record<string, string> = {};
    for (const p of teammates) map[p.email.toLowerCase()] = p.displayName;
    for (const m of subject.members) map[m.email.toLowerCase()] = m.displayName;
    return map;
  }, [teammates, subject.members]);

  // Display only clean human conversation + concise Router broadcasts.
  const visibleMessages = useMemo(
    () =>
      messages.filter((m) => {
        if (m.messageType !== 'chat') return false;
        const isRouter = Boolean(m.metadata?.moot_router);
        const isHuman = m.senderType === 'human' || (m.senderAddress || '').startsWith('human:');
        return isRouter || isHuman;
      }),
    [messages],
  );

  useEffect(() => {
    endRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [visibleMessages.length]);

  const handleSend = async () => {
    const text = draft.trim();
    if (!text || sending) return;
    setSending(true);
    setDraft('');
    try {
      const res = await onSendMessage(text);
      if (res.suggestion) setSuggestion(res.suggestion);
      if (res.dispatched) {
        setSuggestion(null);
        toast.success('Router 已触发隔离调度，结论表单已投递至收件箱');
      }
      await forceRefresh();
    } catch (err) {
      setDraft(text);
      toast.error(err instanceof Error ? err.message : '发送失败');
    } finally {
      setSending(false);
    }
  };

  const handleKeyDown = (e: KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
      e.preventDefault();
      void handleSend();
    }
  };

  const runSuggestion = async () => {
    if (!suggestion || dispatching) return;
    setDispatching(true);
    try {
      await onDispatchRouter(suggestion.instruction, suggestion.references);
      setSuggestion(null);
      toast.success('Router 已隔离派发，并投递表单至收件箱');
      await forceRefresh();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : '触发失败');
    } finally {
      setDispatching(false);
    }
  };

  const activeStageIdx = Math.max(0, subject.stages.findIndex((s) => s.id === subject.stage));
  const pendingForm = relatedInbox.find((i) => i.status === 'pending' && i.kind === 'decision_form');

  return (
    <div className="flex h-full min-w-0 bg-background">
      <div className="flex h-full min-w-0 flex-1 flex-col">
        {/* Quiet 54px Subject Header */}
        <header className="flex h-[54px] shrink-0 items-center justify-between gap-3 px-5">
          <div className="flex min-w-0 items-center gap-3">
            {showExpandSidebar && onExpandSidebar && (
              <Button
                type="button"
                variant="ghost"
                size="icon-sm"
                onClick={onExpandSidebar}
                aria-label="展开侧栏"
                className="-ml-1 rounded-full text-muted-foreground hover:bg-hover hover:text-foreground"
              >
                <PanelLeftOpen className="size-4" />
              </Button>
            )}

            <h1 className="truncate text-[15px] font-medium tracking-[-0.012em] text-foreground">
              {subject.title}
            </h1>

            {!subject.isAllHands && (
              <div className="hidden items-center gap-1.5 text-[11px] text-subtle-foreground md:flex">
                {subject.stages.map((st, idx) => (
                  <span key={st.id} className="inline-flex items-center gap-1.5">
                    {idx > 0 && <span className="h-px w-2.5 bg-line-strong" />}
                    <span className={cn(idx === activeStageIdx && 'font-medium text-foreground')}>
                      {st.label}
                    </span>
                  </span>
                ))}
              </div>
            )}
          </div>

          <div className="flex shrink-0 items-center gap-1">
            {/* Joined people avatars */}
            <button
              type="button"
              onClick={() => setDrawerOpen((prev) => !prev)}
              className="mr-1 hidden items-center -space-x-1.5 rounded-full py-0.5 pl-1 pr-1.5 transition-colors hover:bg-hover sm:flex"
              aria-label="成员与挂载"
            >
              {subject.members.filter((m) => m.status === 'joined').slice(0, 4).map((m) => (
                <span key={m.email} className="relative rounded-full ring-2 ring-background" title={`${m.displayName}${m.boundAgentLabel ? ` · ${m.boundAgentLabel}` : ''}`}>
                  <HumanAvatar email={m.email} className="size-5.5" />
                  {m.boundAgentName && (
                    <span
                      className={cn(
                        'absolute -right-0.5 -bottom-0.5 size-2 rounded-full ring-1 ring-background',
                        m.boundAgentStatus === 'online' ? 'bg-success' : 'bg-subtle-foreground/50',
                      )}
                    />
                  )}
                </span>
              ))}
            </button>

            <Button
              type="button"
              variant="ghost"
              size="icon-sm"
              onClick={() => setShowAnnouncement((prev) => !prev)}
              aria-label={subject.isAllHands ? '产品使用指导' : '流程说明书'}
              className={cn(
                'rounded-full text-muted-foreground hover:bg-hover hover:text-foreground',
                showAnnouncement && 'bg-selected text-foreground',
              )}
            >
              <Megaphone className="size-4" />
            </Button>

            <Button
              type="button"
              variant="ghost"
              size="icon-sm"
              onClick={() => setDrawerOpen((prev) => !prev)}
              aria-label="主题详情"
              className={cn(
                'rounded-full text-muted-foreground hover:bg-hover hover:text-foreground',
                drawerOpen && 'bg-selected text-foreground',
              )}
            >
              <PanelRight className="size-4" />
            </Button>
          </div>
        </header>

        {/* Subject Announcement (All-Hands = Product Guide; Sub-subject = Workflow Spec) */}
        {showAnnouncement && (
          <div className="mx-auto w-full max-w-[740px] shrink-0 px-5 pb-2">
            <div className="rounded-[16px] border border-line bg-card/85 px-5 py-4 shadow-[0_1px_2px_rgba(0,0,0,0.02)]">
              <div className="flex items-center justify-between gap-2">
                <span className="text-[11px] font-medium tracking-[0.12em] text-subtle-foreground uppercase">
                  {subject.isAllHands ? '群公告 · 使用指导' : `群公告 · ${subject.routerName}流程说明书`}
                </span>
                <button
                  type="button"
                  onClick={() => setShowAnnouncement(false)}
                  className="text-[11px] text-subtle-foreground hover:text-foreground"
                >
                  收起
                </button>
              </div>
              <p className="mt-2 whitespace-pre-line text-[13px] leading-[1.7] text-muted-foreground">
                {subject.announcement}
              </p>
            </div>
          </div>
        )}

        {/* Quiet pending decision form shortcut banner */}
        {pendingForm && (
          <div className="mx-auto w-full max-w-[740px] shrink-0 px-5 pb-2">
            <button
              type="button"
              onClick={() => onOpenInboxItem(pendingForm.id)}
              className="flex w-full items-center justify-between gap-3 rounded-[13px] border border-attention-line bg-attention-soft px-4 py-2 text-left text-xs text-attention-ink transition-colors hover:bg-attention/15"
            >
              <span className="truncate font-medium">
                {subject.routerName} Router 已生成待签发结论表单
              </span>
              <span className="inline-flex shrink-0 items-center gap-1 font-medium">
                前往收件箱处理 <ArrowUpRight className="size-3.5" />
              </span>
            </button>
          </div>
        )}

        {/* Human discussion stream + Router broadcasts */}
        <div className="min-h-0 flex-1 overflow-y-auto px-5 pt-4 pb-6">
          <div className="mx-auto flex w-full max-w-[740px] flex-col gap-4">
            {loading && visibleMessages.length === 0 ? (
              <div className="flex items-center justify-center py-20">
                <Spinner className="size-5 text-subtle-foreground" />
              </div>
            ) : visibleMessages.length === 0 ? (
              <div className="py-20 text-center">
                <p className="font-serif text-[22px] font-normal text-foreground">{subject.title}</p>
              </div>
            ) : (
              visibleMessages.map((msg) => {
                const isRouter = Boolean(msg.metadata?.moot_router);
                if (isRouter) {
                  const itemIds = (msg.metadata?.inbox_item_ids as string[] | undefined) || [];
                  const linked = relatedInbox.find((i) => itemIds.includes(i.id));
                  return (
                    <div key={msg.messageId} className="my-1 flex justify-center">
                      <div className="flex max-w-[600px] items-center gap-2.5 rounded-full border border-line bg-card/85 px-4 py-2 text-xs text-muted-foreground">
                        <Sparkles className="size-3.5 shrink-0 text-attention-ink" />
                        <span className="leading-snug">{msg.content}</span>
                        {linked && (
                          <button
                            type="button"
                            onClick={() => onOpenInboxItem(linked.id)}
                            className="shrink-0 font-medium text-foreground underline underline-offset-4"
                          >
                            查看表单
                          </button>
                        )}
                      </div>
                    </div>
                  );
                }

                const senderEmail = (
                  (msg.metadata?.sender_email as string | undefined) ||
                  (msg.senderAddress || '').replace(/^human:/, '') ||
                  msg.senderId ||
                  ''
                ).toLowerCase();
                const isMe = senderEmail === myEmail.toLowerCase();
                const displayName = peopleByEmail[senderEmail] || msg.senderName || senderEmail.split('@')[0];

                return (
                  <div
                    key={msg.messageId}
                    className={cn('flex items-start gap-2.5', isMe && 'flex-row-reverse')}
                  >
                    <HumanAvatar email={senderEmail || 'user'} className="mt-0.5 size-7 shrink-0" />
                    <div className={cn('flex max-w-[72%] flex-col gap-1', isMe ? 'items-end' : 'items-start')}>
                      <div className="flex items-center gap-2 text-[11px] text-subtle-foreground">
                        {!isMe && <span className="font-medium text-muted-foreground">{displayName}</span>}
                        {msg.createdAt && <span className="tabular-nums">{formatTime(msg.createdAt)}</span>}
                      </div>
                      <div
                        className={cn(
                          'whitespace-pre-wrap break-words px-4 py-2.5 text-[14.5px] leading-[1.68] text-foreground',
                          isMe
                            ? 'rounded-[20px_20px_6px_20px] bg-muted/90'
                            : 'rounded-[20px_20px_20px_6px] border border-line bg-card/85',
                        )}
                      >
                        {msg.content}
                      </div>
                    </div>
                  </div>
                );
              })
            )}
            <div ref={endRef} />
          </div>
        </div>

        {/* Quiet composer */}
        <div className="mx-auto w-full max-w-[740px] shrink-0 px-5 pt-2 pb-5">
          {suggestion && (
            <div className="mb-2.5 flex items-center justify-between gap-3 rounded-[14px] border border-line-strong bg-card/90 px-4 py-2 text-xs">
              <span className="truncate text-muted-foreground">{suggestion.label}</span>
              <div className="flex shrink-0 items-center gap-1.5">
                <Button type="button" variant="ghost" size="xs" onClick={() => setSuggestion(null)}>
                  忽略
                </Button>
                <Button
                  type="button"
                  size="xs"
                  disabled={dispatching}
                  onClick={() => void runSuggestion()}
                  className="rounded-full bg-attention text-attention-foreground hover:bg-attention/90"
                >
                  {dispatching ? '派发中…' : '启动'}
                </Button>
              </div>
            </div>
          )}

          <div className="rounded-[22px] border border-line bg-card/95 px-3.5 pt-2.5 pb-2 shadow-pop transition-colors focus-within:border-line-strong">
            <textarea
              value={draft}
              onChange={(e) => setDraft(e.target.value)}
              onKeyDown={handleKeyDown}
              rows={1}
              placeholder={subject.isAllHands ? '在全员大厅发言…' : '与成员讨论，或输入 @Router 调度流程…'}
              className="block max-h-40 min-h-[28px] w-full resize-none bg-transparent text-[14.5px] leading-[1.65] text-foreground outline-none placeholder:text-subtle-foreground"
            />
            <div className="mt-1.5 flex items-center justify-between">
              {!subject.isAllHands ? (
                <button
                  type="button"
                  onClick={() => setDraft((prev) => (prev.includes('@Router') ? prev : `@Router ${prev}`))}
                  className="inline-flex h-7 items-center gap-1 rounded-full px-2.5 text-[11.5px] text-subtle-foreground transition-colors hover:bg-hover hover:text-foreground"
                >
                  <Sparkles className="size-3" />
                  <span>@Router</span>
                </button>
              ) : (
                <span />
              )}

              <Button
                type="button"
                size="icon-sm"
                disabled={!draft.trim() || sending}
                onClick={() => void handleSend()}
                aria-label="发送"
                className="size-8 rounded-full"
              >
                <ArrowUp className="size-4" />
              </Button>
            </div>
          </div>
        </div>
      </div>

      {drawerOpen && (
        <SubjectDrawer
          subject={subject}
          teammates={teammates}
          myAgents={myAgents}
          relatedInbox={relatedInbox}
          onSaveMyAgent={onSaveMyAgent}
          onInvitePeople={onInvitePeople}
          onSaveAnnouncement={onSaveAnnouncement}
          onOpenInboxItem={onOpenInboxItem}
          onOpenConnect={onOpenConnect}
          onClose={() => setDrawerOpen(false)}
        />
      )}
    </div>
  );
}
