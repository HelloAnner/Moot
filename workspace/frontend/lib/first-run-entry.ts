export function hasAddedWorkspaceAgent(agents: readonly unknown[]): boolean {
  return agents.length > 0;
}

export function shouldOpenFirstRunOnboarding({
  needsFirstDevice,
  hasAgents,
  hasUserSessions,
  isDirectMessage,
  isWorkspaceLanding,
  viewMode,
}: {
  needsFirstDevice: boolean;
  hasAgents: boolean;
  hasUserSessions: boolean;
  isDirectMessage: boolean;
  isWorkspaceLanding: boolean;
  viewMode: string;
}): boolean {
  return needsFirstDevice && !hasAgents && !hasUserSessions && !isDirectMessage &&
    isWorkspaceLanding && viewMode === 'threads';
}
