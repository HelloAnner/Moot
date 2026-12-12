'use client';

import { useEffect, useState } from 'react';
import { Check, Copy, Cpu, FileText, Megaphone, UserPlus, X } from 'lucide-react';
import { toast } from 'sonner';
import type {
  AgentPolicy,
  MootInboxItem,
  MootLocalAgent,
  MootSubject,
  MootTeammate,
} from '@/lib/moot-api';
import { AgentAvatar } from '@/components/agents/agent-avatar';
import { HumanAvatar } from '@/components/chat/human-avatar';
import { Button } from '@/components/ui/button';
import { ScrollArea } from '@/components/ui/scroll-area';
import { Textarea } from '@/components/ui/textarea';
import { cn } from '@/lib/utils';

const POLICIES: { value: AgentPolicy; label: string }[] = [
  { value: 'confirm_before_act', label: '确认后执行' },
  { value: 'analyze_only', label: '仅只读分析' },
  { value: 'human_only', label: '仅人类参与' },
];

interface SubjectDrawerProps {
  subject: MootSubject;
  teammates: MootTeammate[];
  myAgents: MootLocalAgent[];
  relatedInbox: MootInboxItem[];
  onSaveMyAgent: (agentName: string | null, policy: AgentPolicy) => Promise<void>;
  onInvitePeople: (emails: string[]) => Promise<void>;
  onSaveAnnouncement: (text: string) => Promise<void>;
  onOpenInboxItem: (itemId: string) => void;
  onOpenConnect: () => void;
  onClose: () => void;
}

export function SubjectDrawer({
  subject,
  teammates,
  myAgents,
  relatedInbox,
  onSaveMyAgent,
  onInvitePeople,
  onSaveAnnouncement,
  onOpenInboxItem,
  onOpenConnect,
  onClose,
}: SubjectDrawerProps) {
  const [agentName, setAgentName] = useState<string>(subject.myBinding?.boundAgentName || '');
  const [policy, setPolicy] = useState<AgentPolicy>(subject.myBinding?.agentPolicy || 'confirm_before_act');
  const [savingAgent, setSavingAgent] = useState(false);

  const [editingAnn, setEditingAnn] = useState(false);
  const [annDraft, setAnnDraft] = useState(subject.announcement);
  const [savingAnn, setSavingAnn] = useState(false);

  const [copied, setCopied] = useState(false);
  const [invitingEmail, setInvitingEmail] = useState<string | null>(null);

  useEffect(() => {
    setAgentName(subject.myBinding?.boundAgentName || '');
    setPolicy(subject.myBinding?.agentPolicy || 'confirm_before_act');
    setAnnDraft(subject.announcement);
    setEditingAnn(false);
  }, [subject.channelName, subject.myBinding?.boundAgentName, subject.myBinding?.agentPolicy, subject.announcement]);

  const memberEmails = new Set(subject.members.map((m) => m.email.toLowerCase()));
  const invitablePeople = teammates.filter((p) => !memberEmails.has(p.email.toLowerCase()));

  const saveBinding = async (nextAgent: string, nextPolicy: AgentPolicy) => {
    setAgentName(nextAgent);
    setPolicy(nextPolicy);
    setSavingAgent(true);
    try {
      await onSaveMyAgent(nextAgent || null, nextPolicy);
      toast.success('已更新本机 Agent 挂载');
    } catch (err) {
      toast.error(err instanceof Error ? err.message : '更新失败');
    } finally {
      setSavingAgent(false);
    }
  };

  const copyInviteLink = async () => {
    try {
      await navigator.clipboard.writeText(subject.inviteUrl);
      setCopied(true);
      toast.success('已复制主题邀请链接');
      setTimeout(() => setCopied(false), 1800);
    } catch {
      toast.error('复制失败');
    }
  };

  const inviteOne = async (email: string) => {
    setInvitingEmail(email);
    try {
      await onInvitePeople([email]);
      toast.success('已向对方收件箱发出邀请');
    } catch (err) {
      toast.error(err instanceof Error ? err.message : '邀请失败');
    } finally {
      setInvitingEmail(null);
    }
  };

  const commitAnnouncement = async () => {
    setSavingAnn(true);
    try {
      await onSaveAnnouncement(annDraft);
      setEditingAnn(false);
      toast.success('群公告已更新');
    } catch (err) {
      toast.error(err instanceof Error ? err.message : '保存失败');
    } finally {
      setSavingAnn(false);
    }
  };

  return (
    <aside className="my-2.5 me-2.5 flex w-[312px] shrink-0 flex-col overflow-hidden rounded-panel border border-line bg-card shadow-panel">
      <div className="flex h-[52px] shrink-0 items-center justify-between border-b border-line px-4">
        <span className="text-[13.5px] font-medium text-foreground">{subject.routerName}</span>
        <Button
          type="button"
          variant="ghost"
          size="icon-xs"
          onClick={onClose}
          aria-label="关闭"
          className="rounded-full text-subtle-foreground hover:bg-hover hover:text-foreground"
        >
          <X className="size-4" />
        </Button>
      </div>

      <ScrollArea className="min-h-0 flex-1" viewportClassName="px-4 py-4">
        <div className="space-y-6">
          {/* 1. My own local agent binding */}
          {!subject.isAllHands && (
            <section className="space-y-2.5">
              <div className="flex items-center justify-between">
                <h3 className="flex items-center gap-1.5 text-[11.5px] font-medium text-subtle-foreground">
                  <Cpu className="size-3.5" />
                  <span>我挂载的本地 Agent</span>
                </h3>
                <button
                  type="button"
                  onClick={onOpenConnect}
                  className="text-[11px] text-subtle-foreground hover:text-foreground"
                >
                  管理设备
                </button>
              </div>

              <div className="flex flex-wrap gap-1.5">
                <button
                  type="button"
                  disabled={savingAgent}
                  onClick={() => void saveBinding('', policy)}
                  className={cn(
                    'rounded-full border px-2.5 py-1 text-xs transition-colors',
                    !agentName
                      ? 'border-line-strong bg-selected font-medium text-foreground'
                      : 'border-line bg-background/50 text-subtle-foreground hover:text-foreground',
                  )}
                >
                  不挂载
                </button>
                {myAgents.map((agent) => {
                  const active = agentName === agent.agentName;
                  return (
                    <button
                      key={agent.agentName}
                      type="button"
                      disabled={savingAgent}
                      onClick={() => void saveBinding(agent.agentName, policy)}
                      className={cn(
                        'inline-flex items-center gap-1.5 rounded-full border py-1 pr-2.5 pl-1.5 text-xs transition-colors',
                        active
                          ? 'border-line-strong bg-selected font-medium text-foreground'
                          : 'border-line bg-background/50 text-muted-foreground hover:border-line-strong',
                      )}
                    >
                      <AgentAvatar
                        name={agent.agentName}
                        agentType={agent.agentType || undefined}
                        size={16}
                        status={agent.status}
                        showStatus
                      />
                      <span className="truncate">{agent.displayName}</span>
                    </button>
                  );
                })}
              </div>

              {agentName && (
                <div className="flex flex-wrap gap-1 pt-0.5">
                  {POLICIES.map((p) => (
                    <button
                      key={p.value}
                      type="button"
                      disabled={savingAgent}
                      onClick={() => void saveBinding(agentName, p.value)}
                      className={cn(
                        'rounded-full px-2.5 py-1 text-[11px] transition-colors',
                        policy === p.value
                          ? 'bg-muted font-medium text-foreground'
                          : 'text-subtle-foreground hover:text-foreground',
                      )}
                    >
                      {p.label}
                    </button>
                  ))}
                </div>
              )}
            </section>
          )}

          {/* 2. People roster + precise human invite */}
          <section className="space-y-2.5">
            <div className="flex items-center justify-between">
              <h3 className="text-[11.5px] font-medium text-subtle-foreground">
                成员 ({subject.members.length})
              </h3>
              {!subject.isAllHands && (
                <button
                  type="button"
                  onClick={() => void copyInviteLink()}
                  className="inline-flex items-center gap-1 text-[11.5px] text-muted-foreground hover:text-foreground"
                >
                  {copied ? <Check className="size-3" /> : <Copy className="size-3" />}
                  <span>{copied ? '已复制链接' : '邀请链接'}</span>
                </button>
              )}
            </div>

            <ul className="space-y-2">
              {subject.members.map((m) => (
                <li key={m.email} className="flex items-center justify-between gap-2">
                  <div className="flex min-w-0 items-center gap-2">
                    <HumanAvatar email={m.email} className="size-6 shrink-0" />
                    <div className="min-w-0">
                      <p className="truncate text-[13px] text-foreground">{m.displayName}</p>
                      {m.boundAgentLabel && (
                        <p className="flex items-center gap-1 truncate text-[11px] text-subtle-foreground">
                          <span className={cn('size-1.5 rounded-full', m.boundAgentStatus === 'online' ? 'bg-success' : 'bg-subtle-foreground/40')} />
                          <span className="truncate">{m.boundAgentLabel}</span>
                        </p>
                      )}
                    </div>
                  </div>
                  {m.status === 'invited' && (
                    <span className="text-[11px] text-subtle-foreground">待接受</span>
                  )}
                </li>
              ))}
            </ul>

            {!subject.isAllHands && invitablePeople.length > 0 && (
              <div className="pt-2">
                <p className="mb-1.5 text-[11px] text-subtle-foreground">邀请成员进入</p>
                <div className="flex flex-wrap gap-1.5">
                  {invitablePeople.map((p) => (
                    <button
                      key={p.email}
                      type="button"
                      disabled={invitingEmail === p.email}
                      onClick={() => void inviteOne(p.email)}
                      className="inline-flex items-center gap-1 rounded-full border border-line bg-background/60 px-2.5 py-1 text-[11.5px] text-muted-foreground transition-colors hover:border-line-strong hover:text-foreground"
                    >
                      <UserPlus className="size-3" />
                      <span>{p.displayName}</span>
                    </button>
                  ))}
                </div>
              </div>
            )}
          </section>

          {/* 3. Announcement / Workflow Guide editor */}
          <section className="space-y-2 border-t border-line pt-4">
            <div className="flex items-center justify-between">
              <h3 className="flex items-center gap-1.5 text-[11.5px] font-medium text-subtle-foreground">
                <Megaphone className="size-3.5" />
                <span>{subject.isAllHands ? '产品使用指导' : '流程说明书'}</span>
              </h3>
              {!editingAnn && (
                <button
                  type="button"
                  onClick={() => setEditingAnn(true)}
                  className="text-[11px] text-subtle-foreground hover:text-foreground"
                >
                  编辑
                </button>
              )}
            </div>

            {editingAnn ? (
              <div className="space-y-2">
                <Textarea
                  value={annDraft}
                  onChange={(e) => setAnnDraft(e.target.value)}
                  rows={6}
                  className="resize-none rounded-[11px] text-xs leading-relaxed"
                />
                <div className="flex justify-end gap-1.5">
                  <Button type="button" variant="ghost" size="xs" onClick={() => { setEditingAnn(false); setAnnDraft(subject.announcement); }}>
                    取消
                  </Button>
                  <Button type="button" size="xs" disabled={savingAnn} onClick={() => void commitAnnouncement()}>
                    保存
                  </Button>
                </div>
              </div>
            ) : (
              <p className="whitespace-pre-line text-xs leading-relaxed text-muted-foreground">
                {subject.announcement}
              </p>
            )}
          </section>

          {/* 4. Forms generated in this Subject */}
          {relatedInbox.length > 0 && (
            <section className="space-y-2 border-t border-line pt-4">
              <h3 className="flex items-center gap-1.5 text-[11.5px] font-medium text-subtle-foreground">
                <FileText className="size-3.5" />
                <span>结论表单 ({relatedInbox.length})</span>
              </h3>
              <ul className="space-y-1">
                {relatedInbox.map((item) => (
                  <li key={item.id}>
                    <button
                      type="button"
                      onClick={() => onOpenInboxItem(item.id)}
                      className="flex w-full items-center justify-between gap-2 rounded-[10px] px-2.5 py-2 text-left text-xs transition-colors hover:bg-hover"
                    >
                      <span className="min-w-0 flex-1 truncate text-foreground">{item.summary || item.title}</span>
                      <span className={cn('shrink-0 text-[11px]', item.status === 'pending' ? 'text-attention-ink' : 'text-subtle-foreground')}>
                        {item.status === 'pending' ? '待签发' : '已归档'}
                      </span>
                    </button>
                  </li>
                ))}
              </ul>
            </section>
          )}
        </div>
      </ScrollArea>
    </aside>
  );
}
