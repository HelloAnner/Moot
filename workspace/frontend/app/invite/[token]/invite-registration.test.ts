// @vitest-environment jsdom
import React, { act, Suspense } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, expect, it, vi } from 'vitest';
import InvitePage from './page';

const mocks = vi.hoisted(() => ({
  peek: vi.fn(),
  redirect: vi.fn(),
}));

vi.mock('next/navigation', () => ({ useRouter: () => ({ replace: vi.fn() }) }));
vi.mock('@/lib/auth-mode', () => ({ LOCAL_AUTH: true }));
vi.mock('@/lib/auth-redirects', () => ({ goToCentralLogin: mocks.redirect, goToCentralLogout: vi.fn() }));
vi.mock('@/lib/i18n', () => ({ useT: () => (key: string) => key }));
vi.mock('@/lib/openagents-auth-context', () => ({
  useOpenAgentsAuth: () => ({ user: null, idToken: null, loading: false }),
}));
vi.mock('@/lib/invite-api', () => ({ getInvitePeek: mocks.peek }));

afterEach(() => {
  sessionStorage.clear();
  vi.unstubAllGlobals();
  vi.clearAllMocks();
});

it.each(['needs_password', 'has_password'])('renders the correct flow for %s', async (accountState) => {
  vi.stubGlobal('React', React);
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  mocks.peek.mockResolvedValue({ workspaceName: 'Moot', status: 'pending', role: 'member', accountState });
  const node = document.body.appendChild(document.createElement('div'));
  const root = createRoot(node);
  const params = Promise.resolve({ token: 'test-invite' });
  try {
    await act(async () => root.render(React.createElement(Suspense, null, React.createElement(InvitePage, { params }))));
    if (accountState === 'needs_password') {
      expect(node.querySelectorAll('input[type="password"]')).toHaveLength(2);
      expect(node.querySelector('button[type="submit"]')?.textContent).toBe('localAccount.registerAndJoin');
    } else {
      expect(node.querySelector('form')).toBeNull();
      const button = node.querySelector('button');
      expect(button?.textContent).toBe('invitePage.signInToAccept');
      await act(async () => button?.click());
      expect(sessionStorage.getItem('oa-accept-invite')).toBe('test-invite');
      expect(mocks.redirect).toHaveBeenCalledOnce();
    }
  } finally {
    await act(async () => root.unmount());
    node.remove();
  }
});
