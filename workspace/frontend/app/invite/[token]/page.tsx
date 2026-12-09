'use client';

import { use, useCallback, useEffect, useRef, useState, type FormEvent } from 'react';
import { useRouter } from 'next/navigation';
import { LogIn, Mail, UserPlus } from 'lucide-react';
import { Button } from '@/components/ui/reui/button';
import { getInvitePeek, acceptInvite, inviteLandingPath, registerInvite, type InvitePeek } from '@/lib/invite-api';
import { Input } from '@/components/ui/input';
import { LOCAL_AUTH } from '@/lib/auth-mode';
import { LocalAuthError, saveWorkspaceSession, workspaceSessionFromResponse } from '@/lib/workspace-session';
import { useOpenAgentsAuth } from '@/lib/openagents-auth-context';
import { goToCentralLogin, goToCentralLogout } from '@/lib/auth-redirects';
import { useT } from '@/lib/i18n';
import { Spinner } from '@/components/ui/spinner';

/**
 * The invitee's landing page for /invite/{token} links. The token in the URL
 * is the invite's own secret — never the workspace machine token. Anyone can
 * peek (workspace name + offered role); joining requires signing in, and
 * email-bound invites additionally require the matching signed-in address.
 */
export default function InvitePage({ params }: { params: Promise<{ token: string }> }) {
  const { token } = use(params);
  const router = useRouter();
  const t = useT();
  const { user, idToken, loading: authLoading, signOut, adoptWorkspaceSession } = useOpenAgentsAuth();

  const [peek, setPeek] = useState<InvitePeek | null>(null);
  const [peekError, setPeekError] = useState(false);
  const [joining, setJoining] = useState(false);
  const [acceptError, setAcceptError] = useState<string | null>(null);

  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [displayName, setDisplayName] = useState('');
  const needsPassword = LOCAL_AUTH && peek?.accountState === 'needs_password';

  const register = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (password !== confirmPassword) {
      setAcceptError(t('localAccount.passwordMismatch'));
      return;
    }
    setJoining(true);
    setAcceptError(null);
    try {
      const data = await registerInvite(token, password, displayName);
      const session = workspaceSessionFromResponse(data);
      saveWorkspaceSession(session);
      adoptWorkspaceSession(session);
      router.replace(inviteLandingPath(data));
    } catch (e) {
      if (e instanceof LocalAuthError && e.status === 409) {
        setPeek((current) => current && { ...current, accountState: 'has_password' });
        setAcceptError(t('localAccount.signInExisting'));
      } else {
        setAcceptError(t('invitePage.acceptFailed'));
      }
      setJoining(false);
    }
  };

  useEffect(() => {
    let cancelled = false;
    getInvitePeek(token)
      .then((p) => { if (!cancelled) setPeek(p); })
      .catch(() => { if (!cancelled) setPeekError(true); });
    return () => { cancelled = true; };
  }, [token]);

  const join = useCallback(async () => {
    if (!idToken) return;
    setJoining(true);
    setAcceptError(null);
    try {
      const result = await acceptInvite(token, idToken);
      // Member now — land in the workspace via bearer access (clean URL, no
      // credentials in the address bar). v1.1 M2: a targeted invite carries a
      // `#?thread=` / `#?agent=` hash so they land on the shared thing.
      router.replace(inviteLandingPath(result));
    } catch (e) {
      setAcceptError(e instanceof Error ? e.message : t('invitePage.acceptFailed'));
      setJoining(false);
    }
  }, [idToken, token, router, t]);

  const autoJoinAttempted = useRef(false);
  useEffect(() => {
    if (needsPassword || authLoading || !user || !idToken || peek?.status !== 'pending' || autoJoinAttempted.current) return;
    // Clicking “Sign in to accept” already expressed intent to join. Resume
    // only that invitation after the login round trip, once per attempt.
    try {
      if (sessionStorage.getItem('oa-accept-invite') !== token) return;
      sessionStorage.removeItem('oa-accept-invite');
    } catch { return; }
    autoJoinAttempted.current = true;
    void join();
  }, [needsPassword, authLoading, user, idToken, peek?.status, token, join]);

  const card = (children: React.ReactNode) => (
    <div className="flex min-h-screen items-center justify-center bg-background p-6">
      <div className="w-full max-w-md space-y-5 rounded-2xl border bg-card p-8 text-center shadow-sm">
        <img src="/logo-icon.png" alt="OpenAgents" className="mx-auto size-12 dark:hidden" />
        <img src="/logo-white.png" alt="OpenAgents" className="mx-auto hidden size-12 dark:block" />
        {children}
      </div>
    </div>
  );

  if (peekError) {
    return card(
      <>
        <h1 className="text-lg font-semibold">{t('invitePage.invalidTitle')}</h1>
        <p className="text-sm text-muted-foreground">{t('invitePage.invalidBody')}</p>
      </>,
    );
  }

  if (!peek || authLoading) {
    return card(<Spinner aria-hidden="true" className="mx-auto size-6 text-muted-foreground" />);
  }

  if (peek.status !== 'pending') {
    return card(
      <>
        <h1 className="text-lg font-semibold">{t('invitePage.unavailableTitle')}</h1>
        <p className="text-sm text-muted-foreground">
          {t(`invitePage.status_${peek.status}` as Parameters<typeof t>[0], {
            workspace: peek.workspaceName,
          })}
        </p>
      </>,
    );
  }

  return card(
    <>
      <h1 className="text-lg font-semibold">
        {t('invitePage.title', { workspace: peek.workspaceName })}
      </h1>
      <p className="text-sm text-muted-foreground">
        {peek.invitedBy
          ? t('invitePage.invitedByAs', { inviter: peek.invitedBy, role: peek.role })
          : t('invitePage.invitedAs', { role: peek.role })}
      </p>
      {/* v1.1 M2: a targeted invite says where the invitee will land. */}
      {peek.target_kind && (
        <p className="text-sm text-muted-foreground">
          {peek.target_kind === 'channel'
            ? t('collab.inviteTargetChannel', { title: peek.target_title || peek.target_id || '' })
            : peek.target_kind === 'agent'
              ? t('collab.inviteTargetAgent', { title: peek.target_title || peek.target_id || '' })
              : t('collab.inviteTargetTask', { title: peek.target_title || peek.target_id || '' })}
        </p>
      )}
      {peek.note && (
        <p className="rounded-md bg-muted/60 px-3 py-2 text-xs text-muted-foreground">
          {t('collab.inviteNote', { note: peek.note })}
        </p>
      )}
      {peek.invitedEmail && (
        <p className="flex items-center justify-center gap-1.5 text-xs text-muted-foreground">
          <Mail className="size-3.5" />
          {t('invitePage.boundTo', { email: peek.invitedEmail })}
        </p>
      )}

      {needsPassword ? (
        <form className="space-y-3 text-left" onSubmit={register}>
          <label className="block space-y-1 text-sm">
            <span>{t('localAccount.displayName')}</span>
            <Input autoComplete="name" maxLength={120} value={displayName} onChange={(e) => setDisplayName(e.target.value)} />
          </label>
          <label className="block space-y-1 text-sm">
            <span>{t('localAccount.newPassword')}</span>
            <Input type="password" autoComplete="new-password" minLength={10} maxLength={1024} required value={password} onChange={(e) => setPassword(e.target.value)} />
          </label>
          <label className="block space-y-1 text-sm">
            <span>{t('localAccount.confirmPassword')}</span>
            <Input type="password" autoComplete="new-password" minLength={10} maxLength={1024} required value={confirmPassword} onChange={(e) => setConfirmPassword(e.target.value)} />
          </label>
          <Button type="submit" className="w-full" disabled={joining}>{t('localAccount.registerAndJoin')}</Button>
        </form>
      ) : user && idToken ? (
        <div className="space-y-3">
          <Button className="w-full" onClick={join} disabled={joining}>
            {joining ? <Spinner aria-hidden="true" className="size-4" /> : <UserPlus className="size-4" />}
            {t('invitePage.join', { workspace: peek.workspaceName })}
          </Button>
          <p className="text-xs text-muted-foreground">
            {t('invitePage.signedInAs', { email: user.email })}{' '}
            <Button
              type="button"
              mode="link"
              className="text-xs whitespace-normal text-inherit underline hover:text-foreground"
              onClick={() => goToCentralLogout(signOut)}
            >
              {t('invitePage.switchAccount')}
            </Button>
          </p>
        </div>
      ) : (
        <div className="space-y-3">
          {/* goToCentralLogin round-trips back to this invite URL. */}
          <Button className="w-full" onClick={() => {
            try { sessionStorage.setItem('oa-accept-invite', token); } catch { /* Join button remains available after login. */ }
            goToCentralLogin(undefined, { forceCentral: true });
          }}>
            <LogIn className="size-4" />
            {t('invitePage.signInToAccept')}
          </Button>
          {!LOCAL_AUTH && <p className="text-xs text-muted-foreground">{t('invitePage.signInHint')}</p>}
        </div>
      )}
      {acceptError && <p role="alert" className="text-xs text-destructive">{acceptError}</p>}
    </>,
  );
}
