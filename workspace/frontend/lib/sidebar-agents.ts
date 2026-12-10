import type { WorkspaceAgent } from './types';

export function isOwnedAgent(agent: WorkspaceAgent, email: string): boolean {
  const viewer = email.trim().toLowerCase();
  return !!viewer && agent.ownerEmail?.trim().toLowerCase() === viewer;
}

/** Owned agents and agents the server permits this viewer to contact directly. */
export function sidebarAgents(agents: WorkspaceAgent[], email: string) {
  const viewer = email.trim().toLowerCase();
  if (!viewer) return [];
  return agents.filter((agent) => agent.status !== 'removed' && (
    isOwnedAgent(agent, viewer) || agent.canStartThread === true
  )).sort((a, b) => Number(isOwnedAgent(b, viewer)) - Number(isOwnedAgent(a, viewer)));
}

/** Presence first, then the viewer's latest DM; each category has its own budget.
 * `total` also counts the category's offline agents, for the section's count. */
export function sidebarAgentGroups(agents: WorkspaceAgent[], email: string, conversations: import('./types').DMConversation[] = []) {
  const recency = new Map<string, number>();
  for (const conversation of conversations) {
    if (!conversation.agents.includes(`human:${email.trim().toLowerCase()}`)) continue;
    for (const address of conversation.agents) {
      if (address.startsWith('openagents:')) {
        const name = address.slice('openagents:'.length);
        recency.set(name, Math.max(recency.get(name) || 0, conversation.lastMessage.timestamp));
      }
    }
  }
  const roster = sidebarAgents(agents, email);
  const permitted = roster.filter(agent => agent.status === 'online').sort((a, b) =>
    (recency.get(b.agentName) || 0) - (recency.get(a.agentName) || 0) || a.agentName.localeCompare(b.agentName));
  return [true, false].map(owned => {
    const all = permitted.filter(agent => isOwnedAgent(agent, email) === owned);
    // Four of the viewer's own (about what people connect) and three shared:
    // at five each the agents pushed the members group below the fold.
    const shown = all.slice(0, owned ? 4 : 3);
    const total = roster.filter(agent => isOwnedAgent(agent, email) === owned).length;
    return { owned, all, shown, moreOnline: all.length - shown.length, total };
  });
}
