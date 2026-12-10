export function uid(): string {
  return (Date.now() + Math.floor(Math.random() * 1000)).toString();
}

export function getInitials(
  name: string | null | undefined,
  count?: number,
): string {
  if (!name || typeof name !== 'string') {
    return '';
  }

  const initials = name
    .split(' ')
    .filter(Boolean)
    .map((part) => part[0].toUpperCase());

  return count && count > 0
    ? initials.slice(0, count).join('')
    : initials.join('');
}

// ── Agent naming ──

/** Label to show for an agent: user-set display name (any script) or the
 * ASCII agentName. Mentions and API calls must keep using agentName. */
export function agentLabel(agent: { agentName: string; displayName?: string | null }): string {
  const displayName = agent.displayName?.trim();
  if (displayName) return displayName;
  return agent.agentName;
}

// ── Agent freshness ──

/** Threshold in ms — offline agents older than this are hidden from sidebar. */
const STALE_AGENT_THRESHOLD = 60 * 60 * 1000; // 1 hour

/** Returns true if agent should be visible in sidebar (online or recently seen). */
export function isRecentAgent(agent: { status: string; agentType?: string | null; lastHeartbeatAt: string | null }): boolean {
  if (agent.status === 'online') return true;
  if (!agent.lastHeartbeatAt) return false;
  const elapsed = Date.now() - new Date(agent.lastHeartbeatAt).getTime();
  return elapsed < STALE_AGENT_THRESHOLD;
}

