'use client';
import { useCallback, useEffect, useState } from 'react';
import { toast } from 'sonner';
import { workspaceApi } from '@/lib/api';
import { useT } from '@/lib/i18n';
import { curatedModelsFitEndpoint } from '@/lib/model-picker';
import type { AgentCatalogModel, NodeCommand, WorkspaceAgent, WorkspaceNode } from '@/lib/types';

/**
 * Ask the agent's node which models its endpoint serves. The node holds the
 * key, so this is a node command, answered on the node's next heartbeat.
 */
async function listNodeAgentModels(
  nodeId: string,
  agentName: string,
  isCancelled: () => boolean,
): Promise<{ models: AgentCatalogModel[] | null; error: string | null }> {
  let commandId: string;
  try {
    commandId = (await workspaceApi.enqueueNodeCommand(nodeId, 'list_models', { name: agentName })).commandId;
  } catch (e) {
    return { models: null, error: e instanceof Error ? e.message : null };
  }
  for (let i = 0; i < 20 && !isCancelled(); i++) {
    await new Promise((r) => setTimeout(r, 1500));
    const cmds = await workspaceApi.listNodeCommands(nodeId).catch((): NodeCommand[] => []);
    const c = cmds.find((x) => x.commandId === commandId);
    if (!c || (c.status !== 'done' && c.status !== 'error')) continue;
    const models = (c.result?.data as { models?: AgentCatalogModel[] } | undefined)?.models || [];
    return c.result?.ok && models.length
      ? { models, error: null }
      : { models: null, error: c.result?.message || null };
  }
  return { models: null, error: null };
}

const chatOnly = (models: AgentCatalogModel[]) => models.filter((m) => (m.category ?? 'chat') === 'chat');

export function useAgentModelOptions({ agent, refreshWorkspace }: {
  agent: WorkspaceAgent | undefined;
  refreshWorkspace: () => Promise<unknown> | void;
}) {
  const t = useT();
  const [modelOptions, setModelOptions] = useState<AgentCatalogModel[] | null>(null);
  const [savingModel, setSavingModel] = useState(false);
  const agentType = agent?.agentType || null;
  const agentName = agent?.agentName || null;
  // Some node agents never read the model picked here (for example Gemini): their
  // CLI takes the model from the agent's own configuration. Saying "switches
  // on the next reply" for those was untrue, so the picker is only offered
  // where the registry says the adapter applies it.
  const [modelApplies, setModelApplies] = useState(true);
  // A node agent pointed at a relay or another vendor's endpoint can't use the
  // catalog's ids: picking one failed its next task. Its node reports the
  // endpoint host; when the catalog isn't that endpoint's, the node is asked
  // which models the endpoint serves, and failing that the model is typed.
  // A launcher too old to report a host keeps the catalog list.
  const [endpointHost, setEndpointHost] = useState<string | null>(null);
  const [catalogFits, setCatalogFits] = useState(true);
  const [liveModels, setLiveModels] = useState<AgentCatalogModel[] | null>(null);
  const [liveLoading, setLiveLoading] = useState(false);
  const [liveError, setLiveError] = useState<string | null>(null);
  // A node agent on its CLI's own sign-in (a ChatGPT or Claude subscription)
  // has no endpoint to list. Its node asks the CLI what that account is
  // offered and reports it on the roster; the catalog's list, kept by hand,
  // stays the fallback for a launcher that does not report one.
  const [accountModels, setAccountModels] = useState<AgentCatalogModel[] | null>(null);
  const [manualEntry, setManualEntry] = useState(false);
  const [modelLoadError, setModelLoadError] = useState<string | null>(null);
  const [modelReload, setModelReload] = useState(0);
  useEffect(() => {
    setModelOptions(null);
    setModelApplies(true);
    setEndpointHost(null);
    setCatalogFits(true);
    setLiveModels(null);
    setLiveLoading(false);
    setLiveError(null);
    setAccountModels(null);
    setManualEntry(false);
    setModelLoadError(null);
    if (!agentType || !agentName) return;
    let cancelled = false;
    const isCancelled = () => cancelled;
    const failed = (e: unknown) => {
      if (cancelled) return;
      setLiveLoading(false);
      setModelOptions([]);
      setModelLoadError(e instanceof Error ? e.message : String(e));
    };
    Promise.all([
      workspaceApi.getAgentCatalogDetail(agentType),
      workspaceApi.listNodes().catch((): WorkspaceNode[] => []),
    ]).then(async ([detail, nodes]) => {
      if (cancelled) return;
      setModelOptions(chatOnly(detail?.models || []));
      setModelApplies(detail?.workspace_model === true);
      if (detail?.workspace_model !== true) return;
      const node = nodes.find((n) => (n.agents || []).some((a) => a.name === agentName));
      const hosted = node?.agents.find((a) => a.name === agentName);
      const host = hosted?.baseUrlHost || null;
      if (!node || !host) {
        setAccountModels(hosted?.cliModels?.length ? hosted.cliModels : null);
        return;
      }
      const providers = detail?.models_provider
        ? await workspaceApi.getModelProviders().catch(() => [])
        : [];
      if (cancelled) return;
      setEndpointHost(host);
      const fits = curatedModelsFitEndpoint({
        baseUrlHost: host,
        modelsProvider: detail?.models_provider,
        providers,
      });
      setCatalogFits(fits);
      if (fits) return;
      setLiveLoading(true);
      const live = await listNodeAgentModels(node.nodeId, agentName, isCancelled);
      if (cancelled) return;
      setLiveLoading(false);
      setLiveModels(live.models);
      setLiveError(live.error);
    }).catch(failed);
    return () => { cancelled = true; };
  }, [agentType, agentName, modelReload]);

  const currentModel = agent?.model || '';
  const [modelDraft, setModelDraft] = useState(currentModel);
  useEffect(() => { setModelDraft(currentModel); }, [currentModel]);
  const pickerOptions = catalogFits ? (accountModels?.length ? accountModels : modelOptions) : liveModels;
  const modelLoading = modelOptions === null || liveLoading;
  const typeModel = modelApplies && !modelLoading && (
    manualEntry
    || Boolean(modelLoadError)
    || (pickerOptions?.length ?? 0) === 0
    || (!catalogFits && !liveModels?.length)
  );

  const handleModelChange = useCallback(async (value: string) => {
    if (!agent) return;
    setSavingModel(true);
    try {
      await workspaceApi.updateMember(agent.agentName, { model: value });
      await refreshWorkspace();
      toast.success(t('agents.modelSaved'));
    } catch {
      toast.error(t('agents.modelSaveFailed'));
    } finally {
      setSavingModel(false);
    }
  }, [agent, refreshWorkspace, t]);

  return {
    currentModel, modelDraft, setModelDraft, pickerOptions, modelLoading, typeModel,
    savingModel, modelApplies, endpointHost, catalogFits, liveModels, liveLoading, liveError,
    accountModels, setManualEntry, modelLoadError, reload: () => setModelReload((value) => value + 1),
    handleModelChange,
  };
}

export type AgentModelOptions = ReturnType<typeof useAgentModelOptions>;
