'use client';

import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  BookOpen,
  Check,
  ChevronDown,
  Compass,
  Eye,
  Folder,
  Inbox,
  Kanban,
  LayoutList,
  LogOut,
  PanelLeftClose,
  PanelLeftOpen,
  Plus,
  SlidersHorizontal,
  Sparkles,
} from 'lucide-react';
import { toast } from 'sonner';
import type {
  ArrangeMode,
  BoardId,
  ChatTurnRecord,
  ProjectMeta,
  ProjectSnapshot,
  PublicUser,
  TaskMemo,
} from '@/lib/moot-studio-types';
import { studioApi } from '@/lib/moot-studio-api';
import { StudioLoginScreen } from './StudioLoginScreen';
import { TaskWhiteboard } from './TaskWhiteboard';
import { TaskMemoModal } from './TaskMemoModal';
import { PrdBoard } from './PrdBoard';
import { ArchitectureBoard } from './ArchitectureBoard';
import { MailboxBoard } from './MailboxBoard';
import { MootChatBoard } from './MootChatBoard';
import { NewProjectStudio } from './NewProjectStudio';

const FIXED_BOARDS: Array<{
  id: BoardId;
  name: string;
  desc: string;
  icon: React.ComponentType<{ className?: string }>;
}> = [
  { id: 'chat', name: 'Moot 对话', desc: '全局架构统筹 · 唯一修改入口', icon: Sparkles },
  { id: 'tasks', name: '工作项看板', desc: '任务状态 · 下载开工包', icon: Kanban },
  { id: 'prd', name: 'PRD 文档', desc: '外部需求真值 · 章节联动', icon: BookOpen },
  { id: 'architecture', name: '系统架构', desc: '领域画布 · 契约边界', icon: Compass },
  { id: 'mailbox', name: '协作信箱', desc: '定向通知 · 公共契约', icon: Inbox },
];

const ARRANGE_OPTIONS: Array<{ id: ArrangeMode; label: string }> = [
  { id: 'status', label: '按状态分组' },
  { id: 'domain', label: '按架构领域' },
  { id: 'assignee', label: '按负责人' },
  { id: 'wave', label: '按依赖波次' },
];

export function StudioShell() {
  const [authChecked, setAuthChecked] = useState(false);
  const [user, setUser] = useState<PublicUser | null>(null);
  const [members, setMembers] = useState<PublicUser[]>([]);

  const [projects, setProjects] = useState<ProjectMeta[]>([]);
  const [activeSlug, setActiveSlug] = useState<string>('');
  const [snapshot, setSnapshot] = useState<ProjectSnapshot | null>(null);
  const [activeBoard, setActiveBoard] = useState<BoardId>('tasks');
  const [arrangeMode, setArrangeMode] = useState<ArrangeMode>('status');
  const [layoutMode, setLayoutMode] = useState<'kanban' | 'list'>('kanban');
  const [mailboxInitialTab, setMailboxInitialTab] = useState<'mailbox' | 'contracts'>('mailbox');

  const [sidebarOpen, setSidebarOpen] = useState(true);
  const [switcherOpen, setSwitcherOpen] = useState(false);
  const [arrangeOpen, setArrangeOpen] = useState(false);
  const [avatarMenuOpen, setAvatarMenuOpen] = useState(false);
  const [spotlightMe, setSpotlightMe] = useState(false);
  const [showNewProject, setShowNewProject] = useState(false);

  const [selectedTask, setSelectedTask] = useState<TaskMemo | null>(null);
  const [focusDomainId, setFocusDomainId] = useState<string | null>(null);
  const [focusPrdAnchor, setFocusPrdAnchor] = useState<string | null>(null);

  const [focusedChatEntity, setFocusedChatEntity] = useState<string | null>(null);
  const [draftPrompt, setDraftPrompt] = useState<string>('');
  const [chatMessages, setChatMessages] = useState<ChatTurnRecord[]>([]);
  const [streamingText, setStreamingText] = useState('');
  const [liveTools, setLiveTools] = useState<
    Array<{ toolCallId: string; label: string; done: boolean; summary?: string; isError?: boolean }>
  >([]);
  const [mootBusy, setMootBusy] = useState(false);

  const switcherRef = useRef<HTMLDivElement>(null);
  const arrangeRef = useRef<HTMLDivElement>(null);
  const avatarRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    studioApi
      .me()
      .then((res) => setUser(res.user))
      .catch(() => setUser(null))
      .finally(() => setAuthChecked(true));
  }, []);

  const refreshProjects = useCallback(async (preferredSlug?: string) => {
    const [projRes, memRes] = await Promise.all([
      studioApi.listProjects(),
      studioApi.listMembers(),
    ]);
    setProjects(projRes.projects);
    setMembers(memRes.members);
    if (preferredSlug) {
      setActiveSlug(preferredSlug);
    } else if (projRes.projects.length > 0) {
      setActiveSlug((prev) => prev || projRes.projects[0].slug);
    }
  }, []);

  useEffect(() => {
    if (!user) return;
    void refreshProjects();
  }, [user, refreshProjects]);

  const refreshSnapshot = useCallback(async (slug: string) => {
    if (!slug) return;
    try {
      const res = await studioApi.getSnapshot(slug);
      setSnapshot(res.snapshot);
      setSelectedTask((prev) =>
        prev ? res.snapshot.tasks.find((t) => t.id === prev.id) || null : null
      );
    } catch (err: any) {
      toast.error(err?.message || '加载项目文件失败');
    }
  }, []);

  const refreshChatHistory = useCallback(async (slug: string) => {
    if (!slug) return;
    try {
      const res = await studioApi.getChatHistory(slug);
      setChatMessages(res.messages);
      setMootBusy(res.busy);
    } catch {
      // ignore
    }
  }, []);

  useEffect(() => {
    if (!user || !activeSlug) return;
    setStreamingText('');
    setLiveTools([]);
    void refreshSnapshot(activeSlug);
    void refreshChatHistory(activeSlug);
  }, [user, activeSlug, refreshSnapshot, refreshChatHistory]);

  useEffect(() => {
    if (!user || !activeSlug) return;
    const es = new EventSource(`/v1/events/stream?slug=${encodeURIComponent(activeSlug)}`, {
      withCredentials: true,
    });

    es.addEventListener('board_mutated', (ev) => {
      try {
        const data = JSON.parse((ev as MessageEvent).data);
        if (data.slug === activeSlug) void refreshSnapshot(activeSlug);
      } catch {
        void refreshSnapshot(activeSlug);
      }
    });

    es.addEventListener('mailbox_delivered', (ev) => {
      try {
        const data = JSON.parse((ev as MessageEvent).data);
        if (data.slug === activeSlug) {
          void refreshSnapshot(activeSlug);
          if (
            data.letter &&
            (data.letter.recipient === 'broadcast' ||
              data.letter.recipient.toLowerCase() === user.name.toLowerCase())
          ) {
            toast.info(`Moot 寄来新信：${data.letter.title}`);
          }
        }
      } catch {
        // ignore
      }
    });

    es.addEventListener('project_created', () => void refreshProjects());

    es.addEventListener('agent_status', (ev) => {
      try {
        const data = JSON.parse((ev as MessageEvent).data);
        if (data.slug !== activeSlug) return;
        setMootBusy(data.status === 'thinking');
        if (data.status === 'thinking') {
          setStreamingText('');
          setLiveTools([]);
        }
      } catch {
        // ignore
      }
    });

    es.addEventListener('chat_user_message', (ev) => {
      try {
        const data = JSON.parse((ev as MessageEvent).data);
        if (data.slug !== activeSlug || !data.turn) return;
        setChatMessages((prev) =>
          prev.some((m) => m.id === data.turn.id) ? prev : [...prev, data.turn]
        );
      } catch {
        // ignore
      }
    });

    es.addEventListener('chat_delta', (ev) => {
      try {
        const data = JSON.parse((ev as MessageEvent).data);
        if (data.slug !== activeSlug) return;
        setStreamingText((prev) => prev + (data.delta || ''));
      } catch {
        // ignore
      }
    });

    es.addEventListener('agent_tool_start', (ev) => {
      try {
        const data = JSON.parse((ev as MessageEvent).data);
        if (data.slug !== activeSlug) return;
        setLiveTools((prev) => [
          ...prev,
          { toolCallId: data.toolCallId, label: data.label || data.toolName, done: false },
        ]);
      } catch {
        // ignore
      }
    });

    es.addEventListener('agent_tool_end', (ev) => {
      try {
        const data = JSON.parse((ev as MessageEvent).data);
        if (data.slug !== activeSlug || !data.trace) return;
        setLiveTools((prev) =>
          prev.map((item) =>
            item.toolCallId === data.trace.toolCallId
              ? { ...item, done: true, summary: data.trace.summary, isError: data.trace.isError }
              : item
          )
        );
      } catch {
        // ignore
      }
    });

    es.addEventListener('chat_assistant_message', (ev) => {
      try {
        const data = JSON.parse((ev as MessageEvent).data);
        if (data.slug !== activeSlug || !data.turn) return;
        setStreamingText('');
        setLiveTools([]);
        setMootBusy(false);
        setChatMessages((prev) =>
          prev.some((m) => m.id === data.turn.id) ? prev : [...prev, data.turn]
        );
        void refreshSnapshot(activeSlug);
      } catch {
        // ignore
      }
    });

    return () => es.close();
  }, [user, activeSlug, refreshSnapshot, refreshProjects]);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        setActiveBoard((b) => (b === 'chat' ? 'tasks' : 'chat'));
      }
      if (e.key === 'Escape') {
        setSwitcherOpen(false);
        setArrangeOpen(false);
        setAvatarMenuOpen(false);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, []);

  useEffect(() => {
    const onClick = (e: MouseEvent) => {
      const target = e.target as Node;
      if (switcherRef.current && !switcherRef.current.contains(target)) setSwitcherOpen(false);
      if (arrangeRef.current && !arrangeRef.current.contains(target)) setArrangeOpen(false);
      if (avatarRef.current && !avatarRef.current.contains(target)) setAvatarMenuOpen(false);
    };
    document.addEventListener('mousedown', onClick);
    return () => document.removeEventListener('mousedown', onClick);
  }, []);

  if (!authChecked) {
    return (
      <div className="flex h-screen items-center justify-center bg-[#f7f8fa] text-sm text-[#71717a]">
        正在加载 Moot 工作台…
      </div>
    );
  }

  if (!user) {
    return (
      <StudioLoginScreen
        onSignedIn={(u) => {
          setUser(u);
          toast.success(`欢迎回来，${u.name}`);
        }}
      />
    );
  }

  const currentBoardMeta = FIXED_BOARDS.find((b) => b.id === activeBoard) || FIXED_BOARDS[1];
  const currentArrangeMeta =
    ARRANGE_OPTIONS.find((a) => a.id === arrangeMode) || ARRANGE_OPTIONS[0];

  const openMootWithPrompt = (prompt?: string, entityId?: string | null) => {
    if (entityId !== undefined) setFocusedChatEntity(entityId);
    if (prompt) setDraftPrompt(prompt);
    setActiveBoard('chat');
  };

  return (
    <div className="flex h-screen w-screen overflow-hidden bg-[#f7f8fa] text-[#18181b]">
      {/* Authentic Plane Left Workspace Sidebar */}
      {sidebarOpen && (
        <aside className="flex h-full w-[244px] shrink-0 flex-col border-r border-[#e4e4e7] bg-[#fafafa]">
          {/* Workspace Brand Header */}
          <div className="flex h-[52px] shrink-0 items-center justify-between border-b border-[#e4e4e7] px-3.5">
            <div className="flex min-w-0 items-center gap-2">
              <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-md bg-[#3f76ff] text-xs font-bold text-white">
                M
              </span>
              <span className="truncate text-[13.5px] font-semibold text-[#18181b]">
                Moot 产研工作台
              </span>
            </div>
            <button
              type="button"
              onClick={() => setSidebarOpen(false)}
              title="收起侧边栏"
              className="rounded-md p-1 text-[#71717a] hover:bg-[#eceef2] hover:text-[#18181b]"
            >
              <PanelLeftClose className="h-4 w-4" />
            </button>
          </div>

          {/* Sidebar Body: Projects Tree on top (Parent -> 4 Fixed Child Boards) */}
          <div className="moot-scroll flex-1 overflow-y-auto px-2.5 py-3">
            <div className="mb-2 flex items-center justify-between px-2 text-[11px] font-semibold uppercase tracking-wide text-[#71717a]">
              <span>项目 ({projects.length})</span>
              <button
                type="button"
                onClick={() => setShowNewProject(true)}
                title="新建项目"
                className="rounded p-0.5 text-[#71717a] hover:bg-[#e4e4e7] hover:text-[#18181b]"
              >
                <Plus className="h-3.5 w-3.5" />
              </button>
            </div>

            <div className="space-y-1">
              {projects.map((p) => {
                const isCurrent = p.slug === activeSlug;
                return (
                  <div key={p.slug}>
                    <button
                      type="button"
                      onClick={() => {
                        if (!isCurrent) {
                          setActiveSlug(p.slug);
                          setActiveBoard('tasks');
                          setSelectedTask(null);
                        }
                      }}
                      className={`flex w-full items-center justify-between gap-2 rounded-md px-2 py-1.5 text-left text-[13px] transition ${
                        isCurrent
                          ? 'bg-[#eceef2] font-semibold text-[#18181b]'
                          : 'font-medium text-[#52525b] hover:bg-[#eff0f3] hover:text-[#18181b]'
                      }`}
                    >
                      <span className="flex min-w-0 items-center gap-2">
                        <Folder
                          className={`h-3.5 w-3.5 shrink-0 ${
                            isCurrent ? 'text-[#3f76ff]' : 'text-[#a1a1aa]'
                          }`}
                        />
                        <span className="truncate">{p.name}</span>
                      </span>
                      <ChevronDown
                        className={`h-3.5 w-3.5 shrink-0 text-[#a1a1aa] transition-transform ${
                          isCurrent ? 'rotate-0' : '-rotate-90'
                        }`}
                      />
                    </button>

                    {isCurrent && (
                      <nav className="ml-3.5 mt-1 space-y-0.5 border-l border-[#e4e4e7] pl-2.5">
                        {FIXED_BOARDS.map((b) => {
                          const Icon = b.icon;
                          const active = activeBoard === b.id;
                          return (
                            <button
                              key={b.id}
                              type="button"
                              onClick={() => setActiveBoard(b.id)}
                              className={`flex w-full items-center justify-between rounded-md px-2 py-1.5 text-[12.5px] font-medium transition ${
                                active
                                  ? 'bg-[#eff4ff] text-[#2557d6]'
                                  : 'text-[#52525b] hover:bg-[#eff0f3] hover:text-[#18181b]'
                              }`}
                            >
                              <span className="flex items-center gap-2">
                                <Icon
                                  className={`h-3.5 w-3.5 ${
                                    active ? 'text-[#3f76ff]' : 'text-[#71717a]'
                                  }`}
                                />
                                {b.name}
                              </span>
                              {b.id === 'chat' && mootBusy && (
                                <span className="h-2 w-2 animate-pulse rounded-full bg-[#3f76ff]" />
                              )}
                              {b.id === 'mailbox' && snapshot && snapshot.unreadCount > 0 && (
                                <span className="rounded-full bg-[#3f76ff] px-1.5 py-0.5 text-[10px] font-semibold text-white">
                                  {snapshot.unreadCount}
                                </span>
                              )}
                              {b.id === 'tasks' && snapshot && (
                                <span className="font-studio-mono text-[10.5px] text-[#a1a1aa]">
                                  {snapshot.tasks.length}
                                </span>
                              )}
                            </button>
                          );
                        })}
                      </nav>
                    )}
                  </div>
                );
              })}
            </div>
          </div>

          {/* Bottom-Left Personal Avatar Anchor */}
          <div ref={avatarRef} className="relative border-t border-[#e4e4e7] p-2.5">
            {avatarMenuOpen && (
              <div className="absolute bottom-[calc(100%+6px)] left-2.5 right-2.5 z-40 rounded-lg border border-[#e4e4e7] bg-white p-1.5 shadow-xl">
                <div className="border-b border-[#f0f1f4] px-2.5 pb-2 pt-1">
                  <div className="text-xs font-semibold text-[#18181b]">{user.name}</div>
                  <div className="text-[11px] text-[#71717a]">{user.email}</div>
                </div>
                <button
                  type="button"
                  onClick={() => {
                    setSpotlightMe((v) => !v);
                    setAvatarMenuOpen(false);
                  }}
                  className="mt-1 flex w-full items-center justify-between rounded-md px-2.5 py-1.5 text-xs text-[#3f3f46] hover:bg-[#f4f4f5]"
                >
                  <span className="flex items-center gap-2">
                    <Eye className="h-3.5 w-3.5 text-[#3f76ff]" />
                    仅看我的工作项
                  </span>
                  <span className="text-[10.5px] font-medium text-[#71717a]">
                    {spotlightMe ? '开' : '关'}
                  </span>
                </button>
                <button
                  type="button"
                  onClick={async () => {
                    await studioApi.logout();
                    setUser(null);
                    setSnapshot(null);
                    setAvatarMenuOpen(false);
                  }}
                  className="flex w-full items-center gap-2 rounded-md px-2.5 py-1.5 text-xs text-[#dc2626] hover:bg-[#fef2f2]"
                >
                  <LogOut className="h-3.5 w-3.5" />
                  退出登录
                </button>
              </div>
            )}

            <button
              type="button"
              onClick={() => setAvatarMenuOpen((v) => !v)}
              className="flex w-full items-center gap-2.5 rounded-md px-2 py-1.5 text-left transition hover:bg-[#eff0f3]"
            >
              <span
                className="relative flex h-7 w-7 shrink-0 items-center justify-center rounded-full text-xs font-semibold text-white"
                style={{ backgroundColor: user.avatarColor }}
              >
                {user.name.slice(0, 1).toUpperCase()}
                {snapshot && snapshot.unreadCount > 0 && (
                  <span className="absolute -right-0.5 -top-0.5 h-2.5 w-2.5 rounded-full border-2 border-[#fafafa] bg-[#3f76ff]" />
                )}
              </span>
              <div className="min-w-0 flex-1 leading-tight">
                <div className="truncate text-xs font-semibold text-[#18181b]">{user.name}</div>
                <div className="truncate text-[10.5px] text-[#71717a]">{user.role}</div>
              </div>
            </button>
          </div>
        </aside>
      )}

      {/* Right Main Plane Workspace Area */}
      <div className="relative flex min-w-0 flex-1 flex-col overflow-hidden">
        {/* Crisp Plane Top Breadcrumb & Controls Header */}
        <header className="relative z-30 flex h-[52px] shrink-0 items-center justify-between border-b border-[#e4e4e7] bg-white px-4">
          {/* Left: Sidebar Toggle + Single-Line Project/Board Dropdown */}
          <div className="flex items-center gap-2">
            {!sidebarOpen && (
              <button
                type="button"
                onClick={() => setSidebarOpen(true)}
                title="展开侧边栏"
                className="rounded-md p-1.5 text-[#71717a] hover:bg-[#f4f4f5] hover:text-[#18181b]"
              >
                <PanelLeftOpen className="h-4 w-4" />
              </button>
            )}

            <div ref={switcherRef} className="relative">
              <button
                type="button"
                onClick={() => setSwitcherOpen((v) => !v)}
                className="inline-flex items-center gap-1.5 rounded-md px-2 py-1 text-left transition hover:bg-[#f4f4f5]"
              >
                <span className="text-[13.5px] font-semibold text-[#18181b]">
                  {snapshot?.meta.name || 'Moot 工作台'}
                </span>
                <span className="text-[#d4d4d8]">/</span>
                <span className="inline-flex items-center gap-1.5 text-[13px] font-medium text-[#52525b]">
                  <currentBoardMeta.icon className="h-3.5 w-3.5 text-[#3f76ff]" />
                  {currentBoardMeta.name}
                </span>
                <ChevronDown
                  className={`h-3.5 w-3.5 text-[#71717a] transition-transform ${
                    switcherOpen ? 'rotate-180' : ''
                  }`}
                />
              </button>

              {switcherOpen && (
                <div className="absolute left-0 top-[calc(100%+6px)] w-[300px] rounded-lg border border-[#e4e4e7] bg-white p-1.5 shadow-xl">
                  <div className="px-2.5 py-1 text-[10.5px] font-semibold uppercase tracking-wide text-[#a1a1aa]">
                    切换项目视图
                  </div>
                  {FIXED_BOARDS.map((b) => {
                    const Icon = b.icon;
                    const active = activeBoard === b.id;
                    return (
                      <button
                        key={b.id}
                        type="button"
                        onClick={() => {
                          setActiveBoard(b.id);
                          setSwitcherOpen(false);
                        }}
                        className={`flex w-full items-center justify-between rounded-md px-2.5 py-2 text-left text-xs transition ${
                          active
                            ? 'bg-[#eff4ff] font-semibold text-[#2557d6]'
                            : 'text-[#3f3f46] hover:bg-[#f4f4f5]'
                        }`}
                      >
                        <span className="flex items-center gap-2">
                          <Icon className={`h-3.5 w-3.5 ${active ? 'text-[#3f76ff]' : 'text-[#71717a]'}`} />
                          {b.name}
                        </span>
                        {active && <Check className="h-3.5 w-3.5 text-[#3f76ff]" />}
                      </button>
                    );
                  })}

                  <div className="my-1.5 border-t border-[#e4e4e7]" />
                  <div className="px-2.5 py-1 text-[10.5px] font-semibold uppercase tracking-wide text-[#a1a1aa]">
                    切换项目文件夹
                  </div>
                  {projects.map((p) => (
                    <button
                      key={p.slug}
                      type="button"
                      onClick={() => {
                        setActiveSlug(p.slug);
                        setActiveBoard('tasks');
                        setSelectedTask(null);
                        setSwitcherOpen(false);
                      }}
                      className={`flex w-full items-center justify-between rounded-md px-2.5 py-1.5 text-left text-xs ${
                        p.slug === activeSlug
                          ? 'bg-[#f4f4f5] font-semibold text-[#18181b]'
                          : 'text-[#52525b] hover:bg-[#f4f4f5]'
                      }`}
                    >
                      <span className="truncate">{p.name}</span>
                      {p.slug === activeSlug && <Check className="h-3.5 w-3.5 text-[#3f76ff]" />}
                    </button>
                  ))}
                </div>
              )}
            </div>
          </div>

          {/* Right: Plane View Controls (Board/List + Group-by + Spotlight + New Project) */}
          <div className="flex items-center gap-2">
            {activeBoard === 'tasks' && (
              <>
                {/* Board vs List toggle */}
                <div className="inline-flex rounded-md border border-[#e4e4e7] bg-[#fafafa] p-0.5">
                  <button
                    type="button"
                    onClick={() => setLayoutMode('kanban')}
                    title="看板视图"
                    className={`rounded px-2 py-1 text-xs transition ${
                      layoutMode === 'kanban'
                        ? 'bg-white text-[#18181b] shadow-2xs'
                        : 'text-[#71717a] hover:text-[#18181b]'
                    }`}
                  >
                    <Kanban className="h-3.5 w-3.5" />
                  </button>
                  <button
                    type="button"
                    onClick={() => setLayoutMode('list')}
                    title="列表视图"
                    className={`rounded px-2 py-1 text-xs transition ${
                      layoutMode === 'list'
                        ? 'bg-white text-[#18181b] shadow-2xs'
                        : 'text-[#71717a] hover:text-[#18181b]'
                    }`}
                  >
                    <LayoutList className="h-3.5 w-3.5" />
                  </button>
                </div>

                {/* Group-by arrange switcher */}
                <div ref={arrangeRef} className="relative">
                  <button
                    type="button"
                    onClick={() => setArrangeOpen((v) => !v)}
                    className="inline-flex items-center gap-1.5 rounded-md border border-[#e4e4e7] bg-white px-2.5 py-1.5 text-xs font-medium text-[#3f3f46] hover:bg-[#f4f4f5]"
                  >
                    <SlidersHorizontal className="h-3.5 w-3.5 text-[#71717a]" />
                    <span>{currentArrangeMeta.label}</span>
                    <ChevronDown className="h-3 w-3 text-[#a1a1aa]" />
                  </button>

                  {arrangeOpen && (
                    <div className="absolute right-0 top-[calc(100%+6px)] w-[160px] rounded-lg border border-[#e4e4e7] bg-white p-1 shadow-xl">
                      {ARRANGE_OPTIONS.map((opt) => (
                        <button
                          key={opt.id}
                          type="button"
                          onClick={() => {
                            setArrangeMode(opt.id);
                            setArrangeOpen(false);
                          }}
                          className={`flex w-full items-center justify-between rounded-md px-2.5 py-1.5 text-xs ${
                            arrangeMode === opt.id
                              ? 'bg-[#eff4ff] font-medium text-[#2557d6]'
                              : 'text-[#3f3f46] hover:bg-[#f4f4f5]'
                          }`}
                        >
                          {opt.label}
                          {arrangeMode === opt.id && <Check className="h-3 w-3 text-[#3f76ff]" />}
                        </button>
                      ))}
                    </div>
                  )}
                </div>

                <button
                  type="button"
                  onClick={() => setSpotlightMe((v) => !v)}
                  className={`hidden items-center gap-1.5 rounded-md border px-2.5 py-1.5 text-xs font-medium transition sm:inline-flex ${
                    spotlightMe
                      ? 'border-[#3f76ff] bg-[#eff4ff] text-[#2557d6]'
                      : 'border-[#e4e4e7] bg-white text-[#52525b] hover:bg-[#f4f4f5]'
                  }`}
                >
                  <Eye className="h-3.5 w-3.5" />
                  仅看我的
                </button>
              </>
            )}

            <button
              type="button"
              onClick={() => setShowNewProject(true)}
              className="inline-flex items-center gap-1.5 rounded-md bg-[#3f76ff] px-3 py-1.5 text-xs font-medium text-white transition hover:bg-[#2d63eb]"
            >
              <Plus className="h-3.5 w-3.5" />
              新建项目
            </button>
          </div>
        </header>

        {/* Active Board Canvas */}
        <main className="relative flex-1 overflow-hidden">
          {snapshot ? (
            <>
              {activeBoard === 'chat' && (
                <MootChatBoard
                  slug={activeSlug}
                  snapshot={snapshot}
                  focusedEntityId={focusedChatEntity}
                  draftPrompt={draftPrompt}
                  messages={chatMessages}
                  streamingText={streamingText}
                  liveTools={liveTools}
                  busy={mootBusy}
                  onConsumeDraft={() => setDraftPrompt('')}
                  onUploaded={() => void refreshSnapshot(activeSlug)}
                  onSend={async (payload) => {
                    if (!activeSlug) return;
                    if (payload.text.trim() === '/reset') {
                      await studioApi.resetChat(activeSlug);
                      setChatMessages([]);
                      setStreamingText('');
                      setLiveTools([]);
                      toast.success('已开启新对话');
                      return;
                    }
                    const res = await studioApi.sendChat(activeSlug, {
                      ...payload,
                      activeBoard: 'chat',
                      focusedEntityId: focusedChatEntity || undefined,
                    });
                    if (res.queued) {
                      toast.info(
                        res.queueType === 'steer'
                          ? '已向 Moot 发送纠偏打断信号'
                          : 'Moot 正在完成上一条修改，你的指令已排入下一顺位'
                      );
                    }
                  }}
                />
              )}

              {activeBoard === 'tasks' && (
                <TaskWhiteboard
                  slug={activeSlug}
                  tasks={snapshot.tasks}
                  domains={snapshot.architecture.domains}
                  conflicts={snapshot.conflicts}
                  arrangeMode={arrangeMode}
                  layoutMode={layoutMode}
                  currentUserName={user.name}
                  spotlightMe={spotlightMe}
                  onSelectTask={(t) => setSelectedTask(t)}
                  onOpenMoot={(hint) => openMootWithPrompt(hint)}
                />
              )}

              {activeBoard === 'prd' && (
                <PrdBoard
                  slug={activeSlug}
                  prd={snapshot.prd}
                  domains={snapshot.architecture.domains}
                  tasks={snapshot.tasks}
                  focusAnchor={focusPrdAnchor}
                  onSelectTask={(t) => setSelectedTask(t)}
                  onJumpToDomain={(domainId) => {
                    setFocusDomainId(domainId);
                    setActiveBoard('architecture');
                  }}
                  onUploaded={() => void refreshSnapshot(activeSlug)}
                  onOpenMootForPrd={() =>
                    openMootWithPrompt(
                      '请研读当前最新的 PRD 文档，帮我梳理或更新系统领域架构图、内部子模块细节与无冲突工作项。'
                    )
                  }
                />
              )}

              {activeBoard === 'architecture' && (
                <ArchitectureBoard
                  architecture={snapshot.architecture}
                  tasks={snapshot.tasks}
                  conflicts={snapshot.conflicts}
                  focusDomainId={focusDomainId}
                  busy={mootBusy}
                  activeToolLabel={liveTools.find((t) => !t.done)?.label || null}
                  onSelectTask={(t) => setSelectedTask(t)}
                  onJumpToPrd={(anchor) => {
                    setFocusPrdAnchor(anchor);
                    setActiveBoard('prd');
                  }}
                  onJumpToContracts={() => {
                    setMailboxInitialTab('contracts');
                    setActiveBoard('mailbox');
                  }}
                  onAskMoot={(prompt, entityId) => openMootWithPrompt(prompt, entityId)}
                  onSendDebugPrompt={async (prompt, entityId) => {
                    if (!activeSlug) return;
                    const res = await studioApi.sendChat(activeSlug, {
                      text: prompt,
                      activeBoard: 'architecture',
                      focusedEntityId: entityId,
                    });
                    if (res.queued) {
                      toast.info('Moot 正在执行上一步，架构调试指令已排队');
                    } else {
                      toast.success('已交给 Moot 实时调试架构，完成后画布自动更新');
                    }
                  }}
                />
              )}

              {activeBoard === 'mailbox' && (
                <MailboxBoard
                  letters={snapshot.mailbox}
                  contracts={snapshot.contracts}
                  recentEvents={snapshot.recentEvents}
                  tasks={snapshot.tasks}
                  currentUserName={user.name}
                  initialTab={mailboxInitialTab}
                  onMarkRead={async (letterId) => {
                    await studioApi.markMailboxRead(activeSlug, letterId);
                    void refreshSnapshot(activeSlug);
                  }}
                  onSelectTask={(t) => setSelectedTask(t)}
                  onUndoLast={async () => {
                    try {
                      const res = await studioApi.undoLastMutation(activeSlug);
                      if (res.undone) {
                        toast.success(`已撤销：${res.undone.summary}`);
                        void refreshSnapshot(activeSlug);
                      }
                    } catch (err: any) {
                      toast.error(err?.message || '没有可撤销的记录');
                    }
                  }}
                  onAskMoot={(prompt) => openMootWithPrompt(prompt)}
                />
              )}
            </>
          ) : (
            <div className="flex h-full items-center justify-center text-sm text-[#71717a]">
              正在读取项目文件夹…
            </div>
          )}
        </main>

        {/* Plane Work Item Detail View */}
        <TaskMemoModal
          slug={activeSlug}
          task={selectedTask}
          allTasks={snapshot?.tasks || []}
          domains={snapshot?.architecture.domains || []}
          conflicts={snapshot?.conflicts || []}
          currentUserName={user.name}
          onClose={() => setSelectedTask(null)}
          onSelectTask={(t) => setSelectedTask(t)}
          onJumpToDomain={(domainId) => {
            setFocusDomainId(domainId);
            setActiveBoard('architecture');
          }}
          onJumpToPrd={(anchor) => {
            setFocusPrdAnchor(anchor || null);
            setActiveBoard('prd');
          }}
          onJumpToContracts={() => {
            setMailboxInitialTab('contracts');
            setActiveBoard('mailbox');
          }}
          onAskMoot={(prompt, tid) => openMootWithPrompt(prompt, tid)}
        />

        {/* Create New Project Wizard */}
        {showNewProject && (
          <NewProjectStudio
            members={members}
            onClose={() => setShowNewProject(false)}
            onCreated={(project, newSnapshot, autoTriggered) => {
              setShowNewProject(false);
              setProjects((prev) => [project, ...prev.filter((p) => p.slug !== project.slug)]);
              setActiveSlug(project.slug);
              setSnapshot(newSnapshot);
              setActiveBoard(autoTriggered ? 'chat' : 'tasks');
            }}
          />
        )}
      </div>
    </div>
  );
}
