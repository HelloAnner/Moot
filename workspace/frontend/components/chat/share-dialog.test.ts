// @vitest-environment jsdom
import React, { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { ShareDialog } from './share-dialog';
import { workspaceApi } from '@/lib/api';

const state = vi.hoisted(() => ({ copy: vi.fn(), close: vi.fn() }));
vi.mock('@/lib/workspace-context', () => ({ useWorkspace: () => ({ workspace: { slug: 'team', workspaceId: 'workspace-id' } }) }));
vi.mock('@/hooks/use-mobile', () => ({ useIsMobile: () => false }));
vi.mock('@/lib/i18n', () => ({ useT: () => (key: string) => key, useFormatters: () => ({ formatDateTime: () => 'DT' }) }));
vi.mock('@/lib/api', () => ({ ApiError: class extends Error { status = 0; }, workspaceApi: { getThreadLink: vi.fn() } }));
vi.mock('@/lib/share-origin', () => ({ shareOrigin: () => 'https://workspace-preview.openagents.org' }));
vi.mock('@/hooks/use-copy-to-clipboard', () => ({ useCopyToClipboard: () => ({ isCopied: false, copyToClipboard: state.copy }) }));
vi.stubGlobal('React', React);
vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
let root: Root;
beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(workspaceApi.getThreadLink).mockImplementation(async sessionId => ({ id: sessionId === 'second' ? '7ad7e88c-7ebc-4ee8-bd5e-ce1ec245e6b3' : '6ad7e88c-7ebc-4ee8-bd5e-ce1ec245e6b3', session_id: sessionId }));
  const host = document.createElement('div'); document.body.append(host); root = createRoot(host);
});
afterEach(async () => { await act(async () => root.unmount()); document.body.innerHTML = ''; });
async function render(sessionId = 'thread/one', open = true) {
  await act(async () => root.render(React.createElement(ShareDialog, { open, sessionId, onOpenChange: state.close })));
}
function button(text: string) { return [...document.querySelectorAll('button')].find(b => b.textContent === text)!; }

it('copies a workspace thread link', async () => {
  await render();
  await act(async () => button('share.copyThreadLink').click());
  expect(state.copy).toHaveBeenCalledWith('https://workspace-preview.openagents.org/team/threads/6ad7e88c-7ebc-4ee8-bd5e-ce1ec245e6b3');
});
