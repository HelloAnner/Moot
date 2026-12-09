'use client';
import { Suspense, useEffect, useState, type FormEvent } from 'react';
import { useSearchParams } from 'next/navigation';
import { useOpenAgentsAuth } from '@/lib/openagents-auth-context';
import { useT } from '@/lib/i18n';
import { LOCAL_AUTH } from '@/lib/auth-mode';
import { safeLoginReturnPath } from '@/lib/auth-redirects';
import { LocalAuthError, saveWorkspaceSession, submitLocalAuth, workspaceSessionFromResponse } from '@/lib/workspace-session';
import { Input } from '@/components/ui/input';
import { Button } from '@/components/ui/reui/button';

function Login() {
  const t = useT();
  const { user, idToken, loading, signIn, adoptWorkspaceSession } = useOpenAgentsAuth();
  const params = useSearchParams();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const returnTo = safeLoginReturnPath(params.get('returnTo'));
  const login = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setBusy(true);
    setError('');
    try {
      const data = await submitLocalAuth('/v1/auth/login', { email, password });
      const session = workspaceSessionFromResponse(data);
      saveWorkspaceSession(session);
      adoptWorkspaceSession(session);
    } catch (e) {
      setError(t(e instanceof LocalAuthError && e.status === 401 ? 'localAccount.invalidLogin'
        : e instanceof LocalAuthError && e.status === 429 ? 'localAccount.rateLimited' : 'localAccount.unavailable'));
    } finally {
      setBusy(false);
    }
  };
  useEffect(() => { if (!loading && user && idToken) window.location.replace(returnTo); }, [loading, user, idToken, returnTo]);
  return <main className="flex min-h-screen flex-col items-center justify-center gap-5 bg-background p-8">
    <h1 className="text-xl font-semibold">{t('workspaceGate.signInTitle')}</h1>
    {LOCAL_AUTH ? (
      <form className="w-full max-w-sm space-y-4" onSubmit={login}>
        <label className="block space-y-1 text-sm">
          <span>{t('localAccount.email')}</span>
          <Input type="email" autoComplete="username" maxLength={254} required value={email} onChange={(e) => setEmail(e.target.value)} />
        </label>
        <label className="block space-y-1 text-sm">
          <span>{t('localAccount.password')}</span>
          <Input type="password" autoComplete="current-password" maxLength={1024} required value={password} onChange={(e) => setPassword(e.target.value)} />
        </label>
        <Button className="w-full" type="submit" disabled={loading || busy}>{t('workspaceGate.logIn')}</Button>
      </form>
    ) : <>
    <p className="max-w-md text-center text-sm text-muted-foreground">{t('workspaceGate.signInBody')}</p>
    <Button disabled={loading || busy} onClick={async () => {
      setBusy(true); setError('');
      try { await signIn(); } catch (e) { setError(e instanceof Error ? e.message : t('workspaceGate.loadFailedTitle')); }
      finally { setBusy(false); }
    }}>{t('workspaceGate.logIn')}</Button>
    </>}
    {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
  </main>;
}
export default function LoginPage() { return <Suspense><Login /></Suspense>; }
