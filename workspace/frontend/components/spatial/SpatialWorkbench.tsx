'use client';

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowLeft,
  ArrowRight,
  Blocks,
  Check,
  ChevronDown,
  ChevronRight,
  Eye,
  FileArchive,
  LayoutGrid,
  Lock,
  LogIn,
  LogOut,
  Maximize2,
  Plug,
  Plus,
  UserPlus,
  X,
} from 'lucide-react';
import { toast } from 'sonner';
import type {
  ActiveSpatialJob,
  BitbucketSyncData,
  BoardId,
  ProjectLockInfo,
  ProjectMeta,
  ProjectSnapshot,
  PublicUser,
  SpatialFlowNode,
  SpatialFocusContext,
  SpatialView,
} from '@/lib/moot-studio-types';
import { getStoredAuthToken, studioApi } from '@/lib/moot-studio-api';
import { buildMcpInstallPrompt, copyTextSafely } from '@/lib/copy-text';
import { StudioLoginScreen } from '../studio/StudioLoginScreen';
import { NewProjectStudio } from '../studio/NewProjectStudio';
import { SpatialFocusHome } from './SpatialFocusHome';
import { SpatialEntityGraph } from './SpatialEntityGraph';
import { SpatialTaskUniverse } from './SpatialTaskUniverse';
import { SpatialTaskFocus } from './SpatialTaskFocus';
import { SpatialArchitectureCanvas } from './SpatialArchitectureCanvas';
import { SpatialPrdSpace } from './SpatialPrdSpace';
import { SpatialMailboxSpace } from './SpatialMailboxSpace';
import { SpatialBitbucketSpace } from './SpatialBitbucketSpace';
import { SpatialEvalRunTheater } from './SpatialEvalRunTheater';
import { SpatialMoleculeSpace } from './SpatialMoleculeSpace';
import { SpatialMootDock, type SpatialAmbientNotice } from './SpatialMootDock';
import { InviteMembersPopover } from './InviteMembersPopover';
import { McpConnectPopover } from './McpConnectPopover';
import { GlobalConfigStudio } from '../admin/GlobalConfigStudio';

interface HistoryEntry {
  view: SpatialView;
  trail: SpatialView[];
}

const ROOT_ENTRY: HistoryEntry = {
  view: { kind: 'root' },
  trail: [{ kind: 'root' }],
};

function parseHashToHistoryEntry(rawHash: string): HistoryEntry | null {
  const cleaned = String(rawHash || '').replace(/^#/, '').trim();
  if (!cleaned) return null;
  const parts = cleaned.split('/').map((s) => decodeURIComponent(s)).filter(Boolean);
  const kind = parts[0];
  if (!kind || kind === 'root') return null;

  if (kind === 'bitbucket_eval') {
    const nodeId = parts[1] || 'node-bitbucket';
    const prId = parts[2] || 'latest';
    const runId = parts[3] || undefined;
    const view: SpatialView = { kind: 'bitbucket_eval', nodeId, prId, runId };
    return {
      view,
      trail: [{ kind: 'root' }, { kind: 'bitbucket', nodeId }, view],
    };
  }
  if (kind === 'bitbucket') {
    const nodeId = parts[1] || 'node-bitbucket';
    const view: SpatialView = { kind: 'bitbucket', nodeId };
    return { view, trail: [{ kind: 'root' }, view] };
  }
  if (kind === 'architecture') {
    const view: SpatialView = { kind: 'architecture' };
    return { view, trail: [{ kind: 'root' }, view] };
  }
  if (kind === 'domain' && parts[1]) {
    const view: SpatialView = { kind: 'domain', domainId: parts[1] };
    return { view, trail: [{ kind: 'root' }, { kind: 'architecture' }, view] };
  }
  if (kind === 'prd') {
    const view: SpatialView = { kind: 'prd', anchor: parts[1] };
    return { view, trail: [{ kind: 'root' }, view] };
  }
  if (kind === 'document' && parts[1]) {
    const view: SpatialView = { kind: 'document', nodeId: parts[1], anchor: parts[2] };
    return { view, trail: [{ kind: 'root' }, view] };
  }
  if (kind === 'tasks') {
    const view: SpatialView = { kind: 'tasks' };
    return { view, trail: [{ kind: 'root' }, view] };
  }
  if (kind === 'task' && parts[1]) {
    const view: SpatialView = { kind: 'task', taskId: parts[1] };
    return { view, trail: [{ kind: 'root' }, { kind: 'tasks' }, view] };
  }
  if (kind === 'mailbox') {
    const view: SpatialView = { kind: 'mailbox' };
    return { view, trail: [{ kind: 'root' }, view] };
  }
  if (kind === 'graph') {
    const view: SpatialView = { kind: 'graph' };
    return { view, trail: [{ kind: 'root' }, view] };
  }
  return null;
}

function buildUrlForSpatialView(slug: string, view: SpatialView): string {
  const pathname = typeof window !== 'undefined' ? window.location.pathname : '/';
  const query = slug ? `?project=${encodeURIComponent(slug)}` : '';
  if (view.kind === 'root') return `${pathname}${query}`;
  if (view.kind === 'bitbucket_eval') {
    const prSeg = view.prId && view.prId !== 'latest' ? `/${encodeURIComponent(view.prId)}` : '';
    const runSeg = prSeg && view.runId ? `/${encodeURIComponent(view.runId)}` : '';
    return `${pathname}${query}#bitbucket_eval/${encodeURIComponent(view.nodeId)}${prSeg}${runSeg}`;
  }
  const suffix =
    'taskId' in view
      ? `/${encodeURIComponent(view.taskId)}`
      : 'domainId' in view
      ? `/${encodeURIComponent(view.domainId)}`
      : 'nodeId' in view
      ? `/${encodeURIComponent(view.nodeId)}`
      : '';
  return `${pathname}${query}#${view.kind}${suffix}`;
}

export function SpatialWorkbench() {
  const [authChecked, setAuthChecked] = useState(false);
  const [user, setUser] = useState<PublicUser | null>(null);
  const [members, setMembers] = useState<PublicUser[]>([]);

  const [projects, setProjects] = useState<ProjectMeta[]>([]);
  const [activeSlug, setActiveSlug] = useState<string>('');
  const [snapshot, setSnapshot] = useState<ProjectSnapshot | null>(null);

  // Browser-Synced Spatial History Stack (Back & Forward via Trackpad Swipe, Mouse Side Buttons & Top-Left Arrows!)
  const [history, setHistory] = useState<HistoryEntry[]>([ROOT_ENTRY]);
  const [historyIndex, setHistoryIndex] = useState(0);
  const [navDirection, setNavDirection] = useState<'in' | 'out'>('in');
  const [fitSignal, setFitSignal] = useState(0);
  const [viewportModified, setViewportModified] = useState(false);

  const historyRef = useRef(history);
  const historyIndexRef = useRef(historyIndex);
  historyRef.current = history;
  historyIndexRef.current = historyIndex;

  // Lightweight selection within current spatial canvas (auto-binds bottom dock focus)
  const [selectedRootNode, setSelectedRootNode] = useState<SpatialFlowNode | null>(null);
  const [selectedTaskId, setSelectedTaskId] = useState<string | null>(null);
  const [selectedArchEntity, setSelectedArchEntity] = useState<{
    id: string;
    label: string;
    kind: 'domain' | 'component';
  } | null>(null);

  // Quiet floating menus
  const [projectMenuOpen, setProjectMenuOpen] = useState(false);
  const [avatarMenuOpen, setAvatarMenuOpen] = useState(false);
  const [inviteMenuOpen, setInviteMenuOpen] = useState(false);
  const [mcpMenuOpen, setMcpMenuOpen] = useState(false);
  const [mcpToken, setMcpToken] = useState<string | null>(null);
  const [mcpLoading, setMcpLoading] = useState(false);
  const [mcpJustCopied, setMcpJustCopied] = useState(false);
  const [activeLocks, setActiveLocks] = useState<ProjectLockInfo[]>([]);
  const [spotlightMe, setSpotlightMe] = useState(false);
  const [showNewProject, setShowNewProject] = useState(false);
  const [showLoginModal, setShowLoginModal] = useState(false);
  const [globalConfigMode, setGlobalConfigMode] = useState(false);
  const [draggingFile, setDraggingFile] = useState(false);

  // Ambient Background Jobs & Quiet Notice (Zero Chat UI!)
  const [activeJobs, setActiveJobs] = useState<ActiveSpatialJob[]>([]);
  const [updatedBoards, setUpdatedBoards] = useState<Set<BoardId>>(new Set());
  const [updatedEntityIds, setUpdatedEntityIds] = useState<Set<string>>(new Set());
  const [ambientNotice, setAmbientNotice] = useState<SpatialAmbientNotice | null>(null);
  const [layouting, setLayouting] = useState(false);

  const projectMenuRef = useRef<HTMLDivElement>(null);
  const avatarMenuRef = useRef<HTMLDivElement>(null);
  const inviteMenuRef = useRef<HTMLDivElement>(null);
  const mcpMenuRef = useRef<HTMLDivElement>(null);
  const preferredProjectSlugRef = useRef<string | null>(null);
  const initialDeepLinkRef = useRef<HistoryEntry | null>(null);
  const highlightTimers = useRef<number[]>([]);
  const noticeTimerRef = useRef<number | null>(null);
  const pushViewRef = useRef<(view: SpatialView) => void>(() => {});

  useEffect(() => {
    setViewportModified(false);
  }, [historyIndex, activeSlug]);

  // Unified startup effect: handle `?invite=...&project=...` BEFORE cleaning URL history state!
  useEffect(() => {
    let cancelled = false;
    const bootstrapAuth = async () => {
      if (typeof window !== 'undefined') {
        const params = new URLSearchParams(window.location.search);
        const inviteToken = params.get('invite')?.trim();
        const inviteProject = params.get('project')?.trim() || undefined;
        if (inviteProject) {
          preferredProjectSlugRef.current = inviteProject;
        }
        const parsedHash = parseHashToHistoryEntry(window.location.hash);
        if (parsedHash) {
          initialDeepLinkRef.current = parsedHash;
        }

        if (inviteToken) {
          try {
            const res = await studioApi.inviteLogin(inviteToken, inviteProject);
            if (cancelled) return;
            const targetSlug = res.projectSlug || inviteProject || null;
            if (targetSlug) {
              preferredProjectSlugRef.current = targetSlug;
            }
            setUser(res.user);
            setMcpToken(null);
            window.history.replaceState(
              { mootSpatialIndex: 0 },
              '',
              `${window.location.pathname}${window.location.hash || ''}`
            );
            toast.success(`欢迎加入，已以 ${res.user.name} 身份进入工作台`);
            setAuthChecked(true);
            return;
          } catch (err: any) {
            if (cancelled) return;
            window.history.replaceState(
              { mootSpatialIndex: 0 },
              '',
              `${window.location.pathname}${window.location.hash || ''}`
            );
            toast.error(err?.message || '专属邀请链接无效或已重置');
          }
        } else if (typeof window.history.state?.mootSpatialIndex !== 'number') {
          window.history.replaceState(
            { mootSpatialIndex: 0 },
            '',
            `${window.location.pathname}${window.location.search}${window.location.hash}`
          );
        }
      }

      try {
        const res = await studioApi.me();
        if (!cancelled) setUser(res.user);
      } catch {
        if (!cancelled) setUser(null);
      } finally {
        if (!cancelled) setAuthChecked(true);
      }
    };

    void bootstrapAuth();
    return () => {
      cancelled = true;
    };
  }, []);

  const refreshProjects = useCallback(async (preferredSlug?: string) => {
    const [projRes, memRes] = await Promise.all([
      studioApi.listProjects(),
      studioApi.listMembers(),
    ]);
    setProjects(projRes.projects);
    setMembers(memRes.members);
    const chosen = preferredSlug || preferredProjectSlugRef.current || undefined;
    if (chosen && projRes.projects.some((p) => p.slug === chosen)) {
      preferredProjectSlugRef.current = null;
      setActiveSlug(chosen);
    } else if (projRes.projects.length > 0) {
      const preferredDefault =
        projRes.projects.find((p) => p.slug === 'fx-agent') ||
        projRes.projects.find((p) => p.slug !== 'spark-order-hub') ||
        projRes.projects[0];
      setActiveSlug((prev) => prev || preferredDefault.slug);
    }
  }, []);

  useEffect(() => {
    if (!authChecked) return;
    void refreshProjects();
  }, [authChecked, user, refreshProjects]);

  const refreshSnapshot = useCallback(async (slug: string) => {
    if (!slug) return;
    try {
      const res = await studioApi.getSnapshot(slug);
      setSnapshot(res.snapshot);
      if (Array.isArray(res.snapshot.activeLocks)) {
        setActiveLocks(res.snapshot.activeLocks);
      }
    } catch (err: any) {
      toast.error(err?.message || '加载项目文件失败');
    }
  }, []);

  const refreshActiveJobs = useCallback(async (slug: string) => {
    if (!slug) return;
    try {
      const res = await studioApi.listActiveJobs(slug);
      setActiveJobs(res.jobs || []);
    } catch {
      // ignore
    }
  }, []);

  const clearSelections = useCallback(() => {
    setSelectedRootNode(null);
    setSelectedTaskId(null);
    setSelectedArchEntity(null);
  }, []);

  useEffect(() => {
    if (!authChecked || !activeSlug) return;
    const deepLink = initialDeepLinkRef.current;
    if (deepLink) {
      initialDeepLinkRef.current = null;
      setHistory([deepLink]);
      setHistoryIndex(0);
      if (typeof window !== 'undefined') {
        window.history.replaceState(
          { mootSpatialIndex: 0 },
          '',
          buildUrlForSpatialView(activeSlug, deepLink.view)
        );
      }
    } else {
      setHistory([ROOT_ENTRY]);
      setHistoryIndex(0);
      if (typeof window !== 'undefined') {
        window.history.replaceState(
          { mootSpatialIndex: 0 },
          '',
          buildUrlForSpatialView(activeSlug, { kind: 'root' })
        );
      }
    }
    clearSelections();
    void refreshSnapshot(activeSlug);
    void refreshActiveJobs(activeSlug);
  }, [authChecked, activeSlug, refreshSnapshot, refreshActiveJobs, clearSelections]);

  const flashHighlight = useCallback((boards: BoardId[], entityIds: string[]) => {
    if (boards.length > 0) {
      setUpdatedBoards((prev) => new Set([...prev, ...boards]));
    }
    if (entityIds.length > 0) {
      setUpdatedEntityIds((prev) => new Set([...prev, ...entityIds]));
    }
    const timer = window.setTimeout(() => {
      if (boards.length > 0) {
        setUpdatedBoards((prev) => {
          const next = new Set(prev);
          for (const b of boards) next.delete(b);
          return next;
        });
      }
      if (entityIds.length > 0) {
        setUpdatedEntityIds((prev) => {
          const next = new Set(prev);
          for (const id of entityIds) next.delete(id);
          return next;
        });
      }
    }, 3600);
    highlightTimers.current.push(timer);
  }, []);

  const showAmbientNotice = useCallback(
    (input: string | SpatialAmbientNotice, durationMs = 3400) => {
      const next: SpatialAmbientNotice =
        typeof input === 'string' ? { message: input } : input;
      setAmbientNotice(next);
      if (noticeTimerRef.current) window.clearTimeout(noticeTimerRef.current);
      noticeTimerRef.current = window.setTimeout(() => {
        setAmbientNotice(null);
      }, durationMs);
    },
    []
  );

  useEffect(() => {
    return () => {
      for (const t of highlightTimers.current) window.clearTimeout(t);
      if (noticeTimerRef.current) window.clearTimeout(noticeTimerRef.current);
    };
  }, []);

  const { workingBoards, workingEntityIds } = useMemo(() => {
    const boards = new Set<BoardId>();
    const entities = new Set<string>();
    for (const job of activeJobs) {
      for (const b of job.boards) boards.add(b);
      for (const id of job.entityIds) entities.add(id);
    }
    return { workingBoards: boards, workingEntityIds: entities };
  }, [activeJobs]);

  // SSE Real-time stream: zero chat bubbles — drives component rings, live updates & quiet notices (works in public guest view too)
  useEffect(() => {
    if (!authChecked || !activeSlug) return;
    const storedToken = getStoredAuthToken();
    const sseUrl = `/v1/events/stream?slug=${encodeURIComponent(activeSlug)}${
      storedToken ? `&token=${encodeURIComponent(storedToken)}` : ''
    }`;
    const es = new EventSource(sseUrl, {
      withCredentials: true,
    });

    es.addEventListener('spatial_job_started', (ev) => {
      try {
        const data = JSON.parse((ev as MessageEvent).data);
        if (data.slug !== activeSlug) return;
        if (Array.isArray(data.activeJobs)) setActiveJobs(data.activeJobs);
      } catch {
        // ignore
      }
    });

    es.addEventListener('spatial_job_updated', (ev) => {
      try {
        const data = JSON.parse((ev as MessageEvent).data);
        if (data.slug !== activeSlug) return;
        if (Array.isArray(data.activeJobs)) setActiveJobs(data.activeJobs);
      } catch {
        // ignore
      }
    });

    es.addEventListener('spatial_job_finished', (ev) => {
      try {
        const data = JSON.parse((ev as MessageEvent).data);
        if (data.slug !== activeSlug) return;
        if (Array.isArray(data.activeJobs)) setActiveJobs(data.activeJobs);
        const boards: BoardId[] = Array.isArray(data.mutatedBoards) ? data.mutatedBoards : [];
        const entityIds: string[] = Array.isArray(data.mutatedEntityIds)
          ? data.mutatedEntityIds
          : [];
        if (boards.length || entityIds.length) {
          flashHighlight(boards, entityIds);
        }
        void refreshSnapshot(activeSlug);
      } catch {
        void refreshSnapshot(activeSlug);
      }
    });

    es.addEventListener('spatial_notice', (ev) => {
      try {
        const data = JSON.parse((ev as MessageEvent).data);
        if (data.slug !== activeSlug || !data.message) return;
        if (data.highlightNodeId) {
          flashHighlight(['topology'], [String(data.highlightNodeId)]);
        }
        const actionView = data.actionView as SpatialView | undefined;
        const durationMs =
          typeof data.durationMs === 'number' && data.durationMs >= 1500
            ? data.durationMs
            : 3400;
        showAmbientNotice(
          {
            message: String(data.message),
            actionLabel: data.actionLabel ? String(data.actionLabel) : undefined,
            onAction: actionView ? () => pushViewRef.current(actionView) : undefined,
          },
          durationMs
        );
      } catch {
        // ignore
      }
    });

    es.addEventListener('board_mutated', (ev) => {
      try {
        const data = JSON.parse((ev as MessageEvent).data);
        if (data.slug !== activeSlug) return;
        const boards: BoardId[] = Array.isArray(data.boards) ? data.boards : [];
        const entityIds: string[] = Array.isArray(data.entityIds) ? data.entityIds : [];
        flashHighlight(boards, entityIds);
        void refreshSnapshot(activeSlug);
      } catch {
        void refreshSnapshot(activeSlug);
      }
    });

    es.addEventListener('mailbox_delivered', (ev) => {
      try {
        const data = JSON.parse((ev as MessageEvent).data);
        if (data.slug === activeSlug) {
          flashHighlight(['mailbox'], ['mailbox']);
          void refreshSnapshot(activeSlug);
        }
      } catch {
        // ignore
      }
    });

    es.addEventListener('project_created', () => void refreshProjects());

    es.addEventListener('locks_changed', (ev) => {
      try {
        const data = JSON.parse((ev as MessageEvent).data);
        if (data.slug === activeSlug && Array.isArray(data.locks)) {
          setActiveLocks(data.locks);
        }
      } catch {
        // ignore
      }
    });

    es.addEventListener('moot_notification', (ev) => {
      try {
        const data = JSON.parse((ev as MessageEvent).data);
        const notif = data?.notification;
        if (!notif || data.slug !== activeSlug) return;
        // Skip echoing back a toast for notifications triggered directly by the same user's own web action
        if (user?.name && notif.actor === user.name && notif.kind === 'task_status_changed') {
          return;
        }
        const action =
          notif.kind === 'pr_eval_completed' && notif.payload?.prId
            ? {
                label: '查看 DAG',
                onClick: () =>
                  pushViewRef.current({
                    kind: 'bitbucket_eval',
                    nodeId: String(notif.payload.nodeId || 'node-bitbucket'),
                    prId: String(notif.payload.prId),
                    runId: notif.payload.runId ? String(notif.payload.runId) : undefined,
                  }),
              }
            : notif.payload?.taskId
            ? {
                label: '查看任务',
                onClick: () => pushViewRef.current({ kind: 'task', taskId: String(notif.payload.taskId) }),
              }
            : notif.kind === 'mailbox_letter'
            ? {
                label: '打开信箱',
                onClick: () => pushViewRef.current({ kind: 'mailbox' }),
              }
            : undefined;

        if (notif.severity === 'warning' || notif.severity === 'error') {
          toast.warning(notif.title, { description: notif.summary, action });
        } else if (notif.kind === 'pr_eval_completed' || notif.kind === 'task_unblocked') {
          toast.success(notif.title, { description: notif.summary, action });
        } else {
          toast.info(notif.title, { description: notif.summary, action });
        }

        if (
          typeof document !== 'undefined' &&
          document.hidden &&
          typeof window !== 'undefined' &&
          'Notification' in window &&
          window.Notification.permission === 'granted'
        ) {
          new window.Notification(notif.title, { body: notif.summary });
        }
      } catch {
        // ignore
      }
    });

    return () => es.close();
  }, [authChecked, user, activeSlug, refreshSnapshot, refreshProjects, flashHighlight, showAmbientNotice]);

  // --- Browser-Native Spatial Back / Forward Navigation ---
  const currentEntry = history[historyIndex] || ROOT_ENTRY;
  const currentView = currentEntry.view;
  const navTrail = currentEntry.trail;
  const canGoBack = historyIndex > 0;
  const canGoForward = historyIndex < history.length - 1;

  const pushView = useCallback(
    (view: SpatialView, opts?: { resetTrail?: boolean }) => {
      const curIdx = historyIndexRef.current;
      const curList = historyRef.current;
      const cur = curList[curIdx] || ROOT_ENTRY;
      if (JSON.stringify(cur.view) === JSON.stringify(view)) return;

      clearSelections();
      setNavDirection('in');

      // Update logical hierarchy trail cleanly
      const existingTrailIdx = cur.trail.findIndex(
        (v) => JSON.stringify(v) === JSON.stringify(view)
      );
      const nextTrail =
        view.kind === 'root'
          ? [{ kind: 'root' as const }]
          : opts?.resetTrail
          ? [{ kind: 'root' as const }, view]
          : existingTrailIdx >= 0
          ? cur.trail.slice(0, existingTrailIdx + 1)
          : [...cur.trail, view];

      const nextEntry: HistoryEntry = { view, trail: nextTrail };
      const truncated = curList.slice(0, curIdx + 1);
      const nextHistory = [...truncated, nextEntry];
      const nextIdx = nextHistory.length - 1;

      setHistory(nextHistory);
      setHistoryIndex(nextIdx);

      if (typeof window !== 'undefined') {
        window.history.pushState(
          { mootSpatialIndex: nextIdx },
          '',
          buildUrlForSpatialView(activeSlug, view)
        );
      }
    },
    [activeSlug, clearSelections]
  );
  pushViewRef.current = pushView;

  const goBack = useCallback(() => {
    if (historyIndexRef.current <= 0) return;
    if (typeof window !== 'undefined') {
      window.history.back();
    } else {
      clearSelections();
      setNavDirection('out');
      setHistoryIndex((i) => Math.max(0, i - 1));
    }
  }, [clearSelections]);

  const goForward = useCallback(() => {
    if (historyIndexRef.current >= historyRef.current.length - 1) return;
    if (typeof window !== 'undefined') {
      window.history.forward();
    } else {
      clearSelections();
      setNavDirection('in');
      setHistoryIndex((i) => Math.min(historyRef.current.length - 1, i + 1));
    }
  }, [clearSelections]);

  const jumpToTrailIndex = useCallback(
    (trailIdx: number) => {
      const target = currentEntry.trail[trailIdx];
      if (!target) return;
      pushView(target);
    },
    [currentEntry.trail, pushView]
  );

  // Listen to native browser popstate (trackpad 2-finger left/right swipe + mouse side buttons + browser arrows!)
  useEffect(() => {
    const onPopState = (ev: PopStateEvent) => {
      const targetIdx =
        typeof ev.state?.mootSpatialIndex === 'number' ? ev.state.mootSpatialIndex : 0;
      const clamped = Math.max(0, Math.min(historyRef.current.length - 1, targetIdx));
      clearSelections();
      setNavDirection(clamped < historyIndexRef.current ? 'out' : 'in');
      setHistoryIndex(clamped);
    };
    window.addEventListener('popstate', onPopState);
    return () => window.removeEventListener('popstate', onPopState);
  }, [clearSelections]);

  // Keyboard shortcuts: Esc / Alt+Left / Alt+Right / Cmd+[ / Cmd+]
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        if (projectMenuOpen || avatarMenuOpen || inviteMenuOpen || mcpMenuOpen) {
          setProjectMenuOpen(false);
          setAvatarMenuOpen(false);
          setInviteMenuOpen(false);
          setMcpMenuOpen(false);
          return;
        }
        const tag = (document.activeElement?.tagName || '').toLowerCase();
        if (tag === 'input' || tag === 'textarea') return;
        if (historyIndexRef.current > 0) goBack();
        return;
      }

      if ((e.altKey && e.key === 'ArrowLeft') || ((e.metaKey || e.ctrlKey) && e.key === '[')) {
        if (historyIndexRef.current > 0) {
          e.preventDefault();
          goBack();
        }
      } else if (
        (e.altKey && e.key === 'ArrowRight') ||
        ((e.metaKey || e.ctrlKey) && e.key === ']')
      ) {
        if (historyIndexRef.current < historyRef.current.length - 1) {
          e.preventDefault();
          goForward();
        }
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [goBack, goForward, projectMenuOpen, avatarMenuOpen, inviteMenuOpen, mcpMenuOpen]);

  useEffect(() => {
    const onClick = (e: MouseEvent) => {
      const target = e.target as Node;
      if (projectMenuRef.current && !projectMenuRef.current.contains(target)) {
        setProjectMenuOpen(false);
      }
      if (avatarMenuRef.current && !avatarMenuRef.current.contains(target)) {
        setAvatarMenuOpen(false);
      }
      if (inviteMenuRef.current && !inviteMenuRef.current.contains(target)) {
        setInviteMenuOpen(false);
      }
      if (mcpMenuRef.current && !mcpMenuRef.current.contains(target)) {
        setMcpMenuOpen(false);
      }
    };
    document.addEventListener('mousedown', onClick);
    return () => document.removeEventListener('mousedown', onClick);
  }, []);

  const labelForView = useCallback(
    (v: SpatialView): string => {
      switch (v.kind) {
        case 'root':
          return snapshot?.meta.name || '今日';
        case 'graph':
          return '底层关系网';
        case 'prd':
          return 'PRD 需求文档';
        case 'document': {
          const node =
            snapshot?.topology?.nodes.find((n) => n.id === v.nodeId) ||
            snapshot?.topology?.childNodes?.find((n) => n.id === v.nodeId);
          return node?.title || v.nodeId;
        }
        case 'architecture':
          return '系统架构设计';
        case 'domain':
          return (
            snapshot?.architecture.domains.find((d) => d.id === v.domainId)?.name || v.domainId
          );
        case 'tasks':
          return '悬浮任务空间';
        case 'task': {
          const t = snapshot?.tasks.find((item) => item.id === v.taskId);
          return t ? t.id : v.taskId;
        }
        case 'mailbox':
          return '契约与信箱';
        case 'bitbucket': {
          const node = snapshot?.topology?.nodes.find((n) => n.id === v.nodeId);
          return node?.title || 'Bitbucket';
        }
        case 'bitbucket_eval':
          return v.prId && v.prId !== 'latest' ? `PR #${v.prId} 自动化评测` : 'PR 自动化评测';
        case 'molecule': {
          const node =
            snapshot?.topology?.nodes.find((n) => n.id === v.nodeId) ||
            snapshot?.topology?.childNodes?.find((n) => n.id === v.nodeId);
          return node?.title || v.nodeId;
        }
        case 'molecule_item': {
          const item = snapshot?.nodeData?.[v.nodeId]?.items?.find((i) => i.id === v.itemId);
          return item?.id || v.itemId;
        }
      }
    },
    [snapshot]
  );

  const allDagNodes = useMemo(
    () => [
      ...(snapshot?.topology?.nodes || []),
      ...(snapshot?.topology?.childNodes || []),
    ],
    [snapshot?.topology?.nodes, snapshot?.topology?.childNodes]
  );

  // Auto-computed ground-truth canvas & focus context for the persistent bottom-center command bar
  const focusContext: SpatialFocusContext = useMemo(() => {
    const breadcrumb = navTrail.map((v) => labelForView(v));

    if (currentView.kind === 'root') {
      if (selectedRootNode) {
        const knownBuiltin = [
          'prd',
          'document',
          'architecture',
          'tasks',
          'mailbox',
          'bitbucket',
        ].includes(selectedRootNode.type);
        return {
          canvasKind: 'root',
          canvasTitle: `产研全景画布 · ${snapshot?.meta.name || ''}`.trim(),
          canvasDepth: 0,
          scopeType: knownBuiltin
            ? (selectedRootNode.type as SpatialFocusContext['scopeType'])
            : 'molecule',
          scopeId: selectedRootNode.id,
          scopeLabel: selectedRootNode.title,
          breadcrumb: [...breadcrumb, selectedRootNode.title],
          visibleItemIds: (snapshot?.topology?.nodes || []).map((n) => n.id),
        };
      }
      return {
        canvasKind: 'root',
        canvasTitle: `今日工作台 · ${snapshot?.meta.name || ''}`.trim(),
        canvasDepth: 0,
        scopeType: 'root',
        scopeLabel: `今日工作台 · ${snapshot?.meta.name || ''}`.trim(),
        breadcrumb,
        visibleItemIds: (snapshot?.topology?.nodes || []).map((n) => n.id),
      };
    }

    if (currentView.kind === 'graph') {
      return {
        canvasKind: 'graph',
        canvasTitle: `底层关系网 · ${snapshot?.meta.name || ''}`.trim(),
        canvasDepth: 1,
        scopeType: 'graph',
        scopeLabel: `底层关系网 · ${snapshot?.meta.name || ''}`.trim(),
        breadcrumb,
      };
    }

    if (currentView.kind === 'document') {
      const node = allDagNodes.find((n) => n.id === currentView.nodeId);
      return {
        canvasKind: 'document',
        canvasNodeId: currentView.nodeId,
        canvasTitle: node?.title || currentView.nodeId,
        canvasDepth: node?.parentNodeId ? 2 : 1,
        scopeType: 'document',
        scopeId: currentView.nodeId,
        scopeLabel: node?.title || currentView.nodeId,
        breadcrumb,
      };
    }

    if (currentView.kind === 'molecule') {
      const node = allDagNodes.find((n) => n.id === currentView.nodeId);
      const recs = snapshot?.nodeRecords?.[currentView.nodeId] || [];
      const depth = node?.parentNodeId ? 2 : 1;
      return {
        canvasKind: 'molecule',
        canvasNodeId: currentView.nodeId,
        canvasTitle: node?.title || currentView.nodeId,
        canvasDepth: depth,
        scopeType: 'molecule',
        scopeId: currentView.nodeId,
        scopeLabel: node?.title || currentView.nodeId,
        breadcrumb,
        visibleItemIds: recs.map((r) => r.id),
      };
    }

    if (currentView.kind === 'molecule_item') {
      const node = allDagNodes.find((n) => n.id === currentView.nodeId);
      const item = snapshot?.nodeData?.[currentView.nodeId]?.items?.find(
        (i) => i.id === currentView.itemId
      );
      return {
        canvasKind: 'molecule_item',
        canvasNodeId: currentView.nodeId,
        canvasTitle: node?.title || currentView.nodeId,
        canvasDepth: 2,
        scopeType: 'molecule_item',
        scopeId: currentView.itemId,
        scopeLabel: item ? `${item.id} ${item.title}` : currentView.itemId,
        breadcrumb,
      };
    }

    if (currentView.kind === 'bitbucket') {
      const node = allDagNodes.find((n) => n.id === currentView.nodeId);
      return {
        canvasKind: 'bitbucket',
        canvasNodeId: currentView.nodeId,
        canvasTitle: node?.title || 'Bitbucket 代码仓库',
        canvasDepth: 1,
        scopeType: 'bitbucket',
        scopeId: currentView.nodeId,
        scopeLabel: node?.title || 'Bitbucket 代码仓库',
        breadcrumb,
      };
    }

    if (currentView.kind === 'bitbucket_eval') {
      return {
        canvasKind: 'bitbucket_eval',
        canvasNodeId: currentView.nodeId,
        canvasTitle: `PR #${currentView.prId} 自动化评测`,
        canvasDepth: 2,
        scopeType: 'bitbucket',
        scopeId: currentView.nodeId,
        scopeLabel: `PR #${currentView.prId} 自动化评测`,
        breadcrumb,
      };
    }

    if (currentView.kind === 'task') {
      const t = snapshot?.tasks.find((item) => item.id === currentView.taskId);
      return {
        canvasKind: 'task',
        canvasNodeId: 'node-tasks',
        canvasTitle: t ? `${t.id} ${t.handwritten_summary}` : currentView.taskId,
        canvasDepth: 2,
        scopeType: 'task',
        scopeId: currentView.taskId,
        scopeLabel: t ? `${t.id} ${t.handwritten_summary}` : currentView.taskId,
        breadcrumb,
      };
    }

    if (currentView.kind === 'tasks') {
      const tasksNode = allDagNodes.find((n) => n.type === 'tasks');
      const canvasNodeId = tasksNode?.id || 'node-tasks';
      const canvasTitle = tasksNode?.title || '悬浮任务空间';
      const visibleTaskIds = (snapshot?.tasks || []).map((t) => t.id);
      if (selectedTaskId) {
        const t = snapshot?.tasks.find((item) => item.id === selectedTaskId);
        return {
          canvasKind: 'tasks',
          canvasNodeId,
          canvasTitle,
          canvasDepth: 1,
          scopeType: 'task',
          scopeId: selectedTaskId,
          scopeLabel: t ? `${t.id} ${t.handwritten_summary}` : selectedTaskId,
          breadcrumb: [...breadcrumb, selectedTaskId],
          visibleItemIds: visibleTaskIds,
        };
      }
      return {
        canvasKind: 'tasks',
        canvasNodeId,
        canvasTitle,
        canvasDepth: 1,
        scopeType: 'tasks',
        scopeId: canvasNodeId,
        scopeLabel: canvasTitle,
        breadcrumb,
        visibleItemIds: visibleTaskIds,
      };
    }

    if (currentView.kind === 'domain') {
      const dom = snapshot?.architecture.domains.find((d) => d.id === currentView.domainId);
      if (selectedArchEntity && selectedArchEntity.kind === 'component') {
        return {
          canvasKind: 'domain',
          canvasNodeId: 'node-architecture',
          canvasTitle: dom?.name || currentView.domainId,
          canvasDepth: 2,
          scopeType: 'component',
          scopeId: selectedArchEntity.id,
          scopeLabel: `${selectedArchEntity.label} (${dom?.name || currentView.domainId})`,
          breadcrumb: [...breadcrumb, selectedArchEntity.label],
          visibleItemIds: (dom?.components || []).map((c) => c.id),
        };
      }
      return {
        canvasKind: 'domain',
        canvasNodeId: 'node-architecture',
        canvasTitle: dom?.name || currentView.domainId,
        canvasDepth: 2,
        scopeType: 'domain',
        scopeId: currentView.domainId,
        scopeLabel: dom?.name || currentView.domainId,
        breadcrumb,
        visibleItemIds: (dom?.components || []).map((c) => c.id),
      };
    }

    if (currentView.kind === 'architecture') {
      const domainIds = (snapshot?.architecture.domains || []).map((d) => d.id);
      if (selectedArchEntity && selectedArchEntity.kind === 'domain') {
        return {
          canvasKind: 'architecture',
          canvasNodeId: 'node-architecture',
          canvasTitle: '系统领域架构',
          canvasDepth: 1,
          scopeType: 'domain',
          scopeId: selectedArchEntity.id,
          scopeLabel: selectedArchEntity.label,
          breadcrumb: [...breadcrumb, selectedArchEntity.label],
          visibleItemIds: domainIds,
        };
      }
      return {
        canvasKind: 'architecture',
        canvasNodeId: 'node-architecture',
        canvasTitle: '系统领域架构',
        canvasDepth: 1,
        scopeType: 'architecture',
        scopeId: 'node-architecture',
        scopeLabel: '系统领域架构',
        breadcrumb,
        visibleItemIds: domainIds,
      };
    }

    if (currentView.kind === 'prd') {
      return {
        canvasKind: 'prd',
        canvasNodeId: 'node-prd',
        canvasTitle: 'PRD 需求文档',
        canvasDepth: 1,
        scopeType: 'prd',
        scopeId: 'node-prd',
        scopeLabel: 'PRD 需求文档',
        breadcrumb,
      };
    }

    return {
      canvasKind: 'mailbox',
      canvasNodeId: 'node-mailbox',
      canvasTitle: '公共契约与信箱',
      canvasDepth: 1,
      scopeType: 'mailbox',
      scopeId: 'node-mailbox',
      scopeLabel: '公共契约与信箱',
      breadcrumb,
    };
  }, [
    navTrail,
    currentView,
    selectedRootNode,
    selectedTaskId,
    selectedArchEntity,
    snapshot,
    allDagNodes,
    labelForView,
  ]);

  const dispatchToMoot = useCallback(
    async (payload: { text: string }) => {
      if (!activeSlug) return;
      if (payload.text.trim() === '/reset') {
        await studioApi.resetChat(activeSlug);
        setActiveJobs([]);
        return;
      }

      const activeBoard: BoardId =
        focusContext.scopeType === 'prd'
          ? 'prd'
          : focusContext.scopeType === 'document' ||
            focusContext.scopeType === 'bitbucket' ||
            focusContext.scopeType === 'molecule' ||
            focusContext.scopeType === 'molecule_item' ||
            focusContext.scopeType === 'root' ||
            focusContext.scopeType === 'graph'
          ? 'topology'
          : focusContext.scopeType === 'architecture' ||
            focusContext.scopeType === 'domain' ||
            focusContext.scopeType === 'component'
          ? 'architecture'
          : focusContext.scopeType === 'mailbox'
          ? 'mailbox'
          : 'tasks';

      const res = await studioApi.sendChat(activeSlug, {
        text: payload.text,
        activeBoard,
        focusedEntityId: focusContext.scopeId,
        focusContext,
      });

      if (Array.isArray(res.activeJobs)) {
        setActiveJobs(res.activeJobs);
      }
    },
    [activeSlug, focusContext]
  );

  const handleCanvasDropFiles = useCallback(
    async (
      files: File[],
      opts?: {
        parentNodeId?: string | null;
        scope?: string;
        dropX?: number;
        dropY?: number;
      }
    ) => {
      if (!activeSlug || files.length === 0) return;
      for (let i = 0; i < files.length; i++) {
        const file = files[i];
        const offset = i * 44;
        const dropX = typeof opts?.dropX === 'number' ? opts.dropX + offset : undefined;
        const dropY = typeof opts?.dropY === 'number' ? opts.dropY + offset : undefined;
        const toastId = toast.loading(`正在落库「${file.name}」并生成文档节点…`);
        try {
          const res = await studioApi.dropCanvasFile(activeSlug, file, {
            parentNodeId: opts?.parentNodeId ?? null,
            scope: opts?.scope || 'root',
            dropX,
            dropY,
          });
          // Optimistically insert the new node & document summary immediately so it appears with its glow ring at once
          setSnapshot((prev) => {
            if (!prev) return prev;
            const isRootNode = !res.node.parentNodeId;
            const nextNodes = isRootNode
              ? [...prev.topology.nodes.filter((n) => n.id !== res.node.id), res.node]
              : prev.topology.nodes;
            const nextChildNodes = !isRootNode
              ? [
                  ...(prev.topology.childNodes || []).filter((n) => n.id !== res.node.id),
                  res.node,
                ]
              : prev.topology.childNodes || [];
            const nextDocSummaries = res.document
              ? { ...(prev.documentSummaries || {}), [res.node.id]: res.document }
              : prev.documentSummaries;
            return {
              ...prev,
              topology: {
                ...prev.topology,
                nodes: nextNodes,
                childNodes: nextChildNodes,
              },
              documentSummaries: nextDocSummaries,
            };
          });
          if (res.job) {
            setActiveJobs((prev) => [
              ...prev.filter((j) => j.jobId !== res.job!.jobId),
              res.job!,
            ]);
          }
          toast.success(`已生成文档节点「${res.node.title}」，Moot 正在理解并更新全局 DAG`, {
            id: toastId,
          });
          showAmbientNotice(`文档「${res.node.title}」已入库，Moot 正在理解内容并关联全局 DAG…`);
          void refreshSnapshot(activeSlug);
        } catch (err: any) {
          toast.error(err?.message || `拖入 ${file.name} 失败`, { id: toastId });
        }
      }
    },
    [activeSlug, refreshSnapshot, showAmbientNotice]
  );

  const handleMoveRootNode = useCallback(
    async (nodeId: string, position: { x: number; y: number }) => {
      if (!activeSlug) return;
      setSnapshot((prev) => {
        if (!prev) return prev;
        return {
          ...prev,
          topology: {
            ...prev.topology,
            nodes: prev.topology.nodes.map((n) =>
              n.id === nodeId ? { ...n, position } : n
            ),
          },
        };
      });
      try {
        await studioApi.patchCanvasNode(activeSlug, nodeId, { position });
      } catch {
        void refreshSnapshot(activeSlug);
      }
    },
    [activeSlug, refreshSnapshot]
  );

  const handleAutoLayout = useCallback(async () => {
    if (!activeSlug || layouting) return;
    const parentNodeId =
      currentView.kind === 'root'
        ? null
        : currentView.kind === 'architecture'
        ? 'node-architecture'
        : currentView.kind === 'domain'
        ? currentView.domainId
        : currentView.kind === 'molecule'
        ? currentView.nodeId
        : null;
    setLayouting(true);
    try {
      const res = await studioApi.autoLayoutCanvas(activeSlug, { parentNodeId, force: true });
      await refreshSnapshot(activeSlug);
      setFitSignal((n) => n + 1);
      setViewportModified(false);
      showAmbientNotice(`已自动整理画布布局（${res.updatedCount} 个节点）`, 2200);
    } catch (err: any) {
      toast.error(err?.message || '整理布局失败');
    } finally {
      setLayouting(false);
    }
  }, [activeSlug, currentView, layouting, refreshSnapshot, showAmbientNotice]);

  const copyMcpPromptWithToken = useCallback(
    async (token: string, silentSuccess = false) => {
      if (!user || !token) return false;
      const origin = typeof window !== 'undefined' ? window.location.origin : '';
      const prompt = buildMcpInstallPrompt({
        origin,
        userName: user.name,
        userRole: user.role,
        mcpToken: token,
      });
      const copied = await copyTextSafely(prompt);
      setMcpJustCopied(copied);
      if (copied && !silentSuccess) {
        toast.success('已复制本地 AI 全局安装引导词，直接粘贴给你的 AI 即可');
      }
      return copied;
    },
    [user]
  );

  const handleToggleMcpMenu = useCallback(async () => {
    if (!user) return;
    if (mcpMenuOpen) {
      setMcpMenuOpen(false);
      return;
    }
    setInviteMenuOpen(false);
    setAvatarMenuOpen(false);
    setProjectMenuOpen(false);
    setMcpMenuOpen(true);

    if (mcpToken) {
      await copyMcpPromptWithToken(mcpToken, false);
      return;
    }

    setMcpLoading(true);
    try {
      const cfg = await studioApi.getMcpConfig();
      setMcpToken(cfg.mcpToken);
      await copyMcpPromptWithToken(cfg.mcpToken, false);
    } catch (err: any) {
      toast.error(err?.message || '获取 MCP 配置失败');
    } finally {
      setMcpLoading(false);
    }
  }, [user, mcpMenuOpen, mcpToken, copyMcpPromptWithToken]);

  const handleRotateMcpToken = useCallback(async () => {
    try {
      const cfg = await studioApi.rotateMcpToken();
      setMcpToken(cfg.mcpToken);
      await copyMcpPromptWithToken(cfg.mcpToken, true);
      toast.success('已重置 MCP Token 并重新复制安装引导词');
    } catch (err: any) {
      toast.error(err?.message || '重置 MCP Token 失败');
    }
  }, [copyMcpPromptWithToken]);

  const handleQuickUpdateTaskStatus = useCallback(
    async (taskId: string, status: import('@/lib/moot-studio-types').TaskStatus) => {
      if (!activeSlug) return;
      setSnapshot((prev) =>
        prev
          ? {
              ...prev,
              tasks: prev.tasks.map((t) => (t.id === taskId ? { ...t, status } : t)),
            }
          : prev
      );
      try {
        await studioApi.patchTask(activeSlug, taskId, { status });
        flashHighlight(['tasks', 'architecture', 'topology'], [taskId]);
        await refreshSnapshot(activeSlug);
      } catch (err: any) {
        toast.error(err?.message || '更新任务状态失败');
        void refreshSnapshot(activeSlug);
      }
    },
    [activeSlug, flashHighlight, refreshSnapshot]
  );

  const domainDocCounts = useMemo(() => {
    const counts: Record<string, number> = {};
    for (const n of snapshot?.topology?.childNodes || []) {
      if (n.type === 'document' && n.parentNodeId) {
        counts[n.parentNodeId] = (counts[n.parentNodeId] || 0) + 1;
      }
    }
    return counts;
  }, [snapshot?.topology?.childNodes]);

  const handleGlobalDrop = async (e: React.DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    setDraggingFile(false);
    const files = Array.from(e.dataTransfer.files || []);
    if (files.length === 0 || !activeSlug) return;

    if (currentView.kind === 'prd') {
      const file = files[0];
      const toastId = toast.loading(`正在更新 PRD 文档 ${file.name}…`);
      try {
        const res = await studioApi.uploadPrdFile(activeSlug, file, undefined, {
          scopeNodeId: 'node-prd',
          ingestAsDocumentNodeId: 'node-prd',
        });
        toast.success(res.upload.summaryText, { id: toastId });
        flashHighlight(['prd'], ['node-prd', 'prd']);
        void refreshSnapshot(activeSlug);
      } catch (err: any) {
        toast.error(err?.message || '上传失败', { id: toastId });
      }
      return;
    }

    const parentNodeId =
      currentView.kind === 'domain'
        ? currentView.domainId
        : currentView.kind === 'architecture'
        ? 'node-architecture'
        : null;
    await handleCanvasDropFiles(files, {
      parentNodeId,
      scope: currentView.kind,
    });
  };

  const unreadMailboxCount = useMemo(() => {
    const letters = snapshot?.mailbox || [];
    if (!user?.name) return 0;
    const norm = (v: string) =>
      v.replace(/[（(][^）)]*[）)]/g, '').trim().toLowerCase() || v.trim().toLowerCase();
    const myNorm = norm(user.name);
    return letters.filter(
      (l) =>
        (l.recipient === 'broadcast' || norm(l.recipient).includes(myNorm) || myNorm.includes(norm(l.recipient))) &&
        !(l.readBy || []).some((r) => norm(r) === myNorm)
    ).length;
  }, [snapshot?.mailbox, user?.name]);

  if (!authChecked) {
    return (
      <div className="spatial-universe flex h-screen items-center justify-center text-sm text-[#64748b]">
        正在展开 Moot 空间画布…
      </div>
    );
  }

  if (user?.isSuperAdmin && globalConfigMode) {
    return (
      <GlobalConfigStudio
        onExit={() => {
          setGlobalConfigMode(false);
          if (activeSlug) void refreshSnapshot(activeSlug);
        }}
      />
    );
  }

  const isRoot = currentView.kind === 'root';
  const showHistoryControls = canGoBack || canGoForward;
  const viewKey = `${historyIndex}-${JSON.stringify(currentView)}`;
  const canFit =
    currentView.kind === 'graph' ||
    currentView.kind === 'tasks' ||
    currentView.kind === 'architecture' ||
    currentView.kind === 'domain' ||
    currentView.kind === 'bitbucket' ||
    currentView.kind === 'bitbucket_eval';
  const canAutoLayout =
    currentView.kind === 'architecture' ||
    currentView.kind === 'domain' ||
    currentView.kind === 'molecule';

  const bitbucketNodeId =
    (snapshot?.topology?.nodes || []).find((n) => n.type === 'bitbucket')?.id || 'node-bitbucket';
  const conflictCount = (snapshot?.conflicts || []).length;

  const spaceSwitcherItems: Array<{
    key: string;
    label: string;
    active: boolean;
    target: SpatialView;
    dot?: 'amber' | 'blue';
  }> = [
    {
      key: 'root',
      label: '今日',
      active: currentView.kind === 'root',
      target: { kind: 'root' },
    },
    {
      key: 'tasks',
      label: '任务',
      active: currentView.kind === 'tasks' || currentView.kind === 'task',
      target: { kind: 'tasks' },
      dot: conflictCount > 0 ? 'amber' : undefined,
    },
    {
      key: 'architecture',
      label: '架构',
      active: currentView.kind === 'architecture' || currentView.kind === 'domain',
      target: { kind: 'architecture' },
    },
    {
      key: 'prd',
      label: '文档',
      active: currentView.kind === 'prd' || currentView.kind === 'document',
      target: { kind: 'prd' },
    },
    {
      key: 'bitbucket',
      label: '交付',
      active: currentView.kind === 'bitbucket' || currentView.kind === 'bitbucket_eval',
      target: { kind: 'bitbucket', nodeId: bitbucketNodeId },
    },
    {
      key: 'mailbox',
      label: '信箱',
      active: currentView.kind === 'mailbox',
      target: { kind: 'mailbox' },
      dot: unreadMailboxCount > 0 ? 'blue' : undefined,
    },
    {
      key: 'graph',
      label: '关系网',
      active: currentView.kind === 'graph',
      target: { kind: 'graph' },
    },
  ];

  return (
    <div
      className="spatial-universe relative h-screen w-screen overflow-hidden text-[#0f172a]"
      onDragOver={(e) => {
        if (e.dataTransfer.types.includes('Files')) {
          e.preventDefault();
          setDraggingFile(true);
        }
      }}
      onDragLeave={(e) => {
        if (e.currentTarget === e.target) setDraggingFile(false);
      }}
      onDrop={(e) => void handleGlobalDrop(e)}
    >
      {/* Full-canvas Drop Overlay (fallback for non-stage views; stage canvases render their own cursor reticle) */}
      {draggingFile &&
        currentView.kind !== 'architecture' &&
        currentView.kind !== 'domain' && (
          <div className="pointer-events-none fixed inset-4 z-50 flex flex-col items-center justify-center rounded-3xl border-2 border-dashed border-[#3f76ff]/65 bg-[#eff4ff]/85 backdrop-blur-sm">
            <FileArchive className="h-9 w-9 text-[#3f76ff]" />
            <p className="mt-2.5 text-sm font-semibold text-[#1e40af]">
              {currentView.kind === 'prd'
                ? '松开即可更新 PRD 需求文档并自动分层切片'
                : '松手生成文档节点，Moot 将自动理解并关联全局 DAG'}
            </p>
          </div>
        )}

      {/* TOP-LEFT FLOATING ANCHOR: Browser-Grade Back/Forward Arrows + Project Switcher / Breadcrumb */}
      <div className="fixed left-4 top-4 z-40 flex items-center gap-2">
        {!isRoot ? (
          <div className="flex items-center gap-1 rounded-full border border-[#dde2ee] bg-white/92 p-1 pr-3 shadow-sm backdrop-blur-xl">
            <button
              type="button"
              disabled={!canGoBack}
              onClick={goBack}
              aria-label="返回上一层"
              title="后退 (鼠标侧键 / 触控板右滑 / Esc)"
              className="flex h-7 w-7 items-center justify-center rounded-full bg-[#f1f5f9] text-[#0f172a] transition hover:bg-[#3f76ff] hover:text-white disabled:opacity-35"
            >
              <ArrowLeft className="h-3.5 w-3.5" />
            </button>

            <button
              type="button"
              disabled={!canGoForward}
              onClick={goForward}
              aria-label="前进一层"
              title="前进 (鼠标侧键 / 触控板左滑)"
              className="flex h-7 w-7 items-center justify-center rounded-full text-[#475569] transition hover:bg-[#f1f5f9] hover:text-[#0f172a] disabled:opacity-25"
            >
              <ArrowRight className="h-3.5 w-3.5" />
            </button>

            <span className="mx-0.5 h-3.5 w-px bg-[#e2e8f0]" />

            <nav className="flex items-center gap-1 pl-0.5 text-xs">
              {navTrail.map((item, idx) => {
                const isLast = idx === navTrail.length - 1;
                return (
                  <React.Fragment key={`${item.kind}-${idx}`}>
                    {idx > 0 && <ChevronRight className="h-3 w-3 shrink-0 text-[#cbd5e1]" />}
                    <button
                      type="button"
                      disabled={isLast}
                      onClick={() => jumpToTrailIndex(idx)}
                      className={`max-w-[110px] truncate rounded-md px-1.5 py-0.5 transition ${
                        isLast
                          ? 'cursor-default font-semibold text-[#0f172a]'
                          : 'text-[#64748b] hover:bg-[#f1f5f9] hover:text-[#0f172a]'
                      }`}
                    >
                      {labelForView(item)}
                    </button>
                  </React.Fragment>
                );
              })}
            </nav>
          </div>
        ) : (
          <div ref={projectMenuRef} className="relative flex items-center gap-1.5">
            {showHistoryControls && (
              <div className="flex items-center gap-0.5 rounded-full border border-[#dde2ee] bg-white/92 p-1 shadow-sm backdrop-blur-xl">
                <button
                  type="button"
                  disabled={!canGoBack}
                  onClick={goBack}
                  aria-label="返回上一层"
                  title="后退"
                  className="flex h-7 w-7 items-center justify-center rounded-full text-[#475569] transition hover:bg-[#f1f5f9] hover:text-[#0f172a] disabled:opacity-25"
                >
                  <ArrowLeft className="h-3.5 w-3.5" />
                </button>
                <button
                  type="button"
                  disabled={!canGoForward}
                  onClick={goForward}
                  aria-label="前进一层"
                  title="前进"
                  className="flex h-7 w-7 items-center justify-center rounded-full text-[#475569] transition hover:bg-[#f1f5f9] hover:text-[#0f172a] disabled:opacity-25"
                >
                  <ArrowRight className="h-3.5 w-3.5" />
                </button>
              </div>
            )}

            <button
              type="button"
              onClick={() => setProjectMenuOpen((v) => !v)}
              className="flex items-center gap-2 rounded-full border border-[#dde2ee] bg-white/92 py-1.5 pl-2 pr-3 text-xs shadow-sm backdrop-blur-xl transition hover:border-[#3f76ff]/60"
            >
              <span className="flex h-6 w-6 items-center justify-center rounded-full bg-[#3f76ff] text-[11px] font-bold text-white">
                M
              </span>
              <span className="max-w-[190px] truncate font-semibold text-[#0f172a]">
                {snapshot?.meta.name || 'Moot 工作台'}
              </span>
              <ChevronDown
                className={`h-3.5 w-3.5 text-[#64748b] transition-transform ${
                  projectMenuOpen ? 'rotate-180' : ''
                }`}
              />
            </button>

            {user && (
              <button
                type="button"
                onClick={() => setShowNewProject(true)}
                title="新建项目"
                className="flex h-9 w-9 items-center justify-center rounded-full border border-[#dde2ee] bg-white/92 text-[#475569] shadow-sm backdrop-blur-xl transition hover:border-[#3f76ff] hover:text-[#3f76ff]"
              >
                <Plus className="h-4 w-4" />
              </button>
            )}

            {projectMenuOpen && (
              <div className="absolute left-0 top-[calc(100%+8px)] w-[264px] rounded-2xl border border-[#e2e8f0] bg-white p-1.5 shadow-xl">
                <div className="px-3 py-1.5 text-[10.5px] font-semibold uppercase tracking-wide text-[#94a3b8]">
                  项目空间 ({projects.length})
                </div>
                {projects.map((p) => (
                  <button
                    key={p.slug}
                    type="button"
                    onClick={() => {
                      setActiveSlug(p.slug);
                      setProjectMenuOpen(false);
                    }}
                    className={`flex w-full items-center justify-between rounded-xl px-3 py-2 text-left text-xs transition ${
                      p.slug === activeSlug
                        ? 'bg-[#eff4ff] font-semibold text-[#2557d6]'
                        : 'text-[#334155] hover:bg-[#f8fafc]'
                    }`}
                  >
                    <span className="truncate">{p.name}</span>
                    {p.slug === activeSlug && (
                      <Check className="h-3.5 w-3.5 shrink-0 text-[#3f76ff]" />
                    )}
                  </button>
                ))}
                {user && (
                  <>
                    <div className="my-1 border-t border-[#f1f5f9]" />
                    <button
                      type="button"
                      onClick={() => {
                        setProjectMenuOpen(false);
                        setShowNewProject(true);
                      }}
                      className="flex w-full items-center gap-2 rounded-xl px-3 py-2 text-xs font-medium text-[#3f76ff] hover:bg-[#eff4ff]"
                    >
                      <Plus className="h-3.5 w-3.5" />
                      新建项目空间
                    </button>
                  </>
                )}
              </div>
            )}
          </div>
        )}
      </div>

      {/* TOP-CENTER FLOATING SPACE SWITCHER: Calm Swan Song Glass Capsule (Zero Sidebar Chrome!) */}
      {snapshot && (
        <nav
          aria-label="空间切换"
          data-testid="top-space-switcher"
          className="fixed left-1/2 top-4 z-30 hidden -translate-x-1/2 items-center gap-0.5 rounded-full border border-[#dde2ee]/90 bg-white/90 p-1 shadow-sm backdrop-blur-xl md:flex"
        >
          {spaceSwitcherItems.map((item) => (
            <button
              key={item.key}
              type="button"
              data-testid={`space-tab-${item.key}`}
              onClick={() => pushView(item.target, { resetTrail: true })}
              className={`relative inline-flex items-center gap-1.5 rounded-full px-3 py-1 text-[11.5px] font-medium transition ${
                item.active
                  ? 'bg-[#0f172a] text-white shadow-2xs'
                  : 'text-[#64748b] hover:bg-[#f1f5f9] hover:text-[#0f172a]'
              }`}
            >
              <span>{item.label}</span>
              {item.dot && !item.active && (
                <span
                  className={`h-1.5 w-1.5 rounded-full ${
                    item.dot === 'amber' ? 'bg-[#f59e0b]' : 'bg-[#3f76ff]'
                  }`}
                />
              )}
            </button>
          ))}
        </nav>
      )}

      {/* TOP-RIGHT FLOATING ANCHOR: Active Lock + Invite (Admin) + MCP + Auto-Layout + Fit + Admin Studio + Avatar */}
      <div className="fixed right-4 top-4 z-40 flex items-center gap-2">
        {currentView.kind === 'tasks' && (
          <button
            type="button"
            onClick={() => setSpotlightMe((v) => !v)}
            className={`inline-flex items-center gap-1.5 rounded-full border px-3 py-1.5 text-xs font-medium shadow-sm backdrop-blur-xl transition ${
              spotlightMe
                ? 'border-[#3f76ff] bg-[#eff4ff] text-[#2557d6]'
                : 'border-[#dde2ee] bg-white/92 text-[#475569] hover:text-[#0f172a]'
            }`}
          >
            <Eye className="h-3.5 w-3.5" />
            仅看我的
          </button>
        )}

        {activeLocks.length > 0 && (() => {
          const lead = activeLocks[0];
          const sourceTag =
            lead.holderSource === 'mcp' ? 'MCP' : lead.holderSource === 'moot' ? 'Moot' : 'Web';
          const tooltip = activeLocks
            .map(
              (l) =>
                `${l.holderName} (${l.holderSource}) · ${l.resourceKey}${
                  l.reason ? ` — ${l.reason}` : ''
                }`
            )
            .join('\n');
          return (
            <div
              title={tooltip}
              data-testid="active-locks-pill"
              className="inline-flex h-9 items-center gap-1.5 rounded-full border border-amber-200/80 bg-white/92 px-3 text-[11.5px] font-medium text-amber-800 shadow-sm backdrop-blur-xl"
            >
              <span className="relative inline-flex h-2 w-2 shrink-0">
                <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-amber-400 opacity-60" />
                <span className="relative inline-flex h-2 w-2 rounded-full bg-amber-500" />
              </span>
              <Lock className="h-3 w-3 text-amber-600" strokeWidth={1.9} />
              <span className="max-w-[160px] truncate">
                {lead.holderName} ({sourceTag}) 锁定中
                {activeLocks.length > 1 ? ` +${activeLocks.length - 1}` : ''}
              </span>
            </div>
          );
        })()}

        {user?.isSuperAdmin && (
          <div ref={inviteMenuRef} className="relative">
            <button
              type="button"
              onClick={() => {
                setMcpMenuOpen(false);
                setAvatarMenuOpen(false);
                setProjectMenuOpen(false);
                setInviteMenuOpen((v) => !v);
              }}
              aria-label="邀请成员"
              title="邀请成员"
              data-testid="btn-invite-members"
              className={`flex h-9 w-9 items-center justify-center rounded-full border shadow-sm backdrop-blur-xl transition ${
                inviteMenuOpen
                  ? 'border-[#3f76ff] bg-[#eff4ff] text-[#2557d6]'
                  : 'border-[#dde2ee] bg-white/92 text-[#475569] hover:border-[#3f76ff] hover:text-[#3f76ff]'
              }`}
            >
              <UserPlus className="h-3.5 w-3.5" strokeWidth={1.75} />
            </button>

            {inviteMenuOpen && (
              <InviteMembersPopover
                projectSlug={activeSlug}
                projectName={snapshot?.meta.name || activeSlug || '当前项目'}
                onMembersChanged={() => {
                  void refreshProjects(activeSlug);
                  if (activeSlug) void refreshSnapshot(activeSlug);
                }}
              />
            )}
          </div>
        )}

        {user && (
          <div ref={mcpMenuRef} className="relative">
            <button
              type="button"
              onClick={() => void handleToggleMcpMenu()}
              aria-label="接入本地 AI (MCP)"
              title="接入本地 AI (MCP)"
              data-testid="btn-mcp-connect"
              className={`flex h-9 w-9 items-center justify-center rounded-full border shadow-sm backdrop-blur-xl transition ${
                mcpMenuOpen
                  ? 'border-[#3f76ff] bg-[#eff4ff] text-[#2557d6]'
                  : 'border-[#dde2ee] bg-white/92 text-[#475569] hover:border-[#3f76ff] hover:text-[#3f76ff]'
              }`}
            >
              <Plug className="h-3.5 w-3.5" strokeWidth={1.75} />
            </button>

            {mcpMenuOpen && (
              <McpConnectPopover
                user={user}
                mcpToken={mcpToken}
                loading={mcpLoading}
                justCopiedPrompt={mcpJustCopied}
                onCopyPromptAgain={async () => {
                  if (mcpToken) await copyMcpPromptWithToken(mcpToken, false);
                }}
                onRotateToken={handleRotateMcpToken}
              />
            )}
          </div>
        )}

        {canAutoLayout && (
          <button
            type="button"
            disabled={layouting}
            onClick={() => void handleAutoLayout()}
            aria-label="整理布局"
            title="整理布局"
            className="flex h-9 w-9 items-center justify-center rounded-full border border-[#dde2ee] bg-white/92 text-[#475569] shadow-sm backdrop-blur-xl transition hover:border-[#3f76ff] hover:text-[#3f76ff] disabled:opacity-45"
          >
            <LayoutGrid className={`h-3.5 w-3.5 ${layouting ? 'animate-pulse' : ''}`} strokeWidth={1.7} />
          </button>
        )}

        {canFit && viewportModified && (
          <button
            type="button"
            onClick={() => {
              setFitSignal((n) => n + 1);
              setViewportModified(false);
            }}
            title="复位到最佳居中视野"
            className="inline-flex h-9 items-center gap-1.5 rounded-full border border-[#dde2ee] bg-white/92 px-3 text-xs font-medium text-[#475569] shadow-sm backdrop-blur-xl transition hover:border-[#3f76ff] hover:text-[#3f76ff]"
          >
            <Maximize2 className="h-3.5 w-3.5" />
            <span>复位</span>
          </button>
        )}

        {user?.isSuperAdmin && (
          <button
            type="button"
            onClick={() => setGlobalConfigMode(true)}
            aria-label="全局配置模式"
            title="全局配置模式 · 分子组件工坊"
            className="flex h-9 w-9 items-center justify-center rounded-full border border-[#dde2ee] bg-white/92 text-[#475569] shadow-sm backdrop-blur-xl transition hover:border-[#3f76ff] hover:text-[#3f76ff]"
          >
            <Blocks className="h-3.5 w-3.5" />
          </button>
        )}

        {user ? (
          <div ref={avatarMenuRef} className="relative">
            <button
              type="button"
              onClick={() => setAvatarMenuOpen((v) => !v)}
              className="flex items-center gap-2 rounded-full border border-[#dde2ee] bg-white/92 py-1 pl-1.5 pr-3 text-xs shadow-sm backdrop-blur-xl transition hover:border-[#3f76ff]/60"
            >
              <span
                className="flex h-6 w-6 items-center justify-center rounded-full text-[11px] font-semibold text-white"
                style={{ backgroundColor: user.avatarColor }}
              >
                {user.name.slice(0, 1).toUpperCase()}
              </span>
              <span className="hidden font-medium text-[#0f172a] sm:inline">{user.name}</span>
            </button>

            {avatarMenuOpen && (
              <div className="absolute right-0 top-[calc(100%+8px)] w-[216px] rounded-2xl border border-[#e2e8f0] bg-white p-1.5 shadow-xl">
                <div className="border-b border-[#f1f5f9] px-3 py-2">
                  <div className="text-xs font-semibold text-[#0f172a]">{user.name}</div>
                  <div className="text-[11px] text-[#64748b]">{user.email}</div>
                </div>
                <button
                  type="button"
                  onClick={async () => {
                    await studioApi.logout();
                    setUser(null);
                    setMcpToken(null);
                    setActiveLocks([]);
                    setAvatarMenuOpen(false);
                    setInviteMenuOpen(false);
                    setMcpMenuOpen(false);
                  }}
                  className="mt-1 flex w-full items-center gap-2 rounded-xl px-3 py-2 text-xs text-[#dc2626] hover:bg-[#fef2f2]"
                >
                  <LogOut className="h-3.5 w-3.5" />
                  退出登录
                </button>
              </div>
            )}
          </div>
        ) : (
          <button
            type="button"
            data-testid="btn-guest-login"
            onClick={() => setShowLoginModal(true)}
            className="inline-flex h-9 items-center gap-1.5 rounded-full border border-[#dde2ee] bg-white/92 px-3.5 text-xs font-medium text-[#0f172a] shadow-sm backdrop-blur-xl transition hover:border-[#3f76ff] hover:text-[#3f76ff]"
          >
            <LogIn className="h-3.5 w-3.5" />
            <span>登录</span>
          </button>
        )}
      </div>

      {/* FULL-VIEWPORT ZOOMABLE SPATIAL LAYER */}
      <main
        key={viewKey}
        className={`h-full w-full ${navDirection === 'in' ? 'spatial-zoom-in' : 'spatial-zoom-out'}`}
      >
        {snapshot ? (
          <>
            {currentView.kind === 'root' && (
              <SpatialFocusHome
                slug={activeSlug}
                snapshot={snapshot}
                currentUserName={user?.name || null}
                onEnterView={pushView}
                onQuickUpdateTaskStatus={user ? handleQuickUpdateTaskStatus : undefined}
                onOpenMcp={user ? () => void handleToggleMcpMenu() : undefined}
              />
            )}

            {currentView.kind === 'graph' && (
              <SpatialEntityGraph
                slug={activeSlug}
                snapshot={snapshot}
                currentUserName={user?.name || null}
                fitSignal={fitSignal}
                onViewportModifiedChange={setViewportModified}
                onEnterView={pushView}
              />
            )}

            {currentView.kind === 'prd' && (
              <SpatialPrdSpace
                slug={activeSlug}
                nodeId="node-prd"
                node={allDagNodes.find((n) => n.id === 'node-prd') || null}
                prd={snapshot.prd}
                documentSummary={snapshot.documentSummaries?.['node-prd'] || null}
                domains={snapshot.architecture.domains}
                tasks={snapshot.tasks}
                focusAnchor={currentView.anchor}
                working={workingBoards.has('prd') || workingEntityIds.has('prd')}
                recentlyUpdated={updatedBoards.has('prd')}
                onEnterTask={(taskId) => pushView({ kind: 'task', taskId })}
                onEnterDomain={(domainId) => pushView({ kind: 'domain', domainId })}
                onUploaded={() => {
                  flashHighlight(['prd'], ['node-prd', 'prd']);
                  void refreshSnapshot(activeSlug);
                }}
              />
            )}

            {currentView.kind === 'document' && (() => {
              const docNode = allDagNodes.find((n) => n.id === currentView.nodeId) || null;
              const allEdges = [
                ...(snapshot.topology?.edges || []),
                ...(snapshot.topology?.childEdges || []),
              ];
              const relatedLinks = allEdges
                .filter((e) => e.from === currentView.nodeId || e.to === currentView.nodeId)
                .map((e) => {
                  const isOut = e.from === currentView.nodeId;
                  const peerId = isOut ? e.to : e.from;
                  const peer = allDagNodes.find((n) => n.id === peerId);
                  if (peer) {
                    const peerView: SpatialView =
                      peer.type === 'prd'
                        ? { kind: 'prd' }
                        : peer.type === 'document'
                        ? { kind: 'document', nodeId: peer.id }
                        : peer.type === 'architecture'
                        ? { kind: 'architecture' }
                        : peer.type === 'mailbox'
                        ? { kind: 'mailbox' }
                        : peer.type === 'tasks'
                        ? { kind: 'tasks' }
                        : peer.type === 'bitbucket'
                        ? { kind: 'bitbucket', nodeId: peer.id }
                        : { kind: 'molecule', nodeId: peer.id };
                    return {
                      id: e.id,
                      peerTitle: peer.title,
                      label: e.label,
                      direction: (isOut ? 'out' : 'in') as 'in' | 'out',
                      onClick: () => pushView(peerView),
                    };
                  }
                  // Resolve architecture domain or internal sub-module peers for L2 design documents
                  const peerDomain = snapshot.architecture.domains.find((d) => d.id === peerId);
                  if (peerDomain) {
                    return {
                      id: e.id,
                      peerTitle: peerDomain.name,
                      label: e.label,
                      direction: (isOut ? 'out' : 'in') as 'in' | 'out',
                      onClick: () => pushView({ kind: 'domain', domainId: peerDomain.id }),
                    };
                  }
                  for (const dom of snapshot.architecture.domains) {
                    const comp = (dom.components || []).find((c) => c.id === peerId);
                    if (comp) {
                      return {
                        id: e.id,
                        peerTitle: comp.name,
                        label: e.label,
                        direction: (isOut ? 'out' : 'in') as 'in' | 'out',
                        onClick: () => pushView({ kind: 'domain', domainId: dom.id }),
                      };
                    }
                  }
                  return null;
                })
                .filter((x): x is NonNullable<typeof x> => Boolean(x));

              return (
                <SpatialPrdSpace
                  slug={activeSlug}
                  nodeId={currentView.nodeId}
                  node={docNode}
                  prd={docNode?.config?.summary || ''}
                  documentSummary={snapshot.documentSummaries?.[currentView.nodeId] || null}
                  domains={snapshot.architecture.domains}
                  tasks={snapshot.tasks}
                  relatedLinks={relatedLinks}
                  focusAnchor={currentView.anchor}
                  working={
                    docNode?.status === 'analyzing' || workingEntityIds.has(currentView.nodeId)
                  }
                  recentlyUpdated={updatedEntityIds.has(currentView.nodeId)}
                  onEnterTask={(taskId) => pushView({ kind: 'task', taskId })}
                  onEnterDomain={(domainId) => pushView({ kind: 'domain', domainId })}
                  onUploaded={() => {
                    flashHighlight(['topology'], [currentView.nodeId]);
                    void refreshSnapshot(activeSlug);
                  }}
                />
              );
            })()}

            {currentView.kind === 'architecture' && (
              <SpatialArchitectureCanvas
                architecture={snapshot.architecture}
                tasks={snapshot.tasks}
                conflicts={snapshot.conflicts}
                attachedDocNodes={(snapshot.topology?.childNodes || []).filter(
                  (n) => n.type === 'document' && n.parentNodeId === 'node-architecture'
                )}
                attachedDocEdges={(snapshot.topology?.childEdges || []).filter(
                  (e) => e.parentNodeId === 'node-architecture'
                )}
                domainDocCounts={domainDocCounts}
                documentSummaries={snapshot.documentSummaries}
                drillDomainId={null}
                selectedEntityId={selectedArchEntity?.id || null}
                workingArchitecture={workingBoards.has('architecture')}
                workingEntityIds={workingEntityIds}
                updatedEntityIds={updatedEntityIds}
                fitSignal={fitSignal}
                onViewportModifiedChange={setViewportModified}
                onSelectEntity={(id, label, kind) =>
                  setSelectedArchEntity(id && label && kind ? { id, label, kind } : null)
                }
                onEnterDomain={(domainId) => pushView({ kind: 'domain', domainId })}
                onEnterTask={(taskId) => pushView({ kind: 'task', taskId })}
                onEnterDocument={(nodeId) => pushView({ kind: 'document', nodeId })}
                onEnterContracts={() => pushView({ kind: 'mailbox', initialTab: 'contracts' })}
                onDropFiles={(files, worldPos) =>
                  void handleCanvasDropFiles(files, {
                    parentNodeId: 'node-architecture',
                    scope: 'architecture',
                    dropX: worldPos?.x,
                    dropY: worldPos?.y,
                  })
                }
                onTriggerMootPrompt={(prompt) => dispatchToMoot({ text: prompt })}
              />
            )}

            {currentView.kind === 'domain' && (
              <SpatialArchitectureCanvas
                architecture={snapshot.architecture}
                tasks={snapshot.tasks}
                conflicts={snapshot.conflicts}
                attachedDocNodes={(snapshot.topology?.childNodes || []).filter(
                  (n) => n.type === 'document' && n.parentNodeId === currentView.domainId
                )}
                attachedDocEdges={(snapshot.topology?.childEdges || []).filter(
                  (e) => e.parentNodeId === currentView.domainId
                )}
                domainDocCounts={domainDocCounts}
                documentSummaries={snapshot.documentSummaries}
                drillDomainId={currentView.domainId}
                selectedEntityId={selectedArchEntity?.id || null}
                workingArchitecture={workingBoards.has('architecture')}
                workingEntityIds={workingEntityIds}
                updatedEntityIds={updatedEntityIds}
                fitSignal={fitSignal}
                onViewportModifiedChange={setViewportModified}
                onSelectEntity={(id, label, kind) =>
                  setSelectedArchEntity(id && label && kind ? { id, label, kind } : null)
                }
                onEnterDomain={(domainId) => pushView({ kind: 'domain', domainId })}
                onEnterTask={(taskId) => pushView({ kind: 'task', taskId })}
                onEnterDocument={(nodeId) => pushView({ kind: 'document', nodeId })}
                onEnterContracts={() => pushView({ kind: 'mailbox', initialTab: 'contracts' })}
                onDropFiles={(files, worldPos) =>
                  void handleCanvasDropFiles(files, {
                    parentNodeId: currentView.domainId,
                    scope: 'domain',
                    dropX: worldPos?.x,
                    dropY: worldPos?.y,
                  })
                }
                onTriggerMootPrompt={(prompt) => dispatchToMoot({ text: prompt })}
              />
            )}

            {currentView.kind === 'tasks' && (
              <SpatialTaskUniverse
                slug={activeSlug}
                tasks={snapshot.tasks}
                domains={snapshot.architecture.domains}
                members={snapshot.meta.members}
                conflicts={snapshot.conflicts}
                currentUserName={user?.name || '访客'}
                spotlightMe={spotlightMe}
                selectedTaskId={selectedTaskId}
                workingTasks={workingBoards.has('tasks')}
                workingEntityIds={workingEntityIds}
                updatedEntityIds={updatedEntityIds}
                fitSignal={fitSignal}
                onViewportModifiedChange={setViewportModified}
                onSelectTask={setSelectedTaskId}
                onEnterTask={(taskId) => pushView({ kind: 'task', taskId })}
                onQuickUpdateTaskStatus={handleQuickUpdateTaskStatus}
              />
            )}

            {currentView.kind === 'task' && (
              <SpatialTaskFocus
                slug={activeSlug}
                task={snapshot.tasks.find((t) => t.id === currentView.taskId) || null}
                allTasks={snapshot.tasks}
                domains={snapshot.architecture.domains}
                conflicts={snapshot.conflicts}
                workingEntityIds={workingEntityIds}
                updatedEntityIds={updatedEntityIds}
                onEnterTask={(taskId) => pushView({ kind: 'task', taskId })}
                onEnterDomain={(domainId) => pushView({ kind: 'domain', domainId })}
                onEnterPrd={(anchor) => pushView({ kind: 'prd', anchor })}
                onEnterContracts={() => pushView({ kind: 'mailbox', initialTab: 'contracts' })}
                onQuickUpdateTaskStatus={handleQuickUpdateTaskStatus}
              />
            )}

            {currentView.kind === 'mailbox' && (
              <SpatialMailboxSpace
                letters={snapshot.mailbox}
                contracts={snapshot.contracts}
                recentEvents={snapshot.recentEvents}
                tasks={snapshot.tasks}
                currentUserName={user?.name || '访客'}
                working={workingBoards.has('mailbox') || workingEntityIds.has('mailbox')}
                recentlyUpdated={updatedBoards.has('mailbox')}
                onMarkRead={async (letterId) => {
                  await studioApi.markMailboxRead(activeSlug, letterId);
                  void refreshSnapshot(activeSlug);
                }}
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
                onEnterTask={(taskId) => pushView({ kind: 'task', taskId })}
              />
            )}

            {currentView.kind === 'bitbucket' && (
              <SpatialBitbucketSpace
                slug={activeSlug}
                node={snapshot.topology?.nodes.find((n) => n.id === currentView.nodeId) || null}
                syncData={
                  (snapshot.connectorData?.[currentView.nodeId] as BitbucketSyncData) || null
                }
                tasks={snapshot.tasks}
                working={workingEntityIds.has(currentView.nodeId)}
                recentlyUpdated={updatedEntityIds.has(currentView.nodeId)}
                fitSignal={fitSignal}
                onViewportModifiedChange={setViewportModified}
                onEnterTask={(taskId) => pushView({ kind: 'task', taskId })}
                onEnterEval={(prId, runId) =>
                  pushView({
                    kind: 'bitbucket_eval',
                    nodeId: currentView.nodeId,
                    prId,
                    runId,
                  })
                }
                onRefreshed={() => void refreshSnapshot(activeSlug)}
              />
            )}

            {currentView.kind === 'bitbucket_eval' && (() => {
              const bbSync =
                (snapshot.connectorData?.[currentView.nodeId] as BitbucketSyncData) || null;
              const prInfo =
                bbSync?.pullRequests?.find((p) => p.id === currentView.prId) || null;
              return (
                <SpatialEvalRunTheater
                  slug={activeSlug}
                  nodeId={currentView.nodeId}
                  prId={currentView.prId}
                  initialRunId={currentView.runId}
                  prInfo={prInfo}
                  fitSignal={fitSignal}
                  onViewportModifiedChange={setViewportModified}
                  onTriggerMootPrompt={(prompt) => dispatchToMoot({ text: prompt })}
                />
              );
            })()}

            {(currentView.kind === 'molecule' || currentView.kind === 'molecule_item') && (() => {
              const node = allDagNodes.find((n) => n.id === currentView.nodeId) || null;
              const effectiveBpId = node?.config?.displayBlueprintId || node?.type;
              const bp = effectiveBpId
                ? snapshot.nodeRegistry?.find((b) => b.type === effectiveBpId || b.id === effectiveBpId) ||
                  null
                : null;
              return (
                <SpatialMoleculeSpace
                  slug={activeSlug}
                  node={node}
                  blueprint={bp}
                  records={snapshot.nodeRecords?.[currentView.nodeId] || []}
                  data={snapshot.nodeData?.[currentView.nodeId] || null}
                  connectorCache={snapshot.connectorData?.[currentView.nodeId] || null}
                  childDagNodes={(snapshot.topology?.childNodes || []).filter(
                    (c) => c.parentNodeId === currentView.nodeId
                  )}
                  selectedItemId={
                    currentView.kind === 'molecule_item' ? currentView.itemId : null
                  }
                  working={workingEntityIds.has(currentView.nodeId)}
                  recentlyUpdated={updatedEntityIds.has(currentView.nodeId)}
                  onEnterItem={(itemId) =>
                    pushView({ kind: 'molecule_item', nodeId: currentView.nodeId, itemId })
                  }
                  onEnterChildNode={(childId) => pushView({ kind: 'molecule', nodeId: childId })}
                  onRefreshed={() => void refreshSnapshot(activeSlug)}
                />
              );
            })()}
          </>
        ) : (
          <div className="flex h-full items-center justify-center text-sm text-[#64748b]">
            正在读取项目空间…
          </div>
        )}
      </main>

      {/* PERSISTENT BOTTOM-CENTER COMMAND BAR (Authenticated Members Only; Pure Showcase for Public Viewers!) */}
      {snapshot && user && (
        <SpatialMootDock
          slug={activeSlug}
          focusContext={focusContext}
          activeJobCount={activeJobs.length}
          ambientNotice={ambientNotice}
          onDismissNotice={() => setAmbientNotice(null)}
          onUploaded={() => {
            flashHighlight(['prd'], ['node-prd', 'prd']);
            void refreshSnapshot(activeSlug);
          }}
          onSend={dispatchToMoot}
        />
      )}

      {/* Optional On-Demand Login Modal for Public Guests */}
      {showLoginModal && !user && (
        <div className="fixed inset-0 z-50 bg-white/95 backdrop-blur-md">
          <button
            type="button"
            onClick={() => setShowLoginModal(false)}
            aria-label="关闭登录"
            className="fixed right-5 top-5 z-50 flex h-9 w-9 items-center justify-center rounded-full border border-[#e2e8f0] bg-white text-[#64748b] shadow-sm transition hover:text-[#0f172a]"
          >
            <X className="h-4 w-4" />
          </button>
          <StudioLoginScreen
            onSignedIn={(u) => {
              setUser(u);
              setShowLoginModal(false);
              toast.success(`欢迎回来，${u.name}`);
            }}
          />
        </div>
      )}

      {/* Create New Project Wizard */}
      {showNewProject && (
        <NewProjectStudio
          members={members}
          onClose={() => setShowNewProject(false)}
          onCreated={(project, newSnapshot) => {
            setShowNewProject(false);
            setProjects((prev) => [project, ...prev.filter((p) => p.slug !== project.slug)]);
            setActiveSlug(project.slug);
            setSnapshot(newSnapshot);
            setHistory([ROOT_ENTRY]);
            setHistoryIndex(0);
          }}
        />
      )}
    </div>
  );
}
