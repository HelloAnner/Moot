import { getPool } from "./pool.js";

const SCHEMA_SQL = `
-- 1. Users & Sessions
CREATE TABLE IF NOT EXISTS users (
  id TEXT PRIMARY KEY,
  email TEXT UNIQUE NOT NULL,
  name TEXT NOT NULL,
  role TEXT NOT NULL,
  avatar_color TEXT NOT NULL,
  is_super_admin BOOLEAN NOT NULL DEFAULT FALSE,
  password_hash TEXT NOT NULL,
  invite_token TEXT UNIQUE,
  mcp_token TEXT UNIQUE,
  member_key TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- Idempotent evolution for existing PostgreSQL 17 databases (invite links & MCP tokens)
ALTER TABLE users ADD COLUMN IF NOT EXISTS invite_token TEXT;
ALTER TABLE users ADD COLUMN IF NOT EXISTS mcp_token TEXT;
ALTER TABLE users ADD COLUMN IF NOT EXISTS member_key TEXT;
CREATE UNIQUE INDEX IF NOT EXISTS idx_users_invite_token ON users(invite_token) WHERE invite_token IS NOT NULL;
CREATE UNIQUE INDEX IF NOT EXISTS idx_users_mcp_token ON users(mcp_token) WHERE mcp_token IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_users_member_key ON users(member_key) WHERE member_key IS NOT NULL;

CREATE TABLE IF NOT EXISTS sessions (
  token TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  expires_at TIMESTAMPTZ NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_sessions_user ON sessions(user_id);

-- 2. Visual Space Aesthetic Configs
CREATE TABLE IF NOT EXISTS visual_space_configs (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  description TEXT NOT NULL DEFAULT '',
  is_active BOOLEAN NOT NULL DEFAULT FALSE,
  tokens JSONB NOT NULL DEFAULT '{}'::jsonb,
  motifs JSONB NOT NULL DEFAULT '[]'::jsonb,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 3. External Atomic Connectors Catalog
CREATE TABLE IF NOT EXISTS connectors (
  id TEXT PRIMARY KEY,
  category TEXT NOT NULL,
  name TEXT NOT NULL,
  tagline TEXT NOT NULL DEFAULT '',
  description TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL DEFAULT 'active',
  icon TEXT NOT NULL DEFAULT 'plug',
  accent TEXT NOT NULL DEFAULT 'cyan',
  config_schema JSONB NOT NULL DEFAULT '[]'::jsonb,
  output_schema JSONB NOT NULL DEFAULT '{}'::jsonb,
  default_config JSONB NOT NULL DEFAULT '{}'::jsonb,
  sample_payload JSONB NOT NULL DEFAULT '{}'::jsonb,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 4. Component Blueprints (Appearance Code + Structured Data Contract + Preview Mock)
CREATE TABLE IF NOT EXISTS component_blueprints (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  description TEXT NOT NULL DEFAULT '',
  is_builtin BOOLEAN NOT NULL DEFAULT FALSE,
  icon TEXT NOT NULL DEFAULT 'sparkles',
  accent TEXT NOT NULL DEFAULT 'blue',
  view_primitive TEXT NOT NULL DEFAULT 'custom',
  data_primitive TEXT NOT NULL DEFAULT 'storage:collection',
  data_model_kind TEXT NOT NULL DEFAULT 'collection',
  connector_type TEXT,
  allowed_scopes TEXT[] NOT NULL DEFAULT ARRAY['root']::text[],
  allowed_children TEXT[] NOT NULL DEFAULT ARRAY[]::text[],
  cardinality TEXT NOT NULL DEFAULT 'multi',
  default_title TEXT NOT NULL,
  default_subtitle TEXT,
  default_size JSONB,
  config_schema JSONB NOT NULL DEFAULT '[]'::jsonb,
  data_schema JSONB NOT NULL DEFAULT '{}'::jsonb,
  filling_instructions TEXT NOT NULL DEFAULT '',
  recommended_edges JSONB NOT NULL DEFAULT '[]'::jsonb,
  surface_code TEXT,
  interior_code TEXT,
  preview_mock JSONB NOT NULL DEFAULT '{}'::jsonb,
  agent_hint TEXT,
  version INTEGER NOT NULL DEFAULT 1,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 5. Projects
CREATE TABLE IF NOT EXISTS projects (
  id TEXT PRIMARY KEY,
  slug TEXT UNIQUE NOT NULL,
  name TEXT NOT NULL,
  tagline TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL DEFAULT 'active',
  tech_stack TEXT[] NOT NULL DEFAULT ARRAY[]::text[],
  repo_hint TEXT,
  members JSONB NOT NULL DEFAULT '[]'::jsonb,
  created_by TEXT NOT NULL,
  topology_version INTEGER NOT NULL DEFAULT 1,
  topology_summary TEXT NOT NULL DEFAULT '',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 6. Spatial Canvas Topology (Infinite Nesting)
CREATE TABLE IF NOT EXISTS canvas_nodes (
  id TEXT NOT NULL,
  project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  blueprint_id TEXT NOT NULL,
  parent_node_id TEXT,
  title TEXT NOT NULL,
  subtitle TEXT,
  accent TEXT,
  pos_x DOUBLE PRECISION NOT NULL DEFAULT 0,
  pos_y DOUBLE PRECISION NOT NULL DEFAULT 0,
  width INTEGER,
  height INTEGER,
  status TEXT NOT NULL DEFAULT 'materialized',
  upload_id TEXT,
  document_id TEXT,
  config JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (project_id, id)
);
CREATE INDEX IF NOT EXISTS idx_canvas_nodes_parent ON canvas_nodes(project_id, parent_node_id);

CREATE TABLE IF NOT EXISTS canvas_edges (
  id TEXT NOT NULL,
  project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  parent_node_id TEXT,
  from_node_id TEXT NOT NULL,
  to_node_id TEXT NOT NULL,
  label TEXT NOT NULL DEFAULT '',
  kind TEXT NOT NULL DEFAULT 'flow',
  color TEXT,
  dashed BOOLEAN NOT NULL DEFAULT FALSE,
  PRIMARY KEY (project_id, id)
);
CREATE INDEX IF NOT EXISTS idx_canvas_edges_parent ON canvas_edges(project_id, parent_node_id);

-- 7. Hierarchical Super-Long Document Storage
CREATE TABLE IF NOT EXISTS documents (
  id TEXT PRIMARY KEY,
  project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  node_id TEXT NOT NULL,
  title TEXT NOT NULL,
  summary TEXT NOT NULL DEFAULT '',
  toc JSONB NOT NULL DEFAULT '[]'::jsonb,
  section_count INTEGER NOT NULL DEFAULT 0,
  total_chars INTEGER NOT NULL DEFAULT 0,
  asset_count INTEGER NOT NULL DEFAULT 0,
  source_filename TEXT,
  version INTEGER NOT NULL DEFAULT 1,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (project_id, node_id)
);

CREATE TABLE IF NOT EXISTS document_sections (
  id TEXT PRIMARY KEY,
  document_id TEXT NOT NULL REFERENCES documents(id) ON DELETE CASCADE,
  parent_section_id TEXT,
  ord INTEGER NOT NULL,
  level INTEGER NOT NULL DEFAULT 1,
  heading TEXT NOT NULL,
  slug TEXT NOT NULL,
  summary TEXT NOT NULL DEFAULT '',
  content_md TEXT NOT NULL,
  char_count INTEGER NOT NULL DEFAULT 0,
  tsv TSVECTOR GENERATED ALWAYS AS (
    to_tsvector('simple', coalesce(heading, '') || ' ' || coalesce(content_md, ''))
  ) STORED,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_doc_sections_ord ON document_sections(document_id, ord);
CREATE INDEX IF NOT EXISTS idx_doc_sections_tsv ON document_sections USING GIN(tsv);

CREATE TABLE IF NOT EXISTS document_assets (
  id TEXT PRIMARY KEY,
  project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  document_id TEXT REFERENCES documents(id) ON DELETE CASCADE,
  rel_path TEXT NOT NULL,
  blob_key TEXT NOT NULL,
  mime_type TEXT NOT NULL,
  byte_size BIGINT NOT NULL DEFAULT 0,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_doc_assets_doc ON document_assets(project_id, document_id);

-- 8. Universal Large-File & Archive Uploads (Orchestrator Mode)
CREATE TABLE IF NOT EXISTS project_uploads (
  id TEXT PRIMARY KEY,
  project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  uploaded_by TEXT NOT NULL,
  scope_node_id TEXT,
  original_name TEXT NOT NULL,
  mime_type TEXT NOT NULL,
  byte_size BIGINT NOT NULL DEFAULT 0,
  is_archive BOOLEAN NOT NULL DEFAULT FALSE,
  blob_root TEXT NOT NULL,
  manifest JSONB NOT NULL DEFAULT '[]'::jsonb,
  summary TEXT NOT NULL DEFAULT '',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_project_uploads_proj ON project_uploads(project_id, created_at DESC);

-- Idempotent evolution for existing PostgreSQL 17 databases (dynamic drop-file document nodes)
ALTER TABLE canvas_nodes ADD COLUMN IF NOT EXISTS status TEXT NOT NULL DEFAULT 'materialized';
ALTER TABLE canvas_nodes ADD COLUMN IF NOT EXISTS upload_id TEXT REFERENCES project_uploads(id) ON DELETE SET NULL;
ALTER TABLE canvas_nodes ADD COLUMN IF NOT EXISTS document_id TEXT REFERENCES documents(id) ON DELETE SET NULL;
CREATE INDEX IF NOT EXISTS idx_canvas_nodes_upload ON canvas_nodes(project_id, upload_id) WHERE upload_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_canvas_nodes_doc ON canvas_nodes(project_id, document_id) WHERE document_id IS NOT NULL;

-- 9. Core Engineering Domain Tables
CREATE TABLE IF NOT EXISTS project_architecture (
  project_id TEXT PRIMARY KEY REFERENCES projects(id) ON DELETE CASCADE,
  version INTEGER NOT NULL DEFAULT 1,
  summary TEXT NOT NULL DEFAULT '',
  domains JSONB NOT NULL DEFAULT '[]'::jsonb,
  edges JSONB NOT NULL DEFAULT '[]'::jsonb,
  contracts_md TEXT NOT NULL DEFAULT '',
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS tasks (
  id TEXT NOT NULL,
  project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  handwritten_summary TEXT NOT NULL,
  assignee TEXT NOT NULL DEFAULT '待认领',
  status TEXT NOT NULL DEFAULT 'backlog',
  domain_id TEXT NOT NULL DEFAULT 'general',
  wave INTEGER NOT NULL DEFAULT 1,
  prd_refs TEXT[] NOT NULL DEFAULT ARRAY[]::text[],
  depends_on TEXT[] NOT NULL DEFAULT ARRAY[]::text[],
  blocks TEXT[] NOT NULL DEFAULT ARRAY[]::text[],
  owned_paths TEXT[] NOT NULL DEFAULT ARRAY[]::text[],
  shared_touchpoints TEXT[] NOT NULL DEFAULT ARRAY[]::text[],
  out_of_scope TEXT[] NOT NULL DEFAULT ARRAY[]::text[],
  contract_refs TEXT[] NOT NULL DEFAULT ARRAY[]::text[],
  body_md TEXT NOT NULL DEFAULT '',
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (project_id, id)
);
CREATE INDEX IF NOT EXISTS idx_tasks_owned_paths ON tasks USING GIN(owned_paths);
CREATE INDEX IF NOT EXISTS idx_tasks_shared_paths ON tasks USING GIN(shared_touchpoints);

CREATE TABLE IF NOT EXISTS mailbox_messages (
  id TEXT PRIMARY KEY,
  project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  recipient TEXT NOT NULL,
  kind TEXT NOT NULL,
  title TEXT NOT NULL,
  summary TEXT NOT NULL,
  body_md TEXT NOT NULL,
  related_task_ids TEXT[] NOT NULL DEFAULT ARRAY[]::text[],
  related_domain_ids TEXT[] NOT NULL DEFAULT ARRAY[]::text[],
  sender TEXT NOT NULL DEFAULT 'Moot',
  read_by TEXT[] NOT NULL DEFAULT ARRAY[]::text[],
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_mailbox_proj ON mailbox_messages(project_id, created_at DESC);

-- 10. Universal Structured Business Records for ALL Custom Moot-Generated Molecules
CREATE TABLE IF NOT EXISTS node_records (
  id TEXT PRIMARY KEY,
  project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  node_id TEXT NOT NULL,
  parent_record_id TEXT,
  record_kind TEXT NOT NULL DEFAULT 'card',
  group_key TEXT NOT NULL DEFAULT 'default',
  title TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'open',
  owner_name TEXT,
  summary TEXT NOT NULL DEFAULT '',
  body_md TEXT NOT NULL DEFAULT '',
  tags TEXT[] NOT NULL DEFAULT ARRAY[]::text[],
  payload JSONB NOT NULL DEFAULT '{}'::jsonb,
  ord INTEGER NOT NULL DEFAULT 0,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_node_records_lookup ON node_records(project_id, node_id, ord, created_at);
CREATE INDEX IF NOT EXISTS idx_node_records_payload ON node_records USING GIN(payload);

-- 11. External Connector Live Snapshots
CREATE TABLE IF NOT EXISTS connector_snapshots (
  project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  node_id TEXT NOT NULL,
  connector_type TEXT NOT NULL,
  payload JSONB NOT NULL DEFAULT '{}'::jsonb,
  status TEXT NOT NULL DEFAULT 'ok',
  error_message TEXT,
  synced_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (project_id, node_id)
);

-- 12. Moot Persistent Jobs, Memory, Chat History & Audit Logs
CREATE TABLE IF NOT EXISTS moot_jobs (
  id TEXT PRIMARY KEY,
  project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  target_key TEXT NOT NULL,
  scope TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'running',
  summary TEXT NOT NULL DEFAULT '',
  actor TEXT NOT NULL DEFAULT 'Anner',
  started_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  finished_at TIMESTAMPTZ
);
CREATE INDEX IF NOT EXISTS idx_moot_jobs_active ON moot_jobs(project_id, status);

CREATE TABLE IF NOT EXISTS moot_memory (
  project_id TEXT PRIMARY KEY REFERENCES projects(id) ON DELETE CASCADE,
  soul_md TEXT NOT NULL,
  memory_md TEXT NOT NULL,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS moot_audit_logs (
  id TEXT PRIMARY KEY,
  project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  actor TEXT NOT NULL,
  tool TEXT NOT NULL,
  summary TEXT NOT NULL,
  boards_affected TEXT[] NOT NULL DEFAULT ARRAY[]::text[],
  changed_files TEXT[] NOT NULL DEFAULT ARRAY[]::text[],
  before_snapshots JSONB,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_audit_proj ON moot_audit_logs(project_id, created_at DESC);

CREATE TABLE IF NOT EXISTS chat_turns (
  id TEXT PRIMARY KEY,
  project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  session_id TEXT NOT NULL DEFAULT 'main',
  role TEXT NOT NULL,
  sender_name TEXT,
  sender_id TEXT,
  active_board TEXT,
  focused_entity_id TEXT,
  text TEXT NOT NULL,
  tool_traces JSONB,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_chat_turns_session ON chat_turns(project_id, session_id, created_at);

-- 13. Immutable Multi-Layer DAG Snapshots (separate from active canvas_nodes/canvas_edges)
CREATE TABLE IF NOT EXISTS dag_snapshots (
  id TEXT PRIMARY KEY,
  project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  phase TEXT NOT NULL DEFAULT 'before',
  dag_hash TEXT NOT NULL,
  node_count INTEGER NOT NULL DEFAULT 0,
  edge_count INTEGER NOT NULL DEFAULT 0,
  topology_version INTEGER NOT NULL DEFAULT 1,
  snapshot JSONB NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_dag_snapshots_proj ON dag_snapshots(project_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_dag_snapshots_hash ON dag_snapshots(project_id, dag_hash);

-- 14. Complete Conversation Execution Traces (Canvas + Input + Tools + Before/After DAG Snapshots)
CREATE TABLE IF NOT EXISTS moot_conversation_traces (
  id TEXT PRIMARY KEY,
  job_id TEXT NOT NULL,
  project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  project_slug TEXT NOT NULL,
  session_id TEXT NOT NULL,
  actor_id TEXT,
  actor_name TEXT NOT NULL,
  canvas_kind TEXT NOT NULL DEFAULT 'root',
  canvas_node_id TEXT,
  canvas_title TEXT NOT NULL DEFAULT '',
  canvas_depth INTEGER NOT NULL DEFAULT 0,
  breadcrumb TEXT[] NOT NULL DEFAULT ARRAY[]::text[],
  focus_context JSONB NOT NULL DEFAULT '{}'::jsonb,
  user_input TEXT NOT NULL,
  decorated_prompt TEXT NOT NULL DEFAULT '',
  model_label TEXT,
  status TEXT NOT NULL DEFAULT 'running',
  assistant_output TEXT NOT NULL DEFAULT '',
  error_message TEXT,
  tool_calls JSONB NOT NULL DEFAULT '[]'::jsonb,
  blocked_calls JSONB NOT NULL DEFAULT '[]'::jsonb,
  mutated_boards TEXT[] NOT NULL DEFAULT ARRAY[]::text[],
  mutated_entity_ids TEXT[] NOT NULL DEFAULT ARRAY[]::text[],
  before_dag_snapshot_id TEXT REFERENCES dag_snapshots(id) ON DELETE SET NULL,
  after_dag_snapshot_id TEXT REFERENCES dag_snapshots(id) ON DELETE SET NULL,
  dag_changed BOOLEAN NOT NULL DEFAULT FALSE,
  dag_diff JSONB NOT NULL DEFAULT '{}'::jsonb,
  started_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  finished_at TIMESTAMPTZ,
  duration_ms INTEGER
);
CREATE INDEX IF NOT EXISTS idx_traces_proj ON moot_conversation_traces(project_id, started_at DESC);
CREATE INDEX IF NOT EXISTS idx_traces_canvas ON moot_conversation_traces(project_slug, canvas_node_id, started_at DESC);

-- 15. Distributed Exclusive Locks for Multi-User Public Board
CREATE TABLE IF NOT EXISTS moot_locks (
  resource_key TEXT PRIMARY KEY,
  project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  holder_user_id TEXT NOT NULL,
  holder_name TEXT NOT NULL,
  holder_source TEXT NOT NULL DEFAULT 'web',
  lease_token TEXT NOT NULL,
  reason TEXT NOT NULL DEFAULT '',
  acquired_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  expires_at TIMESTAMPTZ NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_moot_locks_proj_exp ON moot_locks(project_id, expires_at);

-- 16. PR Automated E2E Eval Gate Runs, Cases & Streaming Steps
CREATE TABLE IF NOT EXISTS pr_eval_runs (
  id TEXT PRIMARY KEY,
  project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  project_slug TEXT NOT NULL,
  node_id TEXT NOT NULL,
  pr_id TEXT NOT NULL,
  pr_title TEXT NOT NULL DEFAULT '',
  source_branch TEXT NOT NULL DEFAULT '',
  target_branch TEXT NOT NULL DEFAULT '',
  source_commit TEXT NOT NULL DEFAULT '',
  target_commit TEXT NOT NULL DEFAULT '',
  merge_commit TEXT,
  trigger_source TEXT NOT NULL DEFAULT 'manual',
  triggered_by TEXT NOT NULL DEFAULT 'system',
  tier_mode TEXT NOT NULL DEFAULT 'diff',
  status TEXT NOT NULL DEFAULT 'queued',
  phase_message TEXT NOT NULL DEFAULT '',
  changed_files JSONB NOT NULL DEFAULT '[]'::jsonb,
  summary JSONB NOT NULL DEFAULT '{}'::jsonb,
  runner_id TEXT,
  bitbucket_status_synced BOOLEAN NOT NULL DEFAULT FALSE,
  error_message TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  started_at TIMESTAMPTZ,
  finished_at TIMESTAMPTZ,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_pr_eval_runs_lookup
  ON pr_eval_runs(project_id, node_id, pr_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_pr_eval_runs_status
  ON pr_eval_runs(status, created_at ASC);

CREATE TABLE IF NOT EXISTS pr_eval_cases (
  id TEXT PRIMARY KEY,
  run_id TEXT NOT NULL REFERENCES pr_eval_runs(id) ON DELETE CASCADE,
  case_id TEXT NOT NULL,
  title TEXT NOT NULL,
  category TEXT NOT NULL DEFAULT 'e2e',
  tier TEXT NOT NULL DEFAULT 'tier1',
  match_reason TEXT NOT NULL DEFAULT '',
  command TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL DEFAULT 'queued',
  ord INTEGER NOT NULL DEFAULT 0,
  duration_ms INTEGER,
  metrics JSONB NOT NULL DEFAULT '{}'::jsonb,
  assertions JSONB NOT NULL DEFAULT '[]'::jsonb,
  error_summary TEXT,
  started_at TIMESTAMPTZ,
  finished_at TIMESTAMPTZ,
  UNIQUE(run_id, case_id)
);
ALTER TABLE pr_eval_cases ADD COLUMN IF NOT EXISTS stage INTEGER NOT NULL DEFAULT 0;
ALTER TABLE pr_eval_cases ADD COLUMN IF NOT EXISTS stage_label TEXT NOT NULL DEFAULT '';
ALTER TABLE pr_eval_cases ADD COLUMN IF NOT EXISTS depends_on JSONB NOT NULL DEFAULT '[]'::jsonb;
CREATE INDEX IF NOT EXISTS idx_pr_eval_cases_run ON pr_eval_cases(run_id, ord ASC);

CREATE TABLE IF NOT EXISTS pr_eval_steps (
  id BIGSERIAL PRIMARY KEY,
  run_id TEXT NOT NULL REFERENCES pr_eval_runs(id) ON DELETE CASCADE,
  case_id TEXT NOT NULL,
  step_no INTEGER NOT NULL DEFAULT 0,
  kind TEXT NOT NULL DEFAULT 'log',
  label TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'ok',
  duration_ms INTEGER,
  detail JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_pr_eval_steps_run_case ON pr_eval_steps(run_id, case_id, id ASC);

-- 17. Proactive Push Notifications (MCP Streamable HTTP SSE + Web SSE + Pull Cursor)
CREATE TABLE IF NOT EXISTS moot_notifications (
  id BIGSERIAL PRIMARY KEY,
  project_slug TEXT NOT NULL,
  kind TEXT NOT NULL,
  severity TEXT NOT NULL DEFAULT 'info',
  actor TEXT NOT NULL DEFAULT 'system',
  recipient TEXT NOT NULL DEFAULT 'broadcast',
  title TEXT NOT NULL,
  summary TEXT NOT NULL DEFAULT '',
  resource_uris TEXT[] NOT NULL DEFAULT ARRAY[]::text[],
  entity_ids TEXT[] NOT NULL DEFAULT ARRAY[]::text[],
  payload JSONB NOT NULL DEFAULT '{}'::jsonb,
  acked_by TEXT[] NOT NULL DEFAULT ARRAY[]::text[],
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_moot_notifications_proj ON moot_notifications(project_slug, id DESC);
CREATE INDEX IF NOT EXISTS idx_moot_notifications_created ON moot_notifications(id DESC);
`;

let schemaReadyPromise: Promise<void> | null = null;

export async function ensureDatabaseSchema(force = false): Promise<void> {
  if (!force && schemaReadyPromise) return schemaReadyPromise;
  schemaReadyPromise = (async () => {
    const pool = getPool();
    await pool.query(SCHEMA_SQL);
  })();
  try {
    await schemaReadyPromise;
  } catch (err) {
    schemaReadyPromise = null;
    throw err;
  }
}

export function resetSchemaCacheForTests(): void {
  schemaReadyPromise = null;
}
