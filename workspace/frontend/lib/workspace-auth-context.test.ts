// @vitest-environment jsdom
import React, { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { WorkspaceAuthProvider, useWorkspaceAuth } from './workspace-auth-context';

const mocks = vi.hoisted(() => ({
  clear: vi.fn(), setRefresher: vi.fn(),
  load: vi.fn(), renew: vi.fn(), needsRenewal: vi.fn(),
  clearRefresher: vi.fn(),
}));
vi.mock('./workspace-session', () => ({
  loadWorkspaceSession: mocks.load,
  clearWorkspaceSession: mocks.clear,
  renewWorkspaceSession: mocks.renew,
  sessionNeedsRenewal: mocks.needsRenewal,
}));
vi.mock('./api', () => ({ workspaceApi: { setBearerRefresher: mocks.setRefresher, clearBearerRefresher: mocks.clearRefresher } }));
let root: Root;
let container: HTMLDivElement;
let auth: ReturnType<typeof useWorkspaceAuth>;
function View() { auth = useWorkspaceAuth(); return null; }
beforeEach(async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  vi.clearAllMocks();
  mocks.load.mockReturnValue({ token: 'old-session', email: 'old@example.com', displayName: 'Old account', expiresAt: 9e9 });
  mocks.needsRenewal.mockReturnValue(false);
  container = document.createElement('div'); document.body.append(container);
  root = createRoot(container);
  await act(async () => root.render(React.createElement(WorkspaceAuthProvider, null, React.createElement(View))));
});
afterEach(async () => {
  await act(async () => root.unmount()); container.remove(); vi.unstubAllGlobals();
});

it('adopts a newly issued workspace session', async () => {
  await act(async () => auth.adoptWorkspaceSession({
    token: 'new-session', email: 'new@example.com', displayName: 'New account', expiresAt: 9e9,
  }));
  expect(auth.user?.email).toBe('new@example.com');
  expect(auth.idToken).toBe('new-session');
});

it('renews a stored session when the server rejects it', async () => {
  mocks.renew.mockResolvedValue({ token: 'renewed-session', email: 'old@example.com', displayName: 'Old account', expiresAt: 9e9 });
  let fresh: string | null = null;
  await act(async () => { fresh = await mocks.setRefresher.mock.lastCall![0](); });
  expect(fresh).toBe('renewed-session');
  expect(auth.idToken).toBe('renewed-session');
  expect(auth.user?.email).toBe('old@example.com');
});

it('signs out once a stored session can no longer be renewed', async () => {
  mocks.renew.mockResolvedValue(null);
  const refresher = mocks.setRefresher.mock.lastCall![0];
  let fresh: string | null = 'unset';
  await act(async () => { fresh = await refresher(); });
  expect(fresh).toBeNull();
  expect(auth.user).toBeNull();
  expect(auth.idToken).toBeNull();
  expect(mocks.clearRefresher).toHaveBeenCalledWith(refresher);
});

it('keeps the session when renewal fails on the network', async () => {
  mocks.renew.mockRejectedValue(new Error('offline'));
  await act(async () => { await mocks.setRefresher.mock.lastCall![0](); });
  expect(auth.idToken).toBe('old-session');
});

it('renews a stored session ahead of its expiry', async () => {
  await act(async () => root.unmount());
  mocks.needsRenewal.mockReturnValue(true);
  mocks.renew.mockResolvedValue({ token: 'early-session', email: 'old@example.com', displayName: 'Old account', expiresAt: 9e9 });
  root = createRoot(container);
  await act(async () => root.render(React.createElement(WorkspaceAuthProvider, null, React.createElement(View))));
  expect(mocks.renew).toHaveBeenCalledOnce();
  expect(auth.idToken).toBe('early-session');
});
