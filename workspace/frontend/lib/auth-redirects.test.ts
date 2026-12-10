import { afterEach, expect, it, vi } from 'vitest';
import { redirectToLogin, safeLoginReturnPath, signOutAndRedirect } from './auth-redirects';

afterEach(() => vi.unstubAllGlobals());

it('returns to the same workspace or invite after local sign-in', async () => {
  const replace = vi.fn();
  const signOut = vi.fn();
  vi.stubGlobal('window', {
    location: { pathname: '/invite/example', search: '?token=machine&keep=yes', hash: '#resume', replace },
  });
  const target = '/login?returnTo=%2Finvite%2Fexample%3Fkeep%3Dyes%23resume';
  redirectToLogin();
  await signOutAndRedirect(signOut);
  expect(signOut).toHaveBeenCalledOnce();
  expect(replace.mock.calls).toEqual([[target], [target]]);
});

it('rejects cross-origin and recursive return paths', () => {
  expect(safeLoginReturnPath('/invite/abc?x=y#resume')).toBe('/invite/abc?x=y#resume');
  for (const target of ['https://example.com', '//example.com', '/work/..//example.com', '/%2e/login', '/login?returnTo=/']) {
    expect(safeLoginReturnPath(target)).toBe('/');
  }
});
