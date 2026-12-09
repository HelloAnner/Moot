import { afterEach, describe, expect, it, vi } from 'vitest';
import { goToCentralLogin, goToCentralLogout, redirectToLogin } from './auth-redirects';

afterEach(() => vi.unstubAllGlobals());
describe('desktop account boundaries', () => {
  it('uses desktop sign-in instead of navigating the embedded app to the account site', () => {
    const signIn = vi.fn();
    const location = { hostname:'workspace', href:'openagents://workspace/index.html#/team' };
    vi.stubGlobal('window', { location, __oaHost__:{ signIn } });
    goToCentralLogin();
    expect(signIn).toHaveBeenCalledOnce();
    expect(location.href).toBe('openagents://workspace/index.html#/team');
  });
  it('does not navigate to central logout after the host clears its session', async () => {
    const signOut = vi.fn().mockResolvedValue(undefined);
    const location = { hostname:'workspace', href:'openagents://workspace/index.html#/team' };
    vi.stubGlobal('window', { location, __oaHost__:{} });
    await goToCentralLogout(signOut);
    expect(signOut).toHaveBeenCalledOnce();
    expect(location.href).toBe('openagents://workspace/index.html#/team');
  });
  it('preserves the central login flow in the web app', () => {
    const location = { hostname:'workspace.openagents.org', href:'https://workspace.openagents.org/team' };
    vi.stubGlobal('window', { location });
    goToCentralLogin();
    expect(location.href).toBe('https://openagents.org/login?returnTo=https%3A%2F%2Fworkspace.openagents.org%2Fteam');
  });
});

it('redirects signed-out preview visitors to login with a return path', () => {
  const replace = vi.fn();
  vi.stubGlobal('window', { location: { hostname: 'workspace-preview.openagents.org', pathname: '/team/settings/members', search: '?x=1', hash: '', replace } });
  redirectToLogin();
  expect(replace).toHaveBeenCalledWith('/login?returnTo=%2Fteam%2Fsettings%2Fmembers%3Fx%3D1');
});


it('preserves the exact preview invitation when using central login', () => {
  const href = 'https://workspace-preview.openagents.org/invite/invite-token';
  const location = { hostname: 'workspace-preview.openagents.org', href };
  vi.stubGlobal('window', { location });
  const popup = vi.fn();
  goToCentralLogin(popup, { forceCentral: true });
  expect(popup).not.toHaveBeenCalled();
  const login = new URL(location.href);
  expect(login.origin + login.pathname).toBe('https://openagents.org/login');
  expect(login.searchParams.get('returnTo')).toBe(href);
});

it('can bypass inline login even on localhost', () => {
  const location = { hostname: 'localhost', href: 'http://localhost:3000/invite/test' };
  vi.stubGlobal('window', { location });
  const popup = vi.fn();
  goToCentralLogin(popup, { forceCentral: true });
  expect(popup).not.toHaveBeenCalled();
  expect(location.href).toContain('https://openagents.org/login?returnTo=');
});

it('keeps local login, forced invite login and logout on the Moot origin', async () => {
  vi.stubEnv('NEXT_PUBLIC_AUTH_MODE', 'local');
  vi.resetModules();
  try {
    const redirects = await import('./auth-redirects');
    const replace = vi.fn();
    const desktopSignIn = vi.fn();
    vi.stubGlobal('window', {
      location: { pathname: '/invite/example', search: '?token=machine&keep=yes', hash: '', replace },
      __oaHost__: { signIn: desktopSignIn },
    });
    const target = '/login?returnTo=%2Finvite%2Fexample%3Fkeep%3Dyes';
    redirects.goToCentralLogin(undefined, { forceCentral: true });
    redirects.redirectToLogin();
    await redirects.goToCentralLogout(async () => {});
    expect(replace.mock.calls).toEqual([[target], [target], [target]]);
    expect(desktopSignIn).not.toHaveBeenCalled();
  } finally {
    vi.unstubAllEnvs();
    vi.resetModules();
  }
});

it('keeps legitimate return paths and rejects cross-origin or recursive ones', async () => {
  const { safeLoginReturnPath } = await import('./auth-redirects');
  expect(safeLoginReturnPath('/invite/abc?x=y#resume')).toBe('/invite/abc?x=y#resume');
  for (const path of [
    'https://example.com', '//example.com', '/\\example.com', '/\n/example.com',
    '/work/..//example.com', '/%2e/login', '/login?returnTo=/',
  ]) expect(safeLoginReturnPath(path)).toBe('/');
});
