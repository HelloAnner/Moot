'use client';

import { MootShell } from '@/components/moot/moot-shell';

/** Minimum width of the desktop workspace shell. */
export const WORKSPACE_MIN_WIDTH = 860;

/**
 * Root workspace shell — completely rebuilt around the Moot Decision Inbox,
 * Subject Rooms, dedicated Routers, and Member-owned Local Agents.
 */
export function Wrapper() {
  return <MootShell />;
}
