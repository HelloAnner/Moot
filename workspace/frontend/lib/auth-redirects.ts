export function safeLoginReturnPath(target: string | null): string {
  // eslint-disable-next-line no-control-regex -- URL parsing can strip controls before resolving the destination.
  if (!target || !target.startsWith('/') || target.startsWith('//') || /[\\\u0000-\u001f\u007f]/.test(target)) return '/';
  const url = new URL(target, 'https://return.invalid');
  if (url.origin !== 'https://return.invalid' || url.pathname.startsWith('//') || url.pathname.startsWith('/login')) return '/';
  url.searchParams.delete('token');
  return url.pathname + url.search + url.hash;
}

function localLoginPath(): string {
  const { pathname, search, hash } = window.location;
  return '/login?returnTo=' + encodeURIComponent(safeLoginReturnPath(pathname + search + hash));
}

export function redirectToLogin(): void {
  if (typeof window !== 'undefined') window.location.replace(localLoginPath());
}

export async function signOutAndRedirect(signOut: () => Promise<void>): Promise<void> {
  await signOut();
  redirectToLogin();
}
