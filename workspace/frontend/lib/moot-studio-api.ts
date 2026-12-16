import type {
  ActiveSpatialJob,
  AdminStudioSection,
  AtomicPrimitiveSpec,
  BlueprintAssemblyJob,
  BoardId,
  ChatTurnRecord,
  ComponentBlueprint,
  ConnectorCatalogItem,
  DocumentSection,
  DocumentSummary,
  DropCanvasFileResponse,
  NodeRecord,
  PrdUploadResult,
  ProjectMember,
  ProjectMeta,
  ProjectSnapshot,
  ProjectUploadRecord,
  PublicUser,
  SkillSummary,
  SpatialFlowNode,
  TaskMemo,
  TaskStatus,
  VisualSpaceConfig,
} from './moot-studio-types';

async function apiFetch<T>(url: string, init?: RequestInit): Promise<T> {
  const res = await fetch(url, {
    credentials: 'include',
    ...init,
    headers: {
      'Content-Type': 'application/json',
      ...(init?.headers || {}),
    },
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error(data?.error || `请求失败 (${res.status})`);
  }
  return data as T;
}

export const studioApi = {
  // Auth
  me: () => apiFetch<{ user: PublicUser | null }>('/v1/auth/me'),
  listMembers: () => apiFetch<{ members: PublicUser[] }>('/v1/auth/members'),
  login: (email: string, password: string) =>
    apiFetch<{ user: PublicUser; token: string }>('/v1/auth/login', {
      method: 'POST',
      body: JSON.stringify({ email, password }),
    }),
  register: (payload: { email: string; name: string; password: string; role?: string }) =>
    apiFetch<{ user: PublicUser; token: string }>('/v1/auth/register', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
  logout: () =>
    apiFetch<{ ok: boolean }>('/v1/auth/logout', {
      method: 'POST',
    }),

  // Projects (PostgreSQL + Blobs)
  listProjects: () => apiFetch<{ projects: ProjectMeta[] }>('/v1/projects'),
  createProject: (payload: {
    name: string;
    tagline?: string;
    techStack?: string[];
    repoHint?: string;
    members?: ProjectMember[];
    prdContent?: string;
    architectureNotes?: string;
    autoDesignWithMoot?: boolean;
  }) =>
    apiFetch<{ project: ProjectMeta; snapshot: ProjectSnapshot }>('/v1/projects', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
  getSnapshot: (slug: string) =>
    apiFetch<{ snapshot: ProjectSnapshot }>(`/v1/projects/${encodeURIComponent(slug)}/snapshot`),
  taskDownloadUrl: (slug: string, taskId: string) =>
    `/v1/projects/${encodeURIComponent(slug)}/tasks/${encodeURIComponent(taskId)}/download`,
  patchTask: (
    slug: string,
    taskId: string,
    patch: { status?: TaskStatus; assignee?: string; wave?: number; handwritten_summary?: string }
  ) =>
    apiFetch<{ task: TaskMemo }>(
      `/v1/projects/${encodeURIComponent(slug)}/tasks/${encodeURIComponent(taskId)}`,
      {
        method: 'PATCH',
        body: JSON.stringify(patch),
      }
    ),

  // Hierarchical Chunked Document APIs
  getDocumentOutline: (slug: string, nodeId = 'node-prd') =>
    apiFetch<{ document: DocumentSummary | null }>(
      `/v1/projects/${encodeURIComponent(slug)}/documents/${encodeURIComponent(nodeId)}/outline`
    ),
  listDocumentSections: (slug: string, nodeId = 'node-prd', offset = 0, limit = 40) =>
    apiFetch<{ document: DocumentSummary | null; sections: DocumentSection[]; total: number }>(
      `/v1/projects/${encodeURIComponent(slug)}/documents/${encodeURIComponent(nodeId)}/sections?offset=${offset}&limit=${limit}`
    ),
  getDocumentSection: (slug: string, nodeId: string, sectionIdOrSlug: string) =>
    apiFetch<{ section: DocumentSection }>(
      `/v1/projects/${encodeURIComponent(slug)}/documents/${encodeURIComponent(nodeId)}/sections/${encodeURIComponent(sectionIdOrSlug)}`
    ),
  searchDocumentSections: (slug: string, nodeId: string, q: string) =>
    apiFetch<{ query: string; hits: Array<{ section: DocumentSection; snippet: string }> }>(
      `/v1/projects/${encodeURIComponent(slug)}/documents/${encodeURIComponent(nodeId)}/search?q=${encodeURIComponent(q)}`
    ),
  getNodeRecords: (slug: string, nodeId: string) =>
    apiFetch<{ records: NodeRecord[] }>(
      `/v1/projects/${encodeURIComponent(slug)}/nodes/${encodeURIComponent(nodeId)}/records`
    ),
  listProjectUploads: (slug: string) =>
    apiFetch<{ uploads: ProjectUploadRecord[] }>(
      `/v1/projects/${encodeURIComponent(slug)}/uploads`
    ),

  uploadPrdFile: (
    slug: string,
    file: File,
    onProgress?: (percent: number, loadedBytes: number, totalBytes: number) => void,
    opts?: { scopeNodeId?: string; ingestAsDocumentNodeId?: string }
  ): Promise<{ upload: PrdUploadResult }> =>
    new Promise((resolve, reject) => {
      const xhr = new XMLHttpRequest();
      xhr.open('POST', `/v1/projects/${encodeURIComponent(slug)}/upload`);
      xhr.withCredentials = true;
      xhr.upload.onprogress = (ev) => {
        if (ev.lengthComputable && onProgress) {
          onProgress(Math.round((ev.loaded / ev.total) * 100), ev.loaded, ev.total);
        }
      };
      xhr.onload = () => {
        try {
          const parsed = JSON.parse(xhr.responseText || '{}');
          if (xhr.status >= 200 && xhr.status < 300) {
            resolve(parsed);
          } else {
            reject(new Error(parsed?.error || `上传失败 (${xhr.status})`));
          }
        } catch {
          reject(new Error(`上传失败 (${xhr.status})`));
        }
      };
      xhr.onerror = () => reject(new Error('网络中断，上传失败'));
      const form = new FormData();
      form.append('file', file);
      if (opts?.scopeNodeId) form.append('scopeNodeId', opts.scopeNodeId);
      if (opts?.ingestAsDocumentNodeId) {
        form.append('ingestAsDocumentNodeId', opts.ingestAsDocumentNodeId);
      }
      xhr.send(form);
    }),

  dropCanvasFile: (
    slug: string,
    file: File,
    opts?: {
      parentNodeId?: string | null;
      scope?: string;
      dropX?: number;
      dropY?: number;
    },
    onProgress?: (percent: number, loadedBytes: number, totalBytes: number) => void
  ): Promise<DropCanvasFileResponse> =>
    new Promise((resolve, reject) => {
      const xhr = new XMLHttpRequest();
      xhr.open('POST', `/v1/projects/${encodeURIComponent(slug)}/canvas/drop-file`);
      xhr.withCredentials = true;
      xhr.upload.onprogress = (ev) => {
        if (ev.lengthComputable && onProgress) {
          onProgress(Math.round((ev.loaded / ev.total) * 100), ev.loaded, ev.total);
        }
      };
      xhr.onload = () => {
        try {
          const parsed = JSON.parse(xhr.responseText || '{}');
          if (xhr.status >= 200 && xhr.status < 300) {
            resolve(parsed as DropCanvasFileResponse);
          } else {
            reject(new Error(parsed?.error || `拖入生成节点失败 (${xhr.status})`));
          }
        } catch {
          reject(new Error(`拖入生成节点失败 (${xhr.status})`));
        }
      };
      xhr.onerror = () => reject(new Error('网络中断，拖入文件失败'));
      const form = new FormData();
      form.append('file', file);
      if (opts?.parentNodeId) form.append('parentNodeId', opts.parentNodeId);
      if (opts?.scope) form.append('scope', opts.scope);
      if (typeof opts?.dropX === 'number' && Number.isFinite(opts.dropX)) {
        form.append('dropX', String(Math.round(opts.dropX)));
      }
      if (typeof opts?.dropY === 'number' && Number.isFinite(opts.dropY)) {
        form.append('dropY', String(Math.round(opts.dropY)));
      }
      xhr.send(form);
    }),

  patchCanvasNode: (
    slug: string,
    nodeId: string,
    patch: {
      title?: string;
      subtitle?: string;
      position?: { x: number; y: number };
      config?: Record<string, any>;
    }
  ) =>
    apiFetch<{ node: SpatialFlowNode }>(
      `/v1/projects/${encodeURIComponent(slug)}/canvas/nodes/${encodeURIComponent(nodeId)}`,
      {
        method: 'PATCH',
        body: JSON.stringify(patch),
      }
    ),

  deleteCanvasNode: (slug: string, nodeId: string) =>
    apiFetch<{ ok: boolean; deletedNodeId: string }>(
      `/v1/projects/${encodeURIComponent(slug)}/canvas/nodes/${encodeURIComponent(nodeId)}`,
      { method: 'DELETE' }
    ),

  autoLayoutCanvas: (
    slug: string,
    opts?: { parentNodeId?: string | null; force?: boolean }
  ) =>
    apiFetch<{
      ok: boolean;
      parentNodeId: string | null;
      mode: 'l0-root' | 'dag' | 'l2-domain';
      scope: 'root' | 'architecture' | 'domain' | 'subcanvas';
      updatedCount: number;
      nodes: Array<{ id: string; x: number; y: number; w: number; h: number }>;
    }>(`/v1/projects/${encodeURIComponent(slug)}/canvas/auto-layout`, {
      method: 'POST',
      body: JSON.stringify({
        parentNodeId: opts?.parentNodeId ?? null,
        force: opts?.force ?? true,
      }),
    }),

  markMailboxRead: (slug: string, letterId: string) =>
    apiFetch<{ ok: boolean }>(
      `/v1/projects/${encodeURIComponent(slug)}/mailbox/${encodeURIComponent(letterId)}/read`,
      { method: 'POST' }
    ),
  undoLastMutation: (slug: string) =>
    apiFetch<{ undone: { summary: string } | null; restoredFiles: string[] }>(
      `/v1/projects/${encodeURIComponent(slug)}/undo`,
      { method: 'POST' }
    ),
  updateConnectorConfig: (
    slug: string,
    nodeId: string,
    payload: { title?: string; config?: Record<string, any> }
  ) =>
    apiFetch<{ node: any; data: Record<string, any> | null }>(
      `/v1/projects/${encodeURIComponent(slug)}/connectors/${encodeURIComponent(nodeId)}/config`,
      {
        method: 'PATCH',
        body: JSON.stringify(payload),
      }
    ),
  syncConnector: (slug: string, nodeId: string) =>
    apiFetch<{ node: any; data: Record<string, any> }>(
      `/v1/projects/${encodeURIComponent(slug)}/connectors/${encodeURIComponent(nodeId)}/sync`,
      { method: 'POST' }
    ),

  // Moot Pi-Agent
  mootStatus: () =>
    apiFetch<{ ready: boolean; model?: string; skillCount: number; error?: string }>('/v1/moot/status'),
  listSkills: () => apiFetch<{ skills: SkillSummary[] }>('/v1/moot/skills'),
  registerSkill: (payload: { name: string; purpose: string; body: string; pack?: string }) =>
    apiFetch<{ skill: SkillSummary }>('/v1/moot/skills', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
  listActiveJobs: (slug: string) =>
    apiFetch<{ jobs: ActiveSpatialJob[] }>(
      `/v1/moot/projects/${encodeURIComponent(slug)}/jobs`
    ),
  getChatHistory: (slug: string, sessionId = 'main') =>
    apiFetch<{ messages: ChatTurnRecord[]; busy: boolean; jobs?: ActiveSpatialJob[] }>(
      `/v1/moot/projects/${encodeURIComponent(slug)}/history?sessionId=${encodeURIComponent(sessionId)}`
    ),
  sendChat: (
    slug: string,
    payload: {
      text: string;
      activeBoard?: BoardId;
      focusedEntityId?: string;
      focusContext?: {
        canvasKind?: string;
        canvasNodeId?: string;
        canvasTitle?: string;
        canvasDepth?: number;
        scopeType: string;
        scopeId?: string;
        scopeLabel?: string;
        breadcrumb?: string[];
        visibleItemIds?: string[];
      };
      mode?: 'auto' | 'steer' | 'followUp';
      attachedPrd?: string;
      attachedArchNotes?: string;
    }
  ) =>
    apiFetch<{
      accepted?: boolean;
      queued: boolean;
      queueType?: 'steer' | 'followUp';
      job?: ActiveSpatialJob;
      activeJobs?: ActiveSpatialJob[];
      turn?: ChatTurnRecord;
      modelLabel?: string;
    }>(`/v1/moot/projects/${encodeURIComponent(slug)}/chat`, {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
  resetChat: (slug: string, sessionId = 'main') =>
    apiFetch<{ ok: boolean }>(`/v1/moot/projects/${encodeURIComponent(slug)}/reset`, {
      method: 'POST',
      body: JSON.stringify({ sessionId }),
    }),

  // Super-Admin Global Config Mode (3 Pillars: Visual Space · Connectors · Blueprints)
  getAdminStudio: () =>
    apiFetch<{
      visualSpace: VisualSpaceConfig;
      connectors: ConnectorCatalogItem[];
      primitives: {
        all: AtomicPrimitiveSpec[];
        view: AtomicPrimitiveSpec[];
        data: AtomicPrimitiveSpec[];
      };
      blueprints: ComponentBlueprint[];
      activeJobs: BlueprintAssemblyJob[];
    }>('/v1/admin/studio'),
  assembleBlueprint: (payload: {
    text: string;
    section?: AdminStudioSection;
    targetBlueprintId?: string;
    targetConnectorId?: string;
  }) =>
    apiFetch<{
      accepted: boolean;
      job: BlueprintAssemblyJob;
      activeJobs: BlueprintAssemblyJob[];
    }>('/v1/admin/blueprints/assemble', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
  deleteBlueprint: (id: string) =>
    apiFetch<{ ok: boolean; blueprints: ComponentBlueprint[] }>(
      `/v1/admin/blueprints/${encodeURIComponent(id)}`,
      { method: 'DELETE' }
    ),
};
