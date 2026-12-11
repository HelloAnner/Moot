'use client';
import { useState, useEffect, useMemo, useCallback, useRef } from 'react';
import { ArrowLeft, PanelLeftOpen } from 'lucide-react';
import { Spinner } from '@/components/ui/spinner';
import { useLayout, type DeviceSetupMethod } from '@/components/layout/layout-context';
import { WithTooltip } from '@/components/ui/with-tooltip';
import { useWorkspace } from '@/lib/workspace-context';
import { useRetryingLoad } from '@/hooks/use-retrying-load';
import { useT } from '@/lib/i18n';
import { workspaceApi } from '@/lib/api';
import { OnboardingPairingPanel } from './onboarding-pairing-panel';
import { OnboardingConnectionHero } from './onboarding-connection-hero';
import { withWorkspaceAgentInfo } from '@/lib/node-agent-labels';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { Empty, EmptyContent, EmptyDescription, EmptyHeader } from '@/components/ui/empty';
import type { AgentCatalogEntry, WorkspaceNode, PairingCode } from '@/lib/types';
import { NodesTab } from './nodes-tab';
const EMPTY_CATALOG: AgentCatalogEntry[] = [];

// ---------------------------------------------------------------------------
// Component
// ---------------------------------------------------------------------------

export function ConnectAgentView({
  autoPair = false,
  autoAddAgent = false,
  preferredNodeId,
  footer,
  onDismiss,
}: {
  autoPair?: boolean;
  autoAddAgent?: boolean;
  preferredNodeId?: string;
  footer?: React.ReactNode;
  onDismiss?: () => void;
} = {}) {
  const t = useT();
  const { openView, openMobileDetail, connectSetupRequest, editAgentPending, isSidebarOpen, setSidebarOpen, isMobile } = useLayout();
  const { workspace, agents, requestFirstThread } = useWorkspace();

  const deviceRequest = connectSetupRequest;
  const [pairingMethod, setPairingMethod] = useState<DeviceSetupMethod>(deviceRequest?.method ?? 'terminal');
  const pairingMethodRequest = useMemo(() => ({ method: pairingMethod }), [pairingMethod]);
  const appliedSetupRequest = useRef(connectSetupRequest);
  useEffect(() => {
    if (connectSetupRequest && connectSetupRequest !== appliedSetupRequest.current) {
      appliedSetupRequest.current = connectSetupRequest;
      setPairingMethod(connectSetupRequest.method);
    }
  }, [connectSetupRequest]);

  // Nodes (connect-a-node)
  const [nodes, setNodes] = useState<WorkspaceNode[]>([]);
  const [nodesLoading, setNodesLoading] = useState(false);
  // A list that could not load is not an empty one: say so, and offer a retry.
  const [nodesError, setNodesError] = useState(false);
  // True once a node load has finished (either way), so a request waiting on
  // the list can tell "no devices" from "not fetched yet".
  const [nodesLoaded, setNodesLoaded] = useState(false);
  const [pairing, setPairing] = useState<PairingCode | null>(null);
  const [pairingLoading, setPairingLoading] = useState(false);
  const [pairingError, setPairingError] = useState(false);

  // Loaded separately: the catalog needs no database, the other two do, and
  // one of them failing must not leave the add-agent gallery empty.
  const catalogLoad = useRetryingLoad(() => workspaceApi.getAgentCatalog(), EMPTY_CATALOG);
  const { data: catalog } = catalogLoad;
  // The view waits for the catalog's first attempt only. Retries and a final
  // failure show in the gallery itself, with a retry button.
  const [catalogSettled, setCatalogSettled] = useState(false);
  useEffect(() => {
    if (catalogLoad.status !== 'loading' || catalogLoad.failures > 0) setCatalogSettled(true);
  }, [catalogLoad.status, catalogLoad.failures]);
  const loading = !catalogSettled;
  const catalogState = { status: catalogLoad.status, retry: catalogLoad.retry };

  // --- Nodes ---------------------------------------------------------------

  // The daemon's roster names agents by handle and reports the device's own
  // model; the workspace's display name and model pick win, so merge them in.
  const labeledNodes = useMemo(() => withWorkspaceAgentInfo(nodes, agents), [nodes, agents]);

  const loadNodes = useCallback(async (showSpinner = false) => {
    if (showSpinner) setNodesLoading(true);
    try {
      const list = await workspaceApi.listNodes();
      setNodes(list);
      setNodesError(false);
    } catch {
      // A background poll keeps the last known list; a requested load reports.
      if (showSpinner) setNodesError(true);
    } finally {
      if (showSpinner) setNodesLoading(false);
      setNodesLoaded(true);
    }
  }, []);

  // Snapshot of node ids taken when a pairing code is generated, so we can tell
  // when a *new* node connects and auto-dismiss the pairing panel.
  const pairingBaselineRef = useRef<Set<string>>(new Set());
  const pairingAgentBaseline = useRef<Set<string>>(new Set());
  const [agentJoinNodeId, setAgentJoinNodeId] = useState<string | null>(null);
  const openFirstThread = useCallback((name: string) => {
    requestFirstThread(name, () => {
      openView('threads');
      openMobileDetail();
    });
  }, [requestFirstThread, openView, openMobileDetail]);

  // Load nodes when the tab is opened, then poll for live status while it's
  // visible. Poll faster (3s) while a pairing code is up so a freshly connected
  // node is detected almost immediately — the "we're watching" feel.
  useEffect(() => {
    loadNodes(true);
    const id = setInterval(() => loadNodes(false), pairing ? 3000 : 10000);
    return () => clearInterval(id);
  }, [loadNodes, pairing]);

  // When a node appears that wasn't there when the code was generated, the pair
  // succeeded → dismiss the panel; the new node is already in the list.
  const [pairedNodeId, setPairedNodeId] = useState<string | null>(null);
  const finishPairing = useCallback((nodeId: string | null) => {
    setPairing(null);
    setPairedNodeId(nodeId);
    toast.success(t('connect.nodeConnectedToast'));
  }, [t]);
  useEffect(() => {
    if (!pairing || pairingMethod === 'agent') return;
    const fresh = nodes.find((n) => !pairingBaselineRef.current.has(n.nodeId));
    if (fresh) finishPairing(fresh.nodeId);
  }, [nodes, pairing, pairingMethod, finishPairing]);
  // A device that was already paired keeps its node id, so also ask whether
  // the code itself was used (an agent joining from a machine already
  // connected here, the common case for `agn join`).
  useEffect(() => {
    if (!pairing || agentJoinNodeId) return;
    let cancelled = false;
    const id = setInterval(async () => {
      try {
        const status = await workspaceApi.getPairingCodeStatus(pairing.code);
        if (cancelled || !status.redeemed) return;
        if (pairingMethod === 'agent' && status.nodeId) setAgentJoinNodeId(status.nodeId);
        else finishPairing(status.nodeId);
        loadNodes(false);
      } catch { /* the node list keeps watching */ }
    }, 3000);
    return () => { cancelled = true; clearInterval(id); };
  }, [pairing, agentJoinNodeId, pairingMethod, finishPairing, loadNodes]);

  useEffect(() => {
    if (!agentJoinNodeId) return;
    const node = nodes.find((entry) => entry.nodeId === agentJoinNodeId && entry.status === 'online');
    const joined = node?.agents?.find((entry) =>
      !pairingAgentBaseline.current.has(entry.name) &&
      agents.some((agent) => agent.agentName === entry.name && agent.status === 'online'),
    );
    if (!joined) return;
    setAgentJoinNodeId(null);
    setPairing(null);
    openFirstThread(joined.name);
  }, [agentJoinNodeId, agents, nodes, openFirstThread]);

  const handleGeneratePairingCode = async () => {
    setPairingLoading(true);
    setPairingError(false);
    setAgentJoinNodeId(null);
    setPairedNodeId(null);
    try {
      pairingBaselineRef.current = new Set(nodes.map((n) => n.nodeId));
      pairingAgentBaseline.current = new Set([
        ...agents.map((agent) => agent.agentName),
        ...nodes.flatMap((node) => (node.agents ?? []).map((agent) => agent.name)),
      ]);
      const code = await workspaceApi.createPairingCode();
      setPairing(code);
    } catch (err: unknown) {
      setPairingError(true);
      const msg = err instanceof Error ? err.message : '';
      toast.error(/40[13]/.test(msg) ? t('connect.nodePairingForbidden') : t('connect.nodePairingFailed'));
    } finally {
      setPairingLoading(false);
    }
  };

  // First run starts on an empty device list. A user who chooses a specific
  // method can also request a code for an additional device or an agent on
  // a device that's already paired.
  const autoPairedRef = useRef(false);
  const attemptedDeviceRequest = useRef(deviceRequest && autoAddAgent ? deviceRequest : null);
  useEffect(() => {
    if (loading || nodesLoading || !nodesLoaded || nodesError || pairingLoading) return;
    if (deviceRequest && attemptedDeviceRequest.current !== deviceRequest) {
      attemptedDeviceRequest.current = deviceRequest;
      autoPairedRef.current = agents.length === 0;
      if (!pairing || agentJoinNodeId) void handleGeneratePairingCode();
      return;
    }
    if (!(autoPair || workspace?.needsFirstDevice === true) || autoPairedRef.current || deviceRequest) return;
    if (nodes.length > 0 || pairing) return;
    autoPairedRef.current = true;
    void handleGeneratePairingCode();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [autoPair, workspace?.needsFirstDevice, loading, nodesLoading, nodesLoaded, nodesError, nodes.length, pairing, pairingLoading, deviceRequest, agentJoinNodeId, agents]);

  const handleDismissPairing = () => {
    setAgentJoinNodeId(null);
    setPairingError(false);
    setPairing(null);
    loadNodes(true);
  };

  // An edit request still goes to the devices tab, which reports why it cannot
  // open the agent there; otherwise it would wait unseen until a later visit.
  const showFirstDeviceSetup = nodesLoaded && !nodesError && nodes.length === 0 &&
    (deviceRequest || autoPair || workspace?.needsFirstDevice === true) && !editAgentPending;
  const close = onDismiss ?? (() => openView('threads'));

  return (
    <div className="flex h-full flex-col bg-background">
      {!isMobile && (
        <header className="flex h-[54px] shrink-0 items-center justify-between gap-3 px-5">
          <div className="flex min-w-0 items-center gap-2">
            {!isSidebarOpen && (
              <WithTooltip label={t('nav.expandSidebar')}>
                <Button
                  type="button"
                  variant="ghost"
                  size="icon-sm"
                  onClick={() => setSidebarOpen(true)}
                  aria-label={t('nav.expandSidebar')}
                  className="-ml-1 rounded-full text-muted-foreground hover:bg-hover hover:text-foreground"
                >
                  <PanelLeftOpen className="size-4" />
                </Button>
              </WithTooltip>
            )}
            <h1 className="truncate font-serif text-[20px] font-normal tracking-[-0.015em] text-foreground">
              {agents.length > 0 ? t('nav.manageAgents') : t('nav.connectAgent')}
            </h1>
          </div>

          <Button
            type="button"
            variant="ghost"
            size="sm"
            onClick={close}
            className="gap-1.5 rounded-full text-xs text-muted-foreground hover:bg-hover hover:text-foreground"
          >
            <ArrowLeft className="size-3.5" />
            <span>{t('views.threads')}</span>
          </Button>
        </header>
      )}

      {showFirstDeviceSetup && (
        <div className="shrink-0">
          <OnboardingConnectionHero
            workspaceName={workspace?.name || t('nav.workspaceFallback')}
          />
        </div>
      )}

      <div className="flex-1 overflow-y-auto">
        {loading ? (
          <div className="flex items-center justify-center py-16 text-muted-foreground">
            <Spinner data-icon="inline-start" />
            <span className="text-xs">{t('common.loading')}</span>
          </div>
        ) : agentJoinNodeId ? (
          <div className="mx-auto max-w-lg space-y-4 px-5 py-12">
            <div role="status" className="space-y-2">
              <p className="font-medium">{t('connect.agentJoinWaiting')}</p>
              <p className="text-sm text-muted-foreground">{t('connect.agentJoinPairedHint')}</p>
            </div>
            <Button variant="outline" onClick={() => { handleDismissPairing(); close(); }}>{t('connect.nodeCancel')}</Button>
          </div>
        ) : showFirstDeviceSetup ? (
          <>
            <div id="onboarding-device-setup" className="mx-auto w-full max-w-3xl scroll-mt-8 flex flex-col gap-6 px-4 py-6 sm:px-6 sm:py-7">
              {pairing ? (
                <OnboardingPairingPanel pairing={pairing} onDismiss={() => { handleDismissPairing(); close(); }} onRegenerate={handleGeneratePairingCode} regenerating={pairingLoading} methodRequest={pairingMethodRequest} onMethodChange={setPairingMethod} />
              ) : pairingError ? (
                <Empty role="alert" className="border">
                  <EmptyHeader>
                    <EmptyDescription>{t('connect.nodePairingFailed')}</EmptyDescription>
                  </EmptyHeader>
                  <EmptyContent>
                    <Button variant="outline" onClick={handleGeneratePairingCode} disabled={pairingLoading}>
                      {t('common.retry')}
                    </Button>
                  </EmptyContent>
                </Empty>
              ) : pairingLoading || attemptedDeviceRequest.current !== deviceRequest ? (
                <div role="status" className="flex items-center justify-center gap-2 py-14 text-sm text-muted-foreground">
                  <Spinner />{t('connect.nodeGenerating')}
                </div>
              ) : (
                <Button className="self-start" onClick={handleGeneratePairingCode}>{t('onboarding.newPairingCode')}</Button>
              )}
              {footer}
            </div>
          </>
        ) : (
          <NodesTab
            nodes={labeledNodes}
            catalog={catalog}
            catalogState={catalogState}
            autoAddAgent={autoAddAgent || autoPairedRef.current}
            preferredNodeId={preferredNodeId}
            onFirstAgentCreated={openFirstThread}
            pairedNodeId={pairedNodeId}
            onAgentJoined={openFirstThread}
            loading={nodesLoading}
            loaded={nodesLoaded}
            loadFailed={nodesError}
            pairing={pairing}
            pairingMethodRequest={pairingMethodRequest}
            onPairingMethodChange={setPairingMethod}
            showPairingError={!!deviceRequest && pairingError}
            pairingLoading={pairingLoading}
            pairingError={pairingError}
            onGenerate={handleGeneratePairingCode}
            onDismissPairing={handleDismissPairing}
            onRefresh={() => loadNodes(true)}
          />
        )}
      </div>
    </div>
  );
}
