'use client';

import { createContext, useContext, useMemo, type ReactNode } from 'react';
import { cn } from '@/lib/utils';

/**
 * Agents are the only colour in the interface: each runtime gets a gradient
 * orb in its own hue (docs/design/moot-ui-mockup.html). Anything else — an
 * unknown runtime, a custom agent — gets a neutral grey orb.
 */
export type OrbKind = 'claude' | 'codex' | 'antigravity' | 'opencode' | 'neutral';

const ORB_GRADIENT: Record<OrbKind, string> = {
  claude: 'radial-gradient(circle at 30% 28%, #ffd6b8 0%, #ff9a62 38%, #e0553a 75%, #a8341f 100%)',
  codex: 'radial-gradient(circle at 30% 28%, #d4f4ff 0%, #5cc8f2 40%, #2a7fd9 78%, #1d4fa3 100%)',
  antigravity: 'radial-gradient(circle at 30% 28%, #eadcff 0%, #a47cff 40%, #6a3fe0 78%, #3d1fa0 100%)',
  opencode: 'radial-gradient(circle at 30% 28%, #e4ffd8 0%, #8be07a 40%, #34a85a 78%, #1d6b3c 100%)',
  neutral: 'radial-gradient(circle at 30% 28%, #f4f5f7 0%, #c9ccd2 40%, #8b909a 78%, #4a4e57 100%)',
};

const ORB_SHADE = 'inset 0 -2px 6px rgba(0,0,0,.18), inset 0 2px 4px rgba(255,255,255,.35)';

/** Agent name → runtime type, provided once by the workspace shell. */
const AgentTypesContext = createContext<ReadonlyMap<string, string | null>>(new Map());

export function AgentTypesProvider({ agents, children }: {
  agents: readonly { agentName: string; agentType: string | null }[];
  children: ReactNode;
}) {
  const key = agents.map(agent => `${agent.agentName}:${agent.agentType ?? ''}`).join('|');
  // eslint-disable-next-line react-hooks/exhaustive-deps -- keyed on the name/type pairs, not the array identity
  const types = useMemo(() => new Map(agents.map(agent => [agent.agentName.toLowerCase(), agent.agentType])), [key]);
  return <AgentTypesContext.Provider value={types}>{children}</AgentTypesContext.Provider>;
}

/** Which orb an agent gets: its runtime type when known, else a guess from its name. */
export function orbKind(name: string, agentType?: string | null): OrbKind {
  const source = `${agentType || ''} ${agentType ? '' : name}`.toLowerCase();
  if (source.includes('claude')) return 'claude';
  if (source.includes('codex')) return 'codex';
  if (source.includes('antigravity')) return 'antigravity';
  if (source.includes('opencode')) return 'opencode';
  return 'neutral';
}

interface AgentAvatarProps {
  name: string;
  /** Runtime type, when the caller has it; otherwise it is looked up by name. */
  agentType?: string | null;
  size?: number;
  status?: string;
  showStatus?: boolean;
  className?: string;
  square?: boolean;
}

export function AgentAvatar({ name, agentType, size = 28, status, showStatus = false, className, square = false }: AgentAvatarProps) {
  const types = useContext(AgentTypesContext);
  const bare = name.replace(/^openagents:/, '');
  const kind = orbKind(bare, agentType ?? types.get(bare.toLowerCase()));
  return (
    <div className={cn('relative shrink-0', className)} style={{ width: size, height: size }} data-orb={kind}>
      <div
        className={square ? 'rounded-lg' : 'rounded-full'}
        style={{ width: size, height: size, background: ORB_GRADIENT[kind], boxShadow: size >= 18 ? ORB_SHADE : undefined }}
      />
      {showStatus && (
        <span className={cn(
          'absolute -bottom-0.5 -right-0.5 rounded-full border-2 border-background',
          size >= 28 ? 'size-2.5' : 'size-2',
          // Same dots for everyone: green online, amber waiting for a person
          // (a pending approval), grey offline.
          status === 'online' ? 'bg-success'
            : status === 'waiting' ? 'bg-attention ring-2 ring-attention/30'
            : 'bg-muted-foreground/40'
        )} />
      )}
    </div>
  );
}
