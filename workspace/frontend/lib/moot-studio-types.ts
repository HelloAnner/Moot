export type TaskStatus =
  | 'backlog'
  | 'ready'
  | 'in_progress'
  | 'review_or_blocked'
  | 'done';

export type BoardId = 'chat' | 'tasks' | 'prd' | 'architecture' | 'mailbox' | 'topology';

export type ViewPrimitiveId =
  | 'custom'
  | 'spatial-graph'
  | 'floating-cluster'
  | 'gallery-doc'
  | 'focus-card'
  | 'stream-split'
  | 'connector-hub';

export type DataPrimitiveId =
  | 'storage:markdown'
  | 'storage:collection'
  | 'storage:graph'
  | 'storage:stream'
  | 'connector:bitbucket'
  | 'connector:webhook';

export type DataModelKind =
  | 'collection'
  | 'document'
  | 'graph'
  | 'stream'
  | 'connector'
  | 'metrics';

export interface AtomicPrimitiveSpec {
  id: ViewPrimitiveId | DataPrimitiveId;
  category: 'view' | 'data';
  name: string;
  tagline: string;
  description: string;
  accent: SpatialNodeAccent;
  bestFor: string[];
  configSchema?: NodeConfigFieldSpec[];
}

export type SpatialScope = string;
export type FlowNodeType = string;

export type SpatialNodeAccent =
  | 'blue'
  | 'emerald'
  | 'amber'
  | 'violet'
  | 'cyan'
  | 'slate'
  | 'rose';

export interface NodeConfigFieldSpec {
  key: string;
  label: string;
  placeholder: string;
  required?: boolean;
}

export interface BlueprintFieldSpec {
  key: string;
  label: string;
  type: 'string' | 'number' | 'boolean' | 'enum' | 'string[]' | 'markdown' | 'date' | 'url';
  required?: boolean;
  enumValues?: string[];
  description: string;
  example?: string;
}

export interface BlueprintDataSchema {
  recordKind: 'card' | 'metric' | 'event' | 'graph_node' | 'kv' | 'document' | 'connector';
  groupLabel?: string;
  allowedGroups?: string[];
  allowedStatuses?: string[];
  fields: BlueprintFieldSpec[];
}

export interface RecommendedEdgeSpec {
  direction: 'from' | 'to';
  peerType: string;
  label: string;
  kind: 'flow' | 'sync' | 'event' | 'feedback' | 'webhook';
  dashed?: boolean;
}

export interface ComponentBlueprint {
  id: string;
  type: string;
  name: string;
  label: string;
  description: string;
  builtin: boolean;
  icon: string;
  accent: SpatialNodeAccent;
  viewPrimitive: ViewPrimitiveId;
  dataPrimitive: DataPrimitiveId;
  dataModelKind: DataModelKind;
  connectorType?: string;
  allowedScopes: SpatialScope[];
  allowedChildren: string[];
  cardinality: 'singleton' | 'multi';
  defaultTitle: string;
  defaultSubtitle?: string;
  defaultAccent: SpatialNodeAccent;
  defaultSize?: { w: number; h: number };
  hasConnector?: boolean;
  configSchema: NodeConfigFieldSpec[];
  dataSchema: BlueprintDataSchema;
  fillingInstructions: string;
  cardFields?: Array<{ key: string; label: string }>;
  recommendedEdges?: RecommendedEdgeSpec[];
  surfaceCode?: string;
  interiorCode?: string;
  previewMock: Record<string, any>;
  version: number;
  agentHint?: string;
  createdAt?: string;
  updatedAt?: string;
}

export type NodeTypeSpec = ComponentBlueprint;

export interface VisualSpaceTokens {
  canvasBg: string;
  dotColor: string;
  dotGapPx: number;
  surfaceBg: string;
  surfaceRadiusPx: number;
  surfaceShadow: string;
  accentPrimary: string;
  glowPalette: string[];
  density: 'airy' | 'balanced' | 'compact';
  typographyScale: 'editorial' | 'studio' | 'crisp';
}

export interface VisualSpaceMotif {
  id: string;
  name: string;
  tagline: string;
  bestFor: string;
  layoutHint: string;
  accent: SpatialNodeAccent;
  previewKind: 'metrics-band' | 'floating-cards' | 'editorial-sheet' | 'pipeline-track' | 'dual-stream';
}

export interface VisualSpaceConfig {
  id: string;
  name: string;
  description: string;
  isActive: boolean;
  tokens: VisualSpaceTokens;
  motifs: VisualSpaceMotif[];
  updatedAt: string;
}

export interface ConnectorCatalogItem {
  id: string;
  category: 'code' | 'project' | 'docs' | 'ops';
  name: string;
  tagline: string;
  description: string;
  status: 'active' | 'planned';
  icon: string;
  accent: SpatialNodeAccent;
  configSchema: NodeConfigFieldSpec[];
  outputSchema: Record<string, string>;
  defaultConfig: Record<string, any>;
  samplePayload: Record<string, any>;
  updatedAt: string;
}

export type AdminStudioSection = 'visual-space' | 'connectors' | 'blueprints';

export interface BlueprintAssemblyJob {
  jobId: string;
  section: AdminStudioSection;
  actorName: string;
  targetBlueprintId?: string;
  targetConnectorId?: string;
  phase:
    | 'analyzing'
    | 'designing_schema'
    | 'crafting_ui'
    | 'seeding_preview'
    | 'completed'
    | 'error';
  statusLabel: string;
  assembledBlueprintIds: string[];
  startedAt: string;
}

export interface NodeRecord {
  id: string;
  projectId: string;
  nodeId: string;
  parentRecordId?: string | null;
  recordKind: 'card' | 'metric' | 'event' | 'graph_node' | 'graph_edge' | 'kv';
  groupKey: string;
  title: string;
  status: string;
  ownerName?: string;
  summary: string;
  bodyMd: string;
  tags: string[];
  payload: Record<string, any>;
  ord: number;
  createdAt: string;
  updatedAt: string;
}

export interface DocumentTocItem {
  id: string;
  parentSectionId: string | null;
  heading: string;
  level: number;
  ord: number;
  slug: string;
  summary: string;
  charCount: number;
}

export interface DocumentSummary {
  id: string;
  projectId: string;
  nodeId: string;
  title: string;
  summary: string;
  toc: DocumentTocItem[];
  sectionCount: number;
  totalChars: number;
  assetCount: number;
  sourceFilename?: string | null;
  version: number;
  updatedAt: string;
}

export interface DocumentSection {
  id: string;
  documentId: string;
  parentSectionId: string | null;
  ord: number;
  level: number;
  heading: string;
  slug: string;
  summary: string;
  contentMd: string;
  charCount: number;
  updatedAt: string;
}

export interface UploadManifestEntry {
  relPath: string;
  byteSize: number;
  mimeType: string;
  isText: boolean;
  preview?: string;
}

export interface ProjectUploadRecord {
  id: string;
  projectId: string;
  uploadedBy: string;
  scopeNodeId?: string | null;
  originalName: string;
  mimeType: string;
  byteSize: number;
  isArchive: boolean;
  blobRoot: string;
  manifest: UploadManifestEntry[];
  summary: string;
  createdAt: string;
}

export interface MoleculeCardItem {
  id: string;
  title: string;
  status: string;
  group?: string;
  owner?: string;
  summary?: string;
  body?: string;
  tags?: string[];
  dependsOn?: string[];
  fields?: Record<string, any>;
  updatedAt: string;
}

export interface MoleculeGraphNode {
  id: string;
  title: string;
  subtitle?: string;
  status?: string;
  accent?: SpatialNodeAccent;
  position: { x: number; y: number };
}

export interface MoleculeGraphEdge {
  id: string;
  from: string;
  to: string;
  label: string;
  dashed?: boolean;
}

export interface MoleculeStreamEntry {
  id: string;
  title: string;
  body: string;
  author?: string;
  tag?: string;
  createdAt: string;
}

export interface MoleculeNodeData {
  markdown?: string;
  items?: MoleculeCardItem[];
  graph?: { nodes: MoleculeGraphNode[]; edges: MoleculeGraphEdge[] };
  stream?: { entries: MoleculeStreamEntry[]; sideMarkdown?: string };
  updatedAt?: string;
}

export type SpatialNodeLifecycleStatus = 'analyzing' | 'materialized' | 'error';

export type DocumentCategory =
  | 'prd'
  | 'architecture'
  | 'design'
  | 'api_spec'
  | 'dev_note'
  | 'meeting'
  | 'reference';

export interface SpatialFlowNode {
  id: string;
  type: FlowNodeType;
  parentNodeId?: string | null;
  title: string;
  subtitle?: string;
  accent?: SpatialNodeAccent;
  position: { x: number; y: number };
  size?: { w: number; h: number };
  status?: SpatialNodeLifecycleStatus;
  uploadId?: string | null;
  documentId?: string | null;
  config?: Record<string, any>;
}

export interface SpatialFlowEdge {
  id: string;
  parentNodeId?: string | null;
  from: string;
  to: string;
  label: string;
  kind: 'flow' | 'sync' | 'event' | 'feedback' | 'webhook';
  color?: string;
  dashed?: boolean;
}

export interface CanvasTopologyDoc {
  version: number;
  summary: string;
  nodes: SpatialFlowNode[];
  edges: SpatialFlowEdge[];
  childNodes?: SpatialFlowNode[];
  childEdges?: SpatialFlowEdge[];
  updatedAt: string;
}

export interface BitbucketReviewer {
  name: string;
  slug?: string;
  approved: boolean;
  status: 'APPROVED' | 'NEEDS_WORK' | 'UNAPPROVED' | string;
}

export interface BitbucketPullRequest {
  id: string;
  title: string;
  state: 'OPEN' | 'MERGED' | 'DECLINED' | string;
  author: string;
  sourceBranch: string;
  targetBranch: string;
  sourceCommit?: string;
  targetCommit?: string;
  mergeOutcome?: string;
  url?: string;
  createdAt?: string;
  updatedAt?: string;
  commentCount?: number;
  reviewers?: BitbucketReviewer[];
  linkedTaskIds: string[];
}

export type PrEvalRunStatus =
  | 'queued'
  | 'merging'
  | 'preparing'
  | 'running'
  | 'passed'
  | 'failed'
  | 'conflict'
  | 'canceled'
  | 'superseded'
  | 'error';

export type PrEvalCaseStatus = 'queued' | 'running' | 'passed' | 'failed' | 'skipped';

export interface PrEvalAssertion {
  name: string;
  status: 'pass' | 'fail' | 'skip';
  durationMs?: number;
  message?: string;
}

export interface PrEvalCaseSummary {
  caseId: string;
  title: string;
  category: string;
  tier: string;
  stage: number;
  stageLabel: string;
  dependsOn: string[];
  matchReason: string;
  command: string;
  status: PrEvalCaseStatus;
  ord: number;
  durationMs: number | null;
  metrics: Record<string, any>;
  assertions: PrEvalAssertion[];
  errorSummary: string | null;
  startedAt: string | null;
  finishedAt: string | null;
}

export interface PrEvalStepRecord {
  id: number;
  runId: string;
  caseId: string;
  stepNo: number;
  kind: string;
  label: string;
  status: string;
  durationMs: number | null;
  detail: Record<string, any>;
  createdAt: string;
}

export interface PrEvalRunSummary {
  id: string;
  projectId: string;
  projectSlug: string;
  nodeId: string;
  prId: string;
  prTitle: string;
  sourceBranch: string;
  targetBranch: string;
  sourceCommit: string;
  targetCommit: string;
  mergeCommit: string | null;
  triggerSource: string;
  triggeredBy: string;
  tierMode: string;
  status: PrEvalRunStatus;
  phaseMessage: string;
  changedFiles: string[];
  summary: {
    total?: number;
    passed?: number;
    failed?: number;
    skipped?: number;
    running?: number;
    durationMs?: number;
    assertionsPassed?: number;
    assertionsFailed?: number;
  };
  runnerId: string | null;
  bitbucketStatusSynced: boolean;
  errorMessage: string | null;
  createdAt: string;
  startedAt: string | null;
  finishedAt: string | null;
  updatedAt: string;
  cases: PrEvalCaseSummary[];
}

export interface EvalRunnerStatus {
  online: boolean;
  runners: Array<{
    runnerId: string;
    host: string;
    concurrency: number;
    activeRunIds: string[];
    lastSeenAt: string;
  }>;
}

export interface BitbucketBranch {
  name: string;
  isDefault?: boolean;
  latestCommit?: string;
  latestCommitMessage?: string;
  latestCommitAuthor?: string;
  latestCommitAt?: string;
  associatedPrId?: string;
  associatedPrState?: 'OPEN' | 'MERGED' | 'DECLINED' | string;
  linkedTaskIds: string[];
}

export interface BitbucketCommit {
  hash: string;
  message: string;
  author: string;
  date?: string;
  branchHints?: string[];
  linkedTaskIds: string[];
}

export interface BitbucketRepoInfo {
  name: string;
  projectKey: string;
  slug: string;
  repoKind?: 'project' | 'user' | 'cloud';
  defaultBranch: string;
  browseUrl?: string;
  description?: string;
}

export interface BitbucketAuthSummary {
  hasToken: boolean;
  hasNodeToken: boolean;
  usingServerToken: boolean;
  authKind: 'bearer' | 'basic' | 'none';
  hasServerDefaultBaseUrl: boolean;
  serverDefaultBaseUrlHint?: string;
}

export interface BitbucketSyncCounts {
  branches: number;
  pullRequestsTotal: number;
  openPrs: number;
  mergedPrs: number;
  declinedPrs: number;
  commits: number;
}

export interface BitbucketSyncData {
  status: 'connected' | 'awaiting_config' | 'error';
  mode: 'cloud' | 'server';
  syncedAt: string;
  repoDisplay: string;
  defaultBranch: string;
  baseUrl?: string;
  browseUrl?: string;
  repo?: BitbucketRepoInfo;
  counts?: BitbucketSyncCounts;
  auth?: BitbucketAuthSummary;
  message?: string;
  pullRequests: BitbucketPullRequest[];
  branches: BitbucketBranch[];
  commits: BitbucketCommit[];
}

export type ArrangeMode = 'status' | 'domain' | 'assignee' | 'wave';

export type DomainColorToken =
  | 'linen'
  | 'amber'
  | 'sage'
  | 'terracotta'
  | 'slate'
  | 'ochre';

export type EdgeKind = 'api' | 'event' | 'data' | 'shared';

export type ComponentKind =
  | 'service'
  | 'ui'
  | 'store'
  | 'queue'
  | 'worker'
  | 'gateway'
  | 'contract';

export interface ArchitectureComponent {
  id: string;
  name: string;
  kind: ComponentKind;
  responsibility: string;
  code_paths: string[];
  supporting_task_ids: string[];
  position: { x: number; y: number };
}

export interface PrdUploadResult {
  upload?: ProjectUploadRecord;
  document?: DocumentSummary;
  kind: 'zip' | 'markdown' | 'image' | 'pdf' | 'spec' | 'file';
  fileName: string;
  fileExt?: string;
  sizeBytes: number;
  prdChars?: number;
  sections?: Array<{ id: string; title: string; level: number }>;
  imageCount: number;
  imagePaths: string[];
  primaryBlobKey?: string;
  inferredTitle?: string;
  summaryText: string;
}

export interface DropCanvasFileResponse {
  node: SpatialFlowNode;
  upload: PrdUploadResult;
  document: DocumentSummary | null;
  job: ActiveSpatialJob | null;
}

export interface ActiveSpatialJob {
  jobId: string;
  slug: string;
  senderName: string;
  scopeType: string;
  scopeId?: string;
  scopeLabel: string;
  boards: BoardId[];
  entityIds: string[];
  startedAt: string;
}

export interface SpatialFocusContext {
  canvasKind: SpatialView['kind'];
  canvasNodeId?: string;
  canvasTitle: string;
  canvasDepth: number;
  scopeType:
    | 'root'
    | 'graph'
    | 'prd'
    | 'document'
    | 'architecture'
    | 'domain'
    | 'component'
    | 'tasks'
    | 'task'
    | 'mailbox'
    | 'bitbucket'
    | 'molecule'
    | 'molecule_item';
  scopeId?: string;
  scopeLabel: string;
  breadcrumb: string[];
  visibleItemIds?: string[];
}

export type SpatialView =
  | { kind: 'root' }
  | { kind: 'graph' }
  | { kind: 'prd'; anchor?: string }
  | { kind: 'document'; nodeId: string; anchor?: string }
  | { kind: 'architecture' }
  | { kind: 'domain'; domainId: string }
  | { kind: 'tasks' }
  | { kind: 'task'; taskId: string }
  | { kind: 'mailbox'; initialTab?: 'mailbox' | 'contracts' }
  | { kind: 'bitbucket'; nodeId: string }
  | { kind: 'bitbucket_eval'; nodeId: string; prId: string; runId?: string }
  | { kind: 'molecule'; nodeId: string }
  | { kind: 'molecule_item'; nodeId: string; itemId: string };

export type MailboxLetterKind =
  | 'task_ready'
  | 'contract_or_prd_delta'
  | 'scope_conflict'
  | 'handoff_note'
  | 'system_welcome';

export interface PublicUser {
  id: string;
  email: string;
  name: string;
  role: string;
  avatarColor: string;
  isSuperAdmin?: boolean;
  memberKey?: string | null;
}

export interface ProjectMemberInvite {
  userId: string;
  memberKey?: string | null;
  name: string;
  displayName: string;
  email: string;
  role: string;
  specialty?: string;
  avatarColor: string;
  isSuperAdmin: boolean;
  inviteToken: string;
  invitePath: string;
}

export interface McpConfigResponse {
  user: PublicUser;
  mcpToken: string;
  mcpEndpointPath: string;
}

export type LockHolderSource = 'web' | 'mcp' | 'moot';

export interface ProjectLockInfo {
  resourceKey: string;
  projectId: string;
  projectSlug: string;
  holderUserId: string;
  holderName: string;
  holderSource: LockHolderSource;
  leaseToken?: string;
  reason: string;
  acquiredAt: string;
  expiresAt: string;
  remainingSec: number;
}

export interface ProjectMember {
  id: string;
  name: string;
  role: string;
  specialty?: string;
  avatarColor: string;
}

export interface ProjectMeta {
  id?: string;
  slug: string;
  name: string;
  tagline: string;
  status: 'active' | 'bootstrapping' | 'archived';
  techStack: string[];
  repoHint?: string;
  members: ProjectMember[];
  createdBy: string;
  createdAt: string;
  updatedAt: string;
}

export interface ArchitectureDomain {
  id: string;
  name: string;
  layer?: 'experience' | 'orchestration' | 'domain' | 'foundation';
  color_token: DomainColorToken;
  owner: string;
  responsibility: string;
  code_roots: string[];
  prd_refs: string[];
  position: { x: number; y: number };
  components?: ArchitectureComponent[];
  internal_edges?: ArchitectureEdge[];
}

export interface ArchitectureEdge {
  id: string;
  from: string;
  to: string;
  kind: EdgeKind;
  label: string;
  contract_ref?: string;
}

export interface ArchitectureDoc {
  version: number;
  updated_at: string;
  summary: string;
  domains: ArchitectureDomain[];
  edges: ArchitectureEdge[];
}

export interface TaskMemo {
  id: string;
  handwritten_summary: string;
  assignee: string;
  status: TaskStatus;
  domain_id: string;
  wave: number;
  prd_refs: string[];
  depends_on: string[];
  blocks: string[];
  owned_paths: string[];
  shared_touchpoints: string[];
  out_of_scope: string[];
  contract_refs: string[];
  updated_at: string;
  body: string;
  fileName: string;
}

export interface ScopeConflict {
  id: string;
  severity: 'high' | 'medium';
  taskA: string;
  assigneeA: string;
  taskB: string;
  assigneeB: string;
  overlappingPaths: string[];
  reason: string;
}

export interface MailboxLetter {
  id: string;
  recipient: string;
  kind: MailboxLetterKind;
  title: string;
  summary: string;
  body: string;
  relatedTaskIds: string[];
  relatedDomainIds: string[];
  from: string;
  createdAt: string;
  readBy: string[];
}

export interface AuditEvent {
  id: string;
  timestamp: string;
  actor: string;
  tool: string;
  summary: string;
  boardsAffected: BoardId[];
  changedFiles: string[];
}

export interface SkillSummary {
  id: string;
  name: string;
  pack: string;
  source: 'core' | 'external' | 'custom';
  purpose: string;
  filePath: string;
}

export interface ChatToolTrace {
  toolCallId: string;
  toolName: string;
  label: string;
  summary: string;
  isError?: boolean;
  boardsAffected?: BoardId[];
}

export interface ChatTurnRecord {
  id: string;
  role: 'user' | 'assistant';
  senderName?: string;
  senderId?: string;
  activeBoard?: BoardId;
  focusedEntityId?: string;
  text: string;
  toolTraces?: ChatToolTrace[];
  timestamp: string;
}

export interface ProjectSnapshot {
  meta: ProjectMeta;
  topology: CanvasTopologyDoc;
  nodeRegistry: ComponentBlueprint[];
  visualSpace?: VisualSpaceConfig;
  connectorData: Record<string, Record<string, any>>;
  nodeData: Record<string, MoleculeNodeData>;
  nodeRecords?: Record<string, NodeRecord[]>;
  documentSummaries?: Record<string, DocumentSummary>;
  uploads?: ProjectUploadRecord[];
  prd: string;
  architecture: ArchitectureDoc;
  contracts: string;
  tasks: TaskMemo[];
  conflicts: ScopeConflict[];
  mailbox: MailboxLetter[];
  unreadCount: number;
  memoryPreview: string;
  recentEvents: AuditEvent[];
  activeLocks?: ProjectLockInfo[];
}
