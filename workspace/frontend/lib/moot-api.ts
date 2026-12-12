import { getApiBaseUrl } from '@/lib/api-base';

export type RouterType = 'all_hands' | 'pr_review' | 'contract_sync' | 'incident_triage' | 'general';
export type AgentPolicy = 'confirm_before_act' | 'analyze_only' | 'human_only';
export type InboxStatus = 'pending' | 'in_flight' | 'archived';

export interface RouterStage {
  id: string;
  label: string;
}

export interface MootRouterInfo {
  id: Exclude<RouterType, 'all_hands'>;
  name: string;
  short: string;
  goal: string;
  stages: RouterStage[];
  defaultAnnouncement: string;
}

export interface MootSubjectMember {
  email: string;
  displayName: string;
  status: 'invited' | 'joined' | 'declined';
  boundAgentName: string | null;
  boundAgentLabel: string | null;
  boundAgentStatus: string | null;
  agentPolicy: AgentPolicy;
}

export interface MootSubject {
  id: string;
  channelName: string;
  title: string;
  routerType: RouterType;
  routerName: string;
  routerShort: string;
  stages: RouterStage[];
  stage: string;
  announcement: string;
  isAllHands: boolean;
  inviteToken: string;
  inviteUrl: string;
  createdBy: string;
  createdByName: string;
  createdAt: string | null;
  updatedAt: string | null;
  members: MootSubjectMember[];
  myBinding: MootSubjectMember | null;
}

export interface DecisionFormEntry {
  id: string;
  title: string;
  anchor?: string;
  risk?: 'high' | 'medium' | 'low' | string;
  summary: string;
  detail?: string;
  checked?: boolean;
}

export interface RouterTraceEntry {
  agent: string;
  owner: string;
  status: string;
  summary: string;
}

export interface MootInboxItem {
  id: string;
  subjectId: string | null;
  channelName: string | null;
  kind: 'subject_invite' | 'decision_form' | 'dispatch_track';
  status: InboxStatus;
  routerType: RouterType;
  routerName: string;
  routerShort: string;
  title: string;
  summary: string;
  payload: {
    invite_token?: string;
    router_goal?: string;
    stages?: RouterStage[];
    stage?: string;
    announcement?: string;
    instruction?: string;
    references?: string[];
    items?: DecisionFormEntry[];
    traces?: RouterTraceEntry[];
    decision?: 'approve' | 'reject';
    decision_note?: string;
    accepted?: boolean;
    bound_agent_name?: string | null;
    agent_policy?: AgentPolicy;
    approval_id?: string;
  };
  createdBy: string;
  createdByName: string;
  createdAt: string | null;
  resolvedAt: string | null;
}

export interface MootLocalAgent {
  agentName: string;
  displayName: string;
  agentType: string | null;
  status: string;
  ownerEmail: string | null;
  workingDir: string | null;
  model: string | null;
  nodeName: string | null;
}

export interface MootTeammate {
  email: string;
  displayName: string;
}

export interface MootBootstrapData {
  me: {
    email: string;
    displayName: string;
    role: string;
  };
  routers: MootRouterInfo[];
  subjects: MootSubject[];
  inbox: MootInboxItem[];
  teammates: MootTeammate[];
  myAgents: MootLocalAgent[];
}

export interface MootRouterSuggestion {
  routerName: string;
  instruction: string;
  references: string[];
  label: string;
}

export interface MootAuthContext {
  network: string;
  token?: string;
  bearerToken?: string;
}

const API_BASE = getApiBaseUrl();

async function mootFetch<T>(
  auth: MootAuthContext,
  path: string,
  init: RequestInit = {},
): Promise<T> {
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
    ...(init.headers as Record<string, string> | undefined),
  };
  if (auth.token) headers['X-Workspace-Token'] = auth.token;
  if (auth.bearerToken) headers['Authorization'] = `Bearer ${auth.bearerToken}`;

  const res = await fetch(`${API_BASE}${path}`, {
    ...init,
    headers,
    cache: 'no-store',
  });
  const json = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error(json?.message || json?.detail || `Request failed (${res.status})`);
  }
  return (json?.data ?? json) as T;
}

export const mootApi = {
  bootstrap(auth: MootAuthContext) {
    return mootFetch<MootBootstrapData>(
      auth,
      `/v1/moot/bootstrap?network=${encodeURIComponent(auth.network)}`,
    );
  },

  createSubject(
    auth: MootAuthContext,
    body: {
      title: string;
      routerType: Exclude<RouterType, 'all_hands'>;
      memberEmails: string[];
      announcement?: string;
      myAgentName?: string | null;
      myAgentPolicy?: AgentPolicy;
    },
  ) {
    return mootFetch<{ subject: MootSubject; invitedCount: number }>(
      auth,
      '/v1/moot/subjects',
      {
        method: 'POST',
        body: JSON.stringify({
          network: auth.network,
          title: body.title,
          router_type: body.routerType,
          member_emails: body.memberEmails,
          announcement: body.announcement,
          my_agent_name: body.myAgentName || null,
          my_agent_policy: body.myAgentPolicy || 'confirm_before_act',
        }),
      },
    );
  },

  invitePeople(auth: MootAuthContext, channelName: string, emails: string[]) {
    return mootFetch<{ invited: string[]; inviteUrl: string }>(
      auth,
      `/v1/moot/subjects/${encodeURIComponent(channelName)}/invite`,
      {
        method: 'POST',
        body: JSON.stringify({ network: auth.network, emails }),
      },
    );
  },

  previewInviteToken(auth: MootAuthContext, inviteToken: string) {
    return mootFetch<MootSubject>(
      auth,
      `/v1/moot/join/${encodeURIComponent(inviteToken)}?network=${encodeURIComponent(auth.network)}`,
    );
  },

  acceptInviteToken(
    auth: MootAuthContext,
    inviteToken: string,
    opts: { accept: boolean; boundAgentName?: string | null; agentPolicy?: AgentPolicy },
  ) {
    return mootFetch<{ accepted: boolean; channelName: string; boundAgentName: string | null }>(
      auth,
      `/v1/moot/join/${encodeURIComponent(inviteToken)}`,
      {
        method: 'POST',
        body: JSON.stringify({
          network: auth.network,
          accept: opts.accept,
          bound_agent_name: opts.boundAgentName || null,
          agent_policy: opts.agentPolicy || 'confirm_before_act',
        }),
      },
    );
  },

  respondInboxInvite(
    auth: MootAuthContext,
    itemId: string,
    opts: { accept: boolean; boundAgentName?: string | null; agentPolicy?: AgentPolicy },
  ) {
    return mootFetch<{ accepted: boolean; channelName: string; boundAgentName: string | null }>(
      auth,
      `/v1/moot/inbox/${encodeURIComponent(itemId)}/respond-invite`,
      {
        method: 'POST',
        body: JSON.stringify({
          network: auth.network,
          accept: opts.accept,
          bound_agent_name: opts.boundAgentName || null,
          agent_policy: opts.agentPolicy || 'confirm_before_act',
        }),
      },
    );
  },

  updateMyAgent(
    auth: MootAuthContext,
    channelName: string,
    boundAgentName: string | null,
    agentPolicy: AgentPolicy,
  ) {
    return mootFetch<{ boundAgentName: string | null; agentPolicy: AgentPolicy }>(
      auth,
      `/v1/moot/subjects/${encodeURIComponent(channelName)}/my-agent`,
      {
        method: 'PUT',
        body: JSON.stringify({
          network: auth.network,
          bound_agent_name: boundAgentName,
          agent_policy: agentPolicy,
        }),
      },
    );
  },

  updateAnnouncement(auth: MootAuthContext, channelName: string, announcement: string) {
    return mootFetch<{ announcement: string }>(
      auth,
      `/v1/moot/subjects/${encodeURIComponent(channelName)}/announcement`,
      {
        method: 'PUT',
        body: JSON.stringify({ network: auth.network, announcement }),
      },
    );
  },

  postMessage(auth: MootAuthContext, channelName: string, content: string) {
    return mootFetch<{
      dispatched: { stage: string; inboxItemIds: string[] } | null;
      suggestion: MootRouterSuggestion | null;
    }>(
      auth,
      `/v1/moot/subjects/${encodeURIComponent(channelName)}/messages`,
      {
        method: 'POST',
        body: JSON.stringify({ network: auth.network, content }),
      },
    );
  },

  dispatchRouter(
    auth: MootAuthContext,
    channelName: string,
    instruction: string,
    references: string[] = [],
  ) {
    return mootFetch<{ stage: string; inboxItemIds: string[] }>(
      auth,
      `/v1/moot/subjects/${encodeURIComponent(channelName)}/dispatch`,
      {
        method: 'POST',
        body: JSON.stringify({ network: auth.network, instruction, references }),
      },
    );
  },

  decideInboxForm(
    auth: MootAuthContext,
    itemId: string,
    opts: { decision: 'approve' | 'reject'; selectedItemIds: string[]; note?: string },
  ) {
    return mootFetch<{ id: string; status: string; decision: string }>(
      auth,
      `/v1/moot/inbox/${encodeURIComponent(itemId)}/decide`,
      {
        method: 'POST',
        body: JSON.stringify({
          network: auth.network,
          decision: opts.decision,
          selected_item_ids: opts.selectedItemIds,
          note: opts.note,
        }),
      },
    );
  },
};
