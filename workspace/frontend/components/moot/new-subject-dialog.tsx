'use client';

import { useEffect, useState } from 'react';
import { Check, Copy } from 'lucide-react';
import { toast } from 'sonner';
import type {
  AgentPolicy,
  MootLocalAgent,
  MootRouterInfo,
  MootSubject,
  MootTeammate,
  RouterType,
} from '@/lib/moot-api';
import { Dialog, DialogBody, DialogContent, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/responsive-dialog';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { HumanAvatar } from '@/components/chat/human-avatar';
import { AgentAvatar } from '@/components/agents/agent-avatar';
import { cn } from '@/lib/utils';

interface NewSubjectDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  routers: MootRouterInfo[];
  teammates: MootTeammate[];
  myEmail: string;
  myAgents: MootLocalAgent[];
  onCreate: (input: {
    title: string;
    routerType: Exclude<RouterType, 'all_hands'>;
    memberEmails: string[];
    myAgentName: string | null;
    myAgentPolicy: AgentPolicy;
  }) => Promise<MootSubject>;
  onCreatedSelect: (channelName: string) => void;
}

export function NewSubjectDialog({
  open,
  onOpenChange,
  routers,
  teammates,
  myEmail,
  myAgents,
  onCreate,
  onCreatedSelect,
}: NewSubjectDialogProps) {
  const [routerType, setRouterType] = useState<Exclude<RouterType, 'all_hands'>>('pr_review');
  const [title, setTitle] = useState('');
  const [selectedPeople, setSelectedPeople] = useState<Set<string>>(new Set());
  const [myAgentName, setMyAgentName] = useState<string>('');
  const [myAgentPolicy, setMyAgentPolicy] = useState<AgentPolicy>('confirm_before_act');
  const [submitting, setSubmitting] = useState(false);
  const [createdSubject, setCreatedSubject] = useState<MootSubject | null>(null);
  const [copied, setCopied] = useState(false);

  const otherPeople = teammates.filter((p) => p.email.toLowerCase() !== myEmail.toLowerCase());
  const onlineMyAgents = myAgents.filter((a) => a.status === 'online');

  useEffect(() => {
    if (open) {
      setRouterType('pr_review');
      setTitle('');
      setSelectedPeople(new Set());
      setMyAgentName(onlineMyAgents.length === 1 ? onlineMyAgents[0].agentName : '');
      setMyAgentPolicy('confirm_before_act');
      setCreatedSubject(null);
      setCopied(false);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  const togglePerson = (email: string) => {
    setSelectedPeople((prev) => {
      const next = new Set(prev);
      if (next.has(email)) next.delete(email);
      else next.add(email);
      return next;
    });
  };

  const handleSubmit = async () => {
    if (!title.trim() || submitting) return;
    setSubmitting(true);
    try {
      const sub = await onCreate({
        title: title.trim(),
        routerType,
        memberEmails: Array.from(selectedPeople),
        myAgentName: myAgentName || null,
        myAgentPolicy,
      });
      setCreatedSubject(sub);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : '创建失败');
    } finally {
      setSubmitting(false);
    }
  };

  const copyLink = async () => {
    if (!createdSubject) return;
    try {
      await navigator.clipboard.writeText(createdSubject.inviteUrl);
      setCopied(true);
      toast.success('已复制主题邀请链接');
      setTimeout(() => setCopied(false), 1800);
    } catch {
      toast.error('复制失败');
    }
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-[520px] rounded-[20px]">
        {createdSubject ? (
          <>
            <DialogHeader>
              <DialogTitle className="font-serif text-[22px] font-normal tracking-[-0.015em]">
                {createdSubject.title}
              </DialogTitle>
            </DialogHeader>
            <DialogBody className="space-y-4">
              <div className="rounded-[14px] border border-line bg-background/70 p-3.5">
                <p className="mb-2 text-xs text-subtle-foreground">精准邀请链接</p>
                <div className="flex items-center gap-2">
                  <Input
                    readOnly
                    value={createdSubject.inviteUrl}
                    onFocus={(e) => e.target.select()}
                    className="h-9 flex-1 font-mono text-xs"
                  />
                  <Button type="button" variant="outline" size="sm" onClick={() => void copyLink()} className="gap-1.5">
                    {copied ? <Check className="size-3.5" /> : <Copy className="size-3.5" />}
                    <span>{copied ? '已复制' : '复制'}</span>
                  </Button>
                </div>
              </div>
            </DialogBody>
            <DialogFooter>
              <Button
                type="button"
                onClick={() => {
                  onOpenChange(false);
                  onCreatedSelect(createdSubject.channelName);
                }}
              >
                进入主题
              </Button>
            </DialogFooter>
          </>
        ) : (
          <>
            <DialogHeader>
              <DialogTitle className="font-serif text-[22px] font-normal tracking-[-0.015em]">
                新建主题
              </DialogTitle>
            </DialogHeader>

            <DialogBody className="space-y-5">
              {/* 1. Router selection */}
              <div className="space-y-2">
                <p className="text-xs text-subtle-foreground">Router 流程</p>
                <div className="grid grid-cols-2 gap-2">
                  {routers.map((r) => {
                    const active = routerType === r.id;
                    return (
                      <button
                        key={r.id}
                        type="button"
                        onClick={() => setRouterType(r.id)}
                        className={cn(
                          'rounded-[13px] border px-3.5 py-2.5 text-left transition-colors',
                          active
                            ? 'border-line-strong bg-selected text-foreground'
                            : 'border-line bg-background/50 text-muted-foreground hover:border-line-strong hover:text-foreground',
                        )}
                      >
                        <p className="text-[13.5px] font-medium text-foreground">{r.name}</p>
                        <p className="mt-0.5 truncate text-[11px] text-subtle-foreground">
                          {r.stages.map((s) => s.label).join(' → ')}
                        </p>
                      </button>
                    );
                  })}
                </div>
              </div>

              {/* 2. Title */}
              <div className="space-y-1.5">
                <p className="text-xs text-subtle-foreground">主题名</p>
                <Input
                  value={title}
                  onChange={(e) => setTitle(e.target.value)}
                  placeholder="例如：PR #142 鉴权改造"
                  maxLength={120}
                  autoFocus
                  className="h-10 rounded-[12px]"
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' && !e.nativeEvent.isComposing) {
                      e.preventDefault();
                      void handleSubmit();
                    }
                  }}
                />
              </div>

              {/* 3. Invite humans only */}
              {otherPeople.length > 0 && (
                <div className="space-y-2">
                  <p className="text-xs text-subtle-foreground">邀请成员</p>
                  <div className="flex flex-wrap gap-1.5">
                    {otherPeople.map((person) => {
                      const picked = selectedPeople.has(person.email);
                      return (
                        <button
                          key={person.email}
                          type="button"
                          onClick={() => togglePerson(person.email)}
                          className={cn(
                            'inline-flex items-center gap-2 rounded-full border py-1 pr-3 pl-1.5 text-xs transition-colors',
                            picked
                              ? 'border-line-strong bg-selected font-medium text-foreground'
                              : 'border-line bg-background/50 text-muted-foreground hover:border-line-strong',
                          )}
                        >
                          <HumanAvatar email={person.email} className="size-5" />
                          <span>{person.displayName}</span>
                        </button>
                      );
                    })}
                  </div>
                </div>
              )}

              {/* 4. Bind only MY local agent */}
              {myAgents.length > 0 && (
                <div className="space-y-2">
                  <p className="text-xs text-subtle-foreground">挂载我的本地 Agent</p>
                  <div className="flex flex-wrap gap-1.5">
                    <button
                      type="button"
                      onClick={() => setMyAgentName('')}
                      className={cn(
                        'rounded-full border px-3 py-1 text-xs transition-colors',
                        !myAgentName
                          ? 'border-line-strong bg-selected font-medium text-foreground'
                          : 'border-line bg-background/50 text-subtle-foreground hover:text-foreground',
                      )}
                    >
                      暂不挂载
                    </button>
                    {myAgents.map((agent) => {
                      const picked = myAgentName === agent.agentName;
                      return (
                        <button
                          key={agent.agentName}
                          type="button"
                          onClick={() => setMyAgentName(agent.agentName)}
                          className={cn(
                            'inline-flex items-center gap-1.5 rounded-full border py-1 pr-3 pl-1.5 text-xs transition-colors',
                            picked
                              ? 'border-line-strong bg-selected font-medium text-foreground'
                              : 'border-line bg-background/50 text-muted-foreground hover:border-line-strong',
                          )}
                        >
                          <AgentAvatar
                            name={agent.agentName}
                            agentType={agent.agentType || undefined}
                            size={18}
                            status={agent.status}
                            showStatus
                          />
                          <span>{agent.displayName}</span>
                        </button>
                      );
                    })}
                  </div>
                </div>
              )}
            </DialogBody>

            <DialogFooter>
              <Button type="button" variant="ghost" onClick={() => onOpenChange(false)}>
                取消
              </Button>
              <Button type="button" disabled={!title.trim() || submitting} onClick={() => void handleSubmit()}>
                {submitting ? '创建中…' : '创建'}
              </Button>
            </DialogFooter>
          </>
        )}
      </DialogContent>
    </Dialog>
  );
}
