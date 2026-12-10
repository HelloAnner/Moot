'use client';
import { useMemo } from 'react';
import { useWorkspace } from '@/lib/workspace-context';
import { useT } from '@/lib/i18n';
import { workspaceApi } from '@/lib/api';
import { AgentSetup } from '@/components/agents/agent-setup';

export function WorkspaceAgentSetup(props: Omit<React.ComponentProps<typeof AgentSetup>, 'api' | 'extensions'>) {
  const { workspace, agents, refreshWorkspace } = useWorkspace();
  const t = useT();
  const takenNames = useMemo(() => agents.map((agent) => agent.agentName), [agents]);
  return <AgentSetup {...props} api={workspaceApi}
    contextLabel={<>{workspace?.name} · {t('connect.agentRunsOn', { device: props.node.name })}</>}
    extensions={{
      guided: true,
      takenNames,
      renameAgent: async (name, displayName) => {
        await workspaceApi.updateMember(name, { display_name: displayName });
        await refreshWorkspace();
      },
      setWorkspaceModel: async (name, model) => {
        await workspaceApi.updateMember(name, { model });
        await refreshWorkspace();
      },
    }} />;
}
