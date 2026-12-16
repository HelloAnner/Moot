'use client';

import React, { useCallback, useEffect, useState } from 'react';
import { Check, Copy, Loader2, Plus, RefreshCw, UserPlus } from 'lucide-react';
import { toast } from 'sonner';
import type { ProjectMemberInvite } from '@/lib/moot-studio-types';
import { studioApi } from '@/lib/moot-studio-api';
import { copyTextSafely } from '@/lib/copy-text';

interface InviteMembersPopoverProps {
  projectSlug: string;
  projectName: string;
  onMembersChanged?: () => void;
}

export function InviteMembersPopover({
  projectSlug,
  projectName,
  onMembersChanged,
}: InviteMembersPopoverProps) {
  const [invites, setInvites] = useState<ProjectMemberInvite[]>([]);
  const [loading, setLoading] = useState(true);
  const [copiedUserId, setCopiedUserId] = useState<string | null>(null);
  const [rotatingUserId, setRotatingUserId] = useState<string | null>(null);

  const [newName, setNewName] = useState('');
  const [newRole, setNewRole] = useState('');
  const [adding, setAdding] = useState(false);

  const loadInvites = useCallback(async () => {
    setLoading(true);
    try {
      const res = await studioApi.listInvites(projectSlug || undefined);
      setInvites(res.invites || []);
    } catch (err: any) {
      toast.error(err?.message || '加载成员邀请列表失败');
    } finally {
      setLoading(false);
    }
  }, [projectSlug]);

  useEffect(() => {
    void loadInvites();
  }, [loadInvites]);

  const buildFullInviteUrl = (inv: ProjectMemberInvite) => {
    const origin = typeof window !== 'undefined' ? window.location.origin : '';
    const path =
      inv.invitePath ||
      `/?invite=${encodeURIComponent(inv.inviteToken)}${
        projectSlug ? `&project=${encodeURIComponent(projectSlug)}` : ''
      }`;
    return `${origin}${path}`;
  };

  const handleCopyInvite = async (inv: ProjectMemberInvite) => {
    const url = buildFullInviteUrl(inv);
    const ok = await copyTextSafely(url);
    if (ok) {
      setCopiedUserId(inv.userId);
      toast.success(`已复制 ${inv.displayName} 的专属免密链接`);
      window.setTimeout(() => {
        setCopiedUserId((prev) => (prev === inv.userId ? null : prev));
      }, 2200);
    } else {
      toast.error('复制失败，请检查浏览器剪贴板权限');
    }
  };

  const handleRotate = async (inv: ProjectMemberInvite) => {
    setRotatingUserId(inv.userId);
    try {
      const res = await studioApi.rotateInviteToken(inv.userId, projectSlug || undefined);
      setInvites((prev) =>
        prev.map((item) =>
          item.userId === inv.userId
            ? { ...item, inviteToken: res.inviteToken, invitePath: res.invitePath }
            : item
        )
      );
      toast.success(`已为 ${inv.displayName} 重置专属邀请链接`);
    } catch (err: any) {
      toast.error(err?.message || '重置邀请链接失败');
    } finally {
      setRotatingUserId(null);
    }
  };

  const handleAddMember = async (e: React.FormEvent) => {
    e.preventDefault();
    const cleanName = newName.trim();
    if (!cleanName || !projectSlug || adding) return;
    setAdding(true);
    try {
      const res = await studioApi.addProjectMember(projectSlug, {
        name: cleanName,
        role: newRole.trim() || '研发工程师',
      });
      setInvites((prev) => [
        ...prev.filter((i) => i.userId !== res.invite.userId),
        res.invite,
      ]);
      setNewName('');
      setNewRole('');
      onMembersChanged?.();
      const copied = await copyTextSafely(buildFullInviteUrl(res.invite));
      if (copied) {
        setCopiedUserId(res.invite.userId);
        toast.success(`已添加「${res.invite.displayName}」并复制专属链接`);
      } else {
        toast.success(`已添加「${res.invite.displayName}」并生成专属链接`);
      }
    } catch (err: any) {
      toast.error(err?.message || '添加成员失败');
    } finally {
      setAdding(false);
    }
  };

  return (
    <div
      data-testid="invite-members-popover"
      className="absolute right-0 top-[calc(100%+10px)] z-50 w-[392px] overflow-hidden rounded-[20px] border border-[#e2e8f0]/95 bg-white/98 shadow-[0_24px_60px_-24px_rgba(15,23,42,0.22)] backdrop-blur-xl"
    >
      {/* Calm editorial header */}
      <div className="flex items-center justify-between border-b border-[#f1f5f9] px-4 py-3">
        <div className="min-w-0">
          <div className="flex items-center gap-1.5 text-[13px] font-semibold tracking-tight text-[#0f172a]">
            <UserPlus className="h-3.5 w-3.5 text-[#3f76ff]" strokeWidth={1.8} />
            <span>成员专属邀请</span>
          </div>
          <p className="mt-0.5 truncate text-[11px] text-[#64748b]">
            {projectName} · 点击链接零密码直进并永久记住身份
          </p>
        </div>
        <span className="shrink-0 rounded-full border border-[#e2e8f0] bg-[#f8fafc] px-2 py-0.5 text-[10.5px] font-medium text-[#64748b] tabular-nums">
          {invites.length} 人
        </span>
      </div>

      {/* Member invite list */}
      <div className="max-h-[340px] divide-y divide-[#f1f5f9]/80 overflow-y-auto px-2 py-1.5">
        {loading ? (
          <div className="flex items-center justify-center gap-2 py-10 text-xs text-[#94a3b8]">
            <Loader2 className="h-3.5 w-3.5 animate-spin" />
            <span>正在同步项目成员…</span>
          </div>
        ) : invites.length === 0 ? (
          <div className="py-8 text-center text-xs text-[#94a3b8]">暂无项目成员</div>
        ) : (
          invites.map((inv) => {
            const isCopied = copiedUserId === inv.userId;
            const isRotating = rotatingUserId === inv.userId;
            return (
              <div
                key={inv.userId}
                data-testid={`invite-row-${inv.name}`}
                className="group flex items-center justify-between gap-2.5 rounded-xl px-2.5 py-2 transition hover:bg-[#f8fafc]"
              >
                <div className="flex min-w-0 items-center gap-2.5">
                  <span
                    className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full text-[11px] font-semibold text-white shadow-2xs"
                    style={{ backgroundColor: inv.avatarColor || '#64748b' }}
                  >
                    {inv.name.slice(0, 1).toUpperCase()}
                  </span>
                  <div className="min-w-0 leading-tight">
                    <div className="flex items-center gap-1.5">
                      <span className="truncate text-[12.5px] font-medium text-[#0f172a]">
                        {inv.displayName}
                      </span>
                      {inv.isSuperAdmin && (
                        <span className="shrink-0 rounded-full bg-[#f1f5f9] px-1.5 py-0.5 text-[9.5px] font-medium text-[#64748b]">
                          管理员
                        </span>
                      )}
                    </div>
                    <div className="mt-0.5 truncate text-[11px] text-[#64748b]">{inv.role}</div>
                  </div>
                </div>

                <div className="flex shrink-0 items-center gap-1">
                  <button
                    type="button"
                    onClick={() => void handleCopyInvite(inv)}
                    data-testid={`copy-invite-${inv.name}`}
                    className={`inline-flex h-7 items-center gap-1 rounded-full border px-2.5 text-[11px] font-medium transition ${
                      isCopied
                        ? 'border-emerald-200 bg-emerald-50 text-emerald-700'
                        : 'border-[#e2e8f0] bg-white text-[#334155] hover:border-[#3f76ff]/60 hover:text-[#2557d6]'
                    }`}
                  >
                    {isCopied ? (
                      <>
                        <Check className="h-3 w-3" />
                        <span>已复制</span>
                      </>
                    ) : (
                      <>
                        <Copy className="h-3 w-3" />
                        <span>复制链接</span>
                      </>
                    )}
                  </button>

                  <button
                    type="button"
                    disabled={isRotating}
                    onClick={() => void handleRotate(inv)}
                    title="重置该成员专属链接（旧链接将立即失效）"
                    className="flex h-7 w-7 items-center justify-center rounded-full text-[#94a3b8] transition hover:bg-[#f1f5f9] hover:text-[#475569] disabled:opacity-40"
                  >
                    <RefreshCw className={`h-3 w-3 ${isRotating ? 'animate-spin' : ''}`} />
                  </button>
                </div>
              </div>
            );
          })
        )}
      </div>

      {/* Lightweight add-member footer */}
      {projectSlug && (
        <form
          onSubmit={handleAddMember}
          className="flex items-center gap-1.5 border-t border-[#f1f5f9] bg-[#fafbfd] px-3 py-2.5"
        >
          <input
            type="text"
            value={newName}
            onChange={(e) => setNewName(e.target.value)}
            placeholder="新增成员姓名"
            className="h-7 min-w-0 flex-1 rounded-full border border-[#e2e8f0] bg-white px-2.5 text-[11.5px] text-[#0f172a] placeholder:text-[#94a3b8] focus:border-[#3f76ff] focus:outline-none"
          />
          <input
            type="text"
            value={newRole}
            onChange={(e) => setNewRole(e.target.value)}
            placeholder="角色（选填）"
            className="h-7 w-[104px] rounded-full border border-[#e2e8f0] bg-white px-2.5 text-[11.5px] text-[#0f172a] placeholder:text-[#94a3b8] focus:border-[#3f76ff] focus:outline-none"
          />
          <button
            type="submit"
            disabled={!newName.trim() || adding}
            className="inline-flex h-7 shrink-0 items-center gap-1 rounded-full bg-[#0f172a] px-2.5 text-[11px] font-medium text-white transition hover:bg-[#1e293b] disabled:opacity-35"
          >
            {adding ? <Loader2 className="h-3 w-3 animate-spin" /> : <Plus className="h-3 w-3" />}
            <span>添加</span>
          </button>
        </form>
      )}
    </div>
  );
}
