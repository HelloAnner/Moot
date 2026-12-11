'use client';

import { signOutAndRedirect, redirectToLogin } from '@/lib/auth-redirects';

import { useState, useEffect, useCallback, useRef } from 'react';
import { useRouter } from 'next/navigation';
import { Plus, LogOut, Clock, ArrowRight } from 'lucide-react';
import { Button } from '@/components/ui/reui/button';
import { useConfirm } from '@/components/ui/dialogs-provider';
import { Input } from '@/components/ui/reui/input';
import { useWorkspaceAuth } from '@/lib/workspace-auth-context';
import { listAccountWorkspaces, createAccountWorkspace, type AccountWorkspace } from '@/lib/account-api';
import { useCreateWorkspace } from '@/hooks/use-create-workspace';
import { useFormatters, useT, type MessageKey } from '@/lib/i18n';
import { landingTarget, markAutoEntered, orderWorkspaces, rememberWorkspaceTokens } from '@/lib/first-workspace';
import { Spinner } from '@/components/ui/spinner';
import { MootMark } from '@/components/brand/moot-mark';
import { cn } from '@/lib/utils';

/** A catalogue key, translated at render time, or a raw message from an Error. */
type ErrorMessage = { key: MessageKey } | { text: string };

// ---------------------------------------------------------------------------
// Membership Home (v1.0) — the signed-in workspace picker on
// ---------------------------------------------------------------------------

function Kicker({ children }: { children: React.ReactNode }) {
  return (
    <span className="inline-flex items-center text-[11px] font-medium uppercase tracking-[0.14em] text-subtle-foreground">
      {children}
    </span>
  );
}

/** What the create form is waiting on, and the way on when it stalls. */
function CreateWorkspaceStatus({ flow, onCheckList }: {
  flow: ReturnType<typeof useCreateWorkspace<{ slug: string }>>;
  onCheckList: () => void;
}) {
  const t = useT();
  // Sized and wrapping like the sentence it sits in, not like a button.
  const link = 'text-sm font-medium whitespace-normal text-inherit underline underline-offset-2 hover:text-foreground';
  if (flow.phase === 'slow') {
    return <p role="status" className="text-sm text-muted-foreground">{t('dashboard.createSlow')}</p>;
  }
  if (flow.phase === 'unconfirmed') {
    return (
      <p role="status" className="text-sm text-muted-foreground">
        {t('dashboard.createUnconfirmed')}{' '}
        <Button type="button" mode="link" onClick={onCheckList} className={link}>{t('dashboard.createCheckList')}</Button>
      </p>
    );
  }
  if (flow.phase === 'opening') {
    return (
      <p role="status" className="text-sm text-muted-foreground">
        {t('dashboard.createOpening')}{' '}
        <Button type="button" mode="link" onClick={flow.reopen} className={link}>{t('dashboard.createOpen')}</Button>
      </p>
    );
  }
  if (flow.phase === 'failed') {
    const message = flow.error instanceof Error && flow.error.message ? flow.error.message : t('dashboard.createFailed');
    return <p role="alert" className="text-sm font-medium text-destructive">{message}</p>;
  }
  return null;
}

function FullscreenSpinner() {
  return (
    <div className="flex items-center justify-center min-h-screen bg-background">
      <Spinner aria-hidden="true" className="size-6 text-muted-foreground" />
    </div>
  );
}

const ROLE_STYLE: Record<AccountWorkspace['role'], { label: MessageKey }> = {
  owner: { label: 'admin.roleOwner' },
  admin: { label: 'admin.roleAdmin' },
  member: { label: 'admin.roleMember' },
  viewer: { label: 'admin.roleViewer' },
};

function initialsOf(name: string): string {
  const words = name.trim().split(/\s+/).filter(Boolean);
  if (words.length === 0) return '?';
  if (words.length === 1) return words[0].slice(0, 2).toUpperCase();
  return (words[0][0] + words[1][0]).toUpperCase();
}

const TILE = 'group relative rounded-card border bg-card p-5 text-left shadow-panel transition-[border-color,transform] duration-150 hover:-translate-y-px hover:border-line-strong focus:outline-none focus-visible:border-ring motion-reduce:transform-none';

function WorkspaceTile({ workspace, highlight = false }: { workspace: AccountWorkspace; highlight?: boolean }) {
  const router = useRouter();
  const t = useT();
  const { timeAgo } = useFormatters();
  // Open by slug only — no token in the URL. The workspace page authenticates
  // the signed-in user and resolves the token from their account.
  const href = `/${workspace.slug}`;
  const roleStyle = ROLE_STYLE[workspace.role];
  const roleLabel = roleStyle ? t(roleStyle.label) : workspace.role;

  return (
    <button onClick={() => router.push(href)} className={cn(TILE, highlight && 'border-line-strong')}>
      {highlight && (
        <span className="absolute -top-2.5 left-4 rounded-full bg-primary px-2.5 py-0.5 text-[11px] font-medium text-primary-foreground">
          {t('dashboard.startHere')}
        </span>
      )}
      <div className="flex items-start gap-3">
        <div className="flex size-10 shrink-0 items-center justify-center rounded-ctl border bg-muted text-sm font-semibold text-muted-foreground">
          {initialsOf(workspace.name)}
        </div>
        <div className="min-w-0 flex-1">
          <div className="flex items-center justify-between gap-2">
            <h3 className="truncate font-semibold tracking-tight">{workspace.name}</h3>
            <span className="shrink-0 rounded-full bg-muted px-2 py-0.5 text-[11px] font-medium text-muted-foreground">
              {roleLabel}
            </span>
          </div>
          <p className="mt-0.5 font-mono text-xs text-subtle-foreground">{workspace.slug}</p>
        </div>
      </div>
      <div className="mt-4 flex items-center justify-between text-xs text-subtle-foreground">
        <span className="flex items-center gap-1">
          <Clock className="size-3" />
          {workspace.lastActivityAt ? timeAgo(workspace.lastActivityAt) : t('dashboard.noActivity')}
        </span>
        <span className="flex -translate-x-1 items-center gap-1 font-medium text-foreground opacity-0 transition-all group-hover:translate-x-0 group-hover:opacity-100">
          {t('common.open')} <ArrowRight className="size-3.5" />
        </span>
      </div>
    </button>
  );
}

function CreateTile({ onClick }: { onClick: () => void }) {
  const t = useT();
  return (
    <button
      onClick={onClick}
      className="group flex min-h-[132px] flex-col items-center justify-center gap-2 rounded-card border border-dashed border-line-strong p-5 text-muted-foreground transition-colors duration-150 hover:bg-hover hover:text-foreground focus:outline-none focus-visible:border-ring"
    >
      <div className="flex size-10 items-center justify-center rounded-ctl border bg-card">
        <Plus className="size-5" />
      </div>
      <span className="text-sm font-medium">{t('dashboard.newWorkspace')}</span>
    </button>
  );
}

/** Per attempt; the list is retried twice more before an error shows. */
const LIST_TIMEOUT_MS = 15_000;
/** How long the web waits on the first-workspace redirect before showing the list. */
const AUTO_ENTER_STALL_MS = 8_000;

function MembershipHome({
  idToken,
  userEmail,
  onSignOut,
}: {
  idToken: string;
  userEmail: string;
  onSignOut: () => void;
}) {
  const router = useRouter();
  const t = useT();
  const [workspaces, setWorkspaces] = useState<AccountWorkspace[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<ErrorMessage | null>(null);
  const [showCreate, setShowCreate] = useState(false);
  const [newName, setNewName] = useState('');

  // A token refresh reruns load while the last one may still be out; only the
  // newest may touch the list.
  const loadSeqRef = useRef(0);
  const load = useCallback(async () => {
    const seq = ++loadSeqRef.current;
    setLoading(true);
    setError(null);
    // Network-level failures surface as the browser's raw fetch error
    // ("Failed to fetch" / "Load failed" / "NetworkError…") and are usually
    // transient — a rolling deploy, a flaky mobile/VPN hop, or a blocked
    // request. Retry with backoff before showing anything, and translate the
    // raw error into something actionable instead of leaving a cryptic
    // sticky banner over an empty workspace list.
    const backoffs = [0, 1500, 4000];
    let lastErr: unknown = null;
    for (const delay of backoffs) {
      if (delay) await new Promise((r) => setTimeout(r, delay));
      if (seq !== loadSeqRef.current) return;
      try {
        // A request that never answers is a failure too, or the skeleton
        // stays up with no error and no retry.
        const list = await listAccountWorkspaces(idToken, AbortSignal.timeout(LIST_TIMEOUT_MS));
        if (seq !== loadSeqRef.current) return;
        rememberWorkspaceTokens(list, idToken);
        setWorkspaces(list);
        setLoading(false);
        return;
      } catch (err: unknown) {
        lastErr = err;
      }
    }
    if (seq !== loadSeqRef.current) return;
    const msg = lastErr instanceof Error ? lastErr.message : null;
    setError(
      msg === null
        ? { key: 'dashboard.loadFailed' }
        : /failed to fetch|load failed|networkerror|timed out|aborted/i.test(msg)
          ? { key: 'dashboard.networkError' }
          : { text: msg },
    );
    setLoading(false);
  }, [idToken]);

  useEffect(() => {
    load();
  }, [load]);

  const createFlow = useCreateWorkspace({
    create: useCallback(async (name: string) => {
      const ws = await createAccountWorkspace(idToken, name);
      return ws;
    }, [idToken]),
    open: useCallback((ws: { slug: string; name?: string }) => {
      router.push(`/${ws.slug}`);
    }, [router]),
  });
  // While the request is out, the form neither starts over nor looks
  // cancellable: hiding it would not stop the workspace being created.
  const createLocked = createFlow.phase === 'creating' || createFlow.phase === 'slow';

  const handleCreate = (e: React.FormEvent) => {
    e.preventDefault();
    void createFlow.submit(newName.trim() || 'Untitled workspace');
  };

  const openCreate = () => {
    setShowCreate(true);
    if (createFlow.pending) return;
    setNewName('');
    createFlow.reset();
  };

  // Single-workspace users go STRAIGHT IN — no picker, no "this is your first
  // workspace" card. A list with one option is pure friction (especially on a
  // phone). So do users invited to one workspace whose own is still the empty
  // one we created. See lib/first-workspace for the rules; the workspace then
  // says why it opened.
  const target = loading ? null : landingTarget(workspaces);
  const firstWorkspace = target?.workspace ?? null;
  const willAutoEnter = target !== null;
  const autoEnteredRef = useRef(false);
  const [, setAutoEnterSent] = useState(false);
  useEffect(() => {
    if (!willAutoEnter || !firstWorkspace || autoEnteredRef.current) return;
    autoEnteredRef.current = true;
    markAutoEntered(target!);
    router.push(`/${firstWorkspace.slug}`);
    // On the web the page unmounts as it navigates; show the list only if
    // that navigation stalls, so it never flashes on the way out. Not cleared
    // on re-run: the ref above keeps this from being armed a second time.
    window.setTimeout(() => setAutoEnterSent(true), AUTO_ENTER_STALL_MS);
  }, [willAutoEnter, firstWorkspace, router]);

  const confirm = useConfirm();
  // Same prompt as the workspace user menu's Sign out, so both ask alike.
  const handleSignOut = async () => {
    const ok = await confirm({
      title: t('userMenu.signOutTitle'),
      description: t('userMenu.signOutDescriptionWithEmail', { email: userEmail }),
      confirmText: t('userMenu.signOut'),
      destructive: true,
    });
    if (ok) await signOutAndRedirect(async () => onSignOut());
  };

  return (
    <div className="min-h-screen bg-background text-foreground">
      <header className="sticky top-0 z-10 bg-background/85 backdrop-blur-sm">
        <div className="max-w-5xl mx-auto px-4 sm:px-6 py-3 flex items-center justify-between">
          <a
            href="/"
            className="flex items-center gap-2.5 rounded-md focus:outline-none"
            title={t('dashboard.backToHome')}
          >
            <MootMark size={28} />
            <span className="text-[15px] font-semibold tracking-tight">Moot</span>
          </a>
          <div className="flex items-center gap-3">
            <div className="flex items-center gap-2">
              <div className="flex size-7 items-center justify-center rounded-full border bg-muted text-xs font-semibold text-muted-foreground">
                {(userEmail[0] || '?').toUpperCase()}
              </div>
              <span className="hidden text-sm text-muted-foreground sm:inline">{userEmail}</span>
            </div>
            <button
              onClick={handleSignOut}
              title={t('userMenu.signOut')}
              className="inline-flex size-8 items-center justify-center rounded-ctl text-muted-foreground transition-colors hover:bg-hover hover:text-foreground"
            >
              <LogOut className="size-4" />
            </button>
          </div>
        </div>
      </header>

      <main className="max-w-5xl mx-auto px-4 sm:px-6 py-10 sm:py-14">
        {/* Hero */}
        <div className="mb-10">
          <Kicker>{t('dashboard.title')}</Kicker>
          <h1 className="mt-3 font-serif text-[32px] leading-[1.2] font-normal tracking-[-0.015em] sm:text-[36px]">{t('dashboard.heading')}</h1>
          <p className="mt-2.5 text-sm text-muted-foreground">
            {t('dashboard.subtitle')}
            {!loading && workspaces.length > 0 && (
              <span className="text-subtle-foreground">
                {' '}· {t('dashboard.workspaceCount', { count: workspaces.length })}
              </span>
            )}
          </p>
        </div>

        {error && (
          <div className="mb-6 flex items-center justify-between gap-3 rounded-card border border-destructive/30 bg-destructive/5 p-3 text-sm font-medium text-destructive">
            <span>{'key' in error ? t(error.key) : error.text}</span>
            <button
              onClick={load}
              className="shrink-0 rounded-ctl border border-input bg-card px-3 py-1 text-xs font-medium text-foreground transition-colors hover:bg-hover"
            >
              {t('common.retry')}
            </button>
          </div>
        )}

        {showCreate && (
          <div className="mb-6 rounded-card border bg-card p-5 shadow-panel">
            <form onSubmit={handleCreate} className="space-y-3">
              <h3 className="font-semibold tracking-tight">{t('dashboard.nameTitle')}</h3>
              <Input
                placeholder={t('dashboard.namePlaceholder')}
                value={newName}
                onChange={(e) => setNewName(e.target.value)}
                autoFocus
                className="h-10 rounded-ctl"
              />
              <div className="flex items-center gap-2">
                <Button type="submit" size="lg" variant="primary" disabled={createFlow.pending} className="rounded-ctl">
                  {createFlow.pending ? <Spinner aria-hidden="true" className="size-3.5" /> : <Plus className="size-3.5" />}
                  {t('dashboard.createWorkspace')}
                </Button>
                <button
                  type="button"
                  onClick={() => setShowCreate(false)}
                  disabled={createLocked}
                  className="inline-flex h-10 items-center rounded-ctl px-4 text-sm font-medium text-muted-foreground transition-colors hover:bg-hover hover:text-foreground disabled:opacity-40"
                >
                  {t('common.cancel')}
                </button>
              </div>
              <CreateWorkspaceStatus flow={createFlow} onCheckList={load} />
            </form>
          </div>
        )}

        {loading || willAutoEnter ? (
          // Auto-entering renders the same skeleton as loading: the redirect
          // fires from the effect above, so the picker never flashes.
          <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
            {[0, 1, 2].map((i) => (
              <div key={i} className="h-[132px] animate-pulse rounded-card border bg-card" />
            ))}
          </div>
        ) : (
          <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
            {!showCreate && <CreateTile onClick={openCreate} />}
            {orderWorkspaces(workspaces).map((ws) => (
              <WorkspaceTile key={ws.workspaceId} workspace={ws} />
            ))}
          </div>
        )}

      </main>
    </div>
  );
}

export default function HomePage() {
  const { user, idToken, loading, signOut } = useWorkspaceAuth();

  useEffect(() => {
    if (!loading && (!user || !idToken)) redirectToLogin();
  }, [loading, user, idToken]);

  if (loading || !user || !idToken) return <FullscreenSpinner />;
  return <MembershipHome idToken={idToken} userEmail={user.email} onSignOut={signOut} />;
}
