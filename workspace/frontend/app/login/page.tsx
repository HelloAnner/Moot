'use client';
import { Suspense, useEffect, useState, type FormEvent } from 'react';
import { useSearchParams } from 'next/navigation';
import { useWorkspaceAuth } from '@/lib/workspace-auth-context';
import { useT } from '@/lib/i18n';
import { safeLoginReturnPath } from '@/lib/auth-redirects';
import { LocalAuthError, saveWorkspaceSession, submitLocalAuth, workspaceSessionFromResponse } from '@/lib/workspace-session';
import { Input } from '@/components/ui/input';
import { Button } from '@/components/ui/reui/button';
import { AUTH_BUTTON, AUTH_INPUT, AUTH_LABEL, AuthShell } from '@/components/brand/auth-shell';

function Login() {
  const t = useT();
  const { user, idToken, loading, adoptWorkspaceSession } = useWorkspaceAuth();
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
  return <AuthShell title={t('auth.signInTitle')} lead={t('localAccount.loginLead')} footer={t('localAccount.loginNoAccount')}>
    <form onSubmit={login}>
      <label className="mb-3.5 block">
        <span className={AUTH_LABEL}>{t('localAccount.email')}</span>
        <Input className={AUTH_INPUT} type="email" autoComplete="username" maxLength={254} required value={email} onChange={(e) => setEmail(e.target.value)} />
      </label>
      <label className="mb-3.5 block">
        <span className={AUTH_LABEL}>{t('localAccount.password')}</span>
        <Input className={AUTH_INPUT} type="password" autoComplete="current-password" maxLength={1024} required value={password} onChange={(e) => setPassword(e.target.value)} />
      </label>
      <Button className={`${AUTH_BUTTON} mt-2`} type="submit" disabled={loading || busy}>{t('workspaceGate.logIn')}</Button>
    </form>
    {error && <p role="alert" className="mt-3 text-center text-sm text-destructive">{error}</p>}
  </AuthShell>;
}
export default function LoginPage() { return <Suspense><Login /></Suspense>; }
