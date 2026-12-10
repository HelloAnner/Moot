"""Create the schema for a fresh Moot database."""

from alembic import op
import sqlalchemy as sa
from sqlalchemy.dialects import postgresql

revision = "001_moot_baseline"
down_revision = None
branch_labels = None
depends_on = None


def upgrade() -> None:
    """Create Moot tables and indexes."""
    op.create_table(
        'agents',
        sa.Column('agent_name', sa.Text(), nullable=False),
        sa.Column('display_name', sa.Text(), nullable=True),
        sa.Column('agent_type', sa.Text(), nullable=True),
        sa.Column('created_at', sa.DateTime(timezone=True), server_default=sa.text('NOW()'), nullable=True),
        sa.PrimaryKeyConstraint('agent_name')
    )
    op.create_table(
        'dm_pair_summaries',
        sa.Column('workspace_id', sa.UUID(as_uuid=False), nullable=False),
        sa.Column('agent_a', sa.Text(), nullable=False),
        sa.Column('agent_b', sa.Text(), nullable=False),
        sa.Column('msg_count', sa.BigInteger(), server_default=sa.text('0'), nullable=False),
        sa.Column('last_ts', sa.BigInteger(), server_default=sa.text('0'), nullable=False),
        sa.PrimaryKeyConstraint('workspace_id', 'agent_a', 'agent_b')
    )
    op.create_table(
        'dm_summary_backfills',
        sa.Column('workspace_id', sa.UUID(as_uuid=False), nullable=False),
        sa.Column('completed_at', sa.DateTime(timezone=True), server_default=sa.text('NOW()'), nullable=False),
        sa.PrimaryKeyConstraint('workspace_id')
    )
    op.create_table(
        'events',
        sa.Column('id', sa.Text(), nullable=False),
        sa.Column('network_id', sa.UUID(as_uuid=False), nullable=False),
        sa.Column('type', sa.Text(), nullable=False),
        sa.Column('source', sa.Text(), nullable=False),
        sa.Column('target', sa.Text(), nullable=False),
        sa.Column('payload', postgresql.JSONB(astext_type=sa.Text()), nullable=True),
        sa.Column('metadata', postgresql.JSONB(astext_type=sa.Text()), nullable=True),
        sa.Column('timestamp', sa.BigInteger(), nullable=False),
        sa.Column('visibility', sa.Text(), nullable=True),
        sa.Column('created_at', sa.DateTime(timezone=True), server_default=sa.text('NOW()'), nullable=True),
        sa.PrimaryKeyConstraint('id')
    )
    op.create_index('idx_events_channel_latest', 'events', ['network_id', 'target', sa.literal_column('timestamp DESC'), sa.literal_column('id DESC')], unique=False, postgresql_where=sa.text("target LIKE 'channel/%'"))
    op.create_index('idx_events_dm_history', 'events', ['network_id', 'source', 'target', sa.literal_column('timestamp DESC'), sa.literal_column('id DESC')], unique=False, postgresql_include=['visibility'], postgresql_where=sa.text("visibility = 'direct' AND type = 'workspace.message.posted'"), sqlite_where=sa.text("visibility = 'direct' AND type = 'workspace.message.posted'"))
    op.create_index('idx_events_human_message_created_at', 'events', ['created_at'], unique=False, postgresql_where=sa.text("type = 'workspace.message.posted' AND source LIKE 'human:%'"), sqlite_where=sa.text("type = 'workspace.message.posted' AND source LIKE 'human:%'"))
    op.create_index('idx_events_network_target', 'events', ['network_id', 'target'], unique=False)
    op.create_index('idx_events_network_timestamp', 'events', ['network_id', 'timestamp'], unique=False)
    op.create_index('idx_events_network_type', 'events', ['network_id', 'type'], unique=False)
    op.create_index('idx_events_network_type_target_ts', 'events', ['network_id', 'type', 'target', 'timestamp'], unique=False)
    op.create_index('idx_events_poll_control', 'events', ['network_id', sa.literal_column('timestamp DESC'), sa.literal_column('id DESC')], unique=False, postgresql_where=sa.text("type LIKE 'workspace.agent.control%'"))
    op.create_index('idx_events_poll_message', 'events', ['network_id', sa.literal_column('timestamp DESC'), sa.literal_column('id DESC')], unique=False, postgresql_where=sa.text("type LIKE 'workspace.message.posted%'"))
    op.create_index('idx_events_poll_tool_result', 'events', ['network_id', sa.literal_column('timestamp DESC'), sa.literal_column('id DESC')], unique=False, postgresql_where=sa.text("type LIKE 'workspace.tool_result%'"))
    op.create_table(
        'users',
        sa.Column('id', sa.UUID(as_uuid=False), server_default=sa.text('gen_random_uuid()'), nullable=False),
        sa.Column('email', sa.Text(), nullable=False),
        sa.Column('password_hash', sa.Text(), nullable=True),
        sa.Column('password_set_at', sa.DateTime(timezone=True), nullable=True),
        sa.Column('session_epoch', sa.Integer(), server_default=sa.text('0'), nullable=False),
        sa.Column('display_name', sa.Text(), nullable=True),
        sa.Column('avatar_url', sa.Text(), nullable=True),
        sa.Column('email_verified_at', sa.DateTime(timezone=True), nullable=True),
        sa.Column('created_at', sa.DateTime(timezone=True), server_default=sa.text('NOW()'), nullable=True),
        sa.Column('last_login_at', sa.DateTime(timezone=True), nullable=True),
        sa.PrimaryKeyConstraint('id'),
        sa.UniqueConstraint('email', name='uq_users_email')
    )
    op.create_table(
        'workspaces',
        sa.Column('id', sa.UUID(as_uuid=False), server_default=sa.text('gen_random_uuid()'), nullable=False),
        sa.Column('slug', sa.Text(), nullable=True),
        sa.Column('name', sa.Text(), nullable=False),
        sa.Column('creator_email', sa.Text(), nullable=True),
        sa.Column('password_hash', sa.Text(), nullable=True),
        sa.Column('require_login', sa.Boolean(), server_default=sa.text('TRUE'), nullable=False),
        sa.Column('legacy_machine_access', sa.Boolean(), server_default=sa.text('FALSE'), nullable=False),
        sa.Column('settings', postgresql.JSONB(astext_type=sa.Text()), nullable=True),
        sa.Column('status', sa.Text(), nullable=True),
        sa.Column('created_at', sa.DateTime(timezone=True), server_default=sa.text('NOW()'), nullable=True),
        sa.Column('last_activity_at', sa.DateTime(timezone=True), server_default=sa.text('NOW()'), nullable=True),
        sa.PrimaryKeyConstraint('id'),
        sa.UniqueConstraint('slug')
    )
    op.create_index('idx_workspaces_creator_email_lower', 'workspaces', [sa.literal_column('lower(creator_email)')], unique=False)
    op.create_table(
        'agent_grants',
        sa.Column('id', sa.Text(), nullable=False),
        sa.Column('workspace_id', sa.UUID(as_uuid=False), nullable=False),
        sa.Column('agent_name', sa.Text(), nullable=False),
        sa.Column('grantee_email', sa.Text(), nullable=False),
        sa.Column('granted_by', sa.Text(), nullable=True),
        sa.Column('note', sa.Text(), nullable=True),
        sa.Column('created_at', sa.DateTime(timezone=True), server_default=sa.text('NOW()'), nullable=True),
        sa.Column('revoked_at', sa.DateTime(timezone=True), nullable=True),
        sa.Column('revoked_by', sa.Text(), nullable=True),
        sa.ForeignKeyConstraint(['workspace_id'], ['workspaces.id'], ondelete='CASCADE'),
        sa.PrimaryKeyConstraint('id')
    )
    op.create_index('idx_agent_grants_agent', 'agent_grants', ['workspace_id', 'agent_name'], unique=False)
    op.create_index('idx_agent_grants_grantee', 'agent_grants', ['workspace_id', 'grantee_email'], unique=False)
    op.create_table(
        'agent_pins',
        sa.Column('workspace_id', sa.UUID(as_uuid=False), nullable=False),
        sa.Column('user_email', sa.Text(), nullable=False),
        sa.Column('agent_name', sa.Text(), nullable=False),
        sa.Column('created_at', sa.DateTime(timezone=True), server_default=sa.text('NOW()'), nullable=True),
        sa.ForeignKeyConstraint(['workspace_id'], ['workspaces.id'], ondelete='CASCADE'),
        sa.PrimaryKeyConstraint('workspace_id', 'user_email', 'agent_name')
    )
    op.create_table(
        'agent_skill_installations',
        sa.Column('workspace_id', sa.UUID(as_uuid=False), nullable=False),
        sa.Column('agent_name', sa.Text(), nullable=False),
        sa.Column('skill_id', sa.Text(), nullable=False),
        sa.Column('version_id', sa.Text(), nullable=True),
        sa.Column('state', sa.Text(), nullable=False),
        sa.Column('install_path', sa.Text(), nullable=True),
        sa.Column('error', sa.Text(), nullable=True),
        sa.Column('installed_at', sa.DateTime(timezone=True), nullable=True),
        sa.Column('updated_at', sa.DateTime(timezone=True), server_default=sa.text('NOW()'), nullable=True),
        sa.ForeignKeyConstraint(['workspace_id'], ['workspaces.id'], ondelete='CASCADE'),
        sa.PrimaryKeyConstraint('workspace_id', 'agent_name', 'skill_id')
    )
    op.create_index('idx_agent_skill_installations_skill', 'agent_skill_installations', ['skill_id', 'state'], unique=False)
    op.create_table(
        'approval_policies',
        sa.Column('id', sa.Text(), nullable=False),
        sa.Column('workspace_id', sa.UUID(as_uuid=False), nullable=False),
        sa.Column('channel_name', sa.Text(), server_default=sa.text("'*'"), nullable=False),
        sa.Column('rules', postgresql.JSONB(astext_type=sa.Text()), nullable=False),
        sa.Column('updated_by', sa.Text(), nullable=True),
        sa.Column('created_at', sa.DateTime(timezone=True), server_default=sa.text('NOW()'), nullable=True),
        sa.Column('updated_at', sa.DateTime(timezone=True), server_default=sa.text('NOW()'), nullable=True),
        sa.ForeignKeyConstraint(['workspace_id'], ['workspaces.id'], ondelete='CASCADE'),
        sa.PrimaryKeyConstraint('id'),
        sa.UniqueConstraint('workspace_id', 'channel_name', name='uq_approval_policies_ws_channel')
    )
    op.create_table(
        'approvals',
        sa.Column('id', sa.Text(), nullable=False),
        sa.Column('workspace_id', sa.UUID(as_uuid=False), nullable=False),
        sa.Column('channel_name', sa.Text(), nullable=False),
        sa.Column('requested_by', sa.Text(), nullable=False),
        sa.Column('kind', sa.Text(), nullable=False),
        sa.Column('action', sa.Text(), nullable=False),
        sa.Column('details', sa.Text(), nullable=True),
        sa.Column('risk', sa.Text(), nullable=True),
        sa.Column('required_role', sa.Text(), server_default=sa.text("'any'"), nullable=False),
        sa.Column('assignee_email', sa.Text(), nullable=True),
        sa.Column('policy_requirements', postgresql.JSONB(astext_type=sa.Text()), nullable=True),
        sa.Column('status', sa.Text(), server_default=sa.text("'pending'"), nullable=False),
        sa.Column('resolved_by', sa.Text(), nullable=True),
        sa.Column('resolved_by_role', sa.Text(), nullable=True),
        sa.Column('resolved_at', sa.DateTime(timezone=True), nullable=True),
        sa.Column('note', sa.Text(), nullable=True),
        sa.Column('request_event_id', sa.Text(), nullable=True),
        sa.Column('resolution_event_id', sa.Text(), nullable=True),
        sa.Column('expires_at', sa.DateTime(timezone=True), nullable=True),
        sa.Column('created_at', sa.DateTime(timezone=True), server_default=sa.text('NOW()'), nullable=True),
        sa.Column('updated_at', sa.DateTime(timezone=True), server_default=sa.text('NOW()'), nullable=True),
        sa.ForeignKeyConstraint(['workspace_id'], ['workspaces.id'], ondelete='CASCADE'),
        sa.PrimaryKeyConstraint('id')
    )
    op.create_index('idx_approvals_workspace_channel', 'approvals', ['workspace_id', 'channel_name'], unique=False)
    op.create_index('idx_approvals_workspace_status', 'approvals', ['workspace_id', 'status'], unique=False)
    op.create_table(
        'channel_briefs',
        sa.Column('workspace_id', sa.UUID(as_uuid=False), nullable=False),
        sa.Column('channel_name', sa.Text(), nullable=False),
        sa.Column('objective', sa.Text(), nullable=True),
        sa.Column('owner', sa.Text(), nullable=True),
        sa.Column('latest_result', sa.Text(), nullable=True),
        sa.Column('open_questions', postgresql.JSONB(astext_type=sa.Text()), nullable=True),
        sa.Column('next_step', sa.Text(), nullable=True),
        sa.Column('updated_by', sa.Text(), nullable=True),
        sa.Column('created_at', sa.DateTime(timezone=True), server_default=sa.text('NOW()'), nullable=True),
        sa.Column('updated_at', sa.DateTime(timezone=True), server_default=sa.text('NOW()'), nullable=True),
        sa.ForeignKeyConstraint(['workspace_id'], ['workspaces.id'], ondelete='CASCADE'),
        sa.PrimaryKeyConstraint('workspace_id', 'channel_name')
    )
    op.create_table(
        'channels',
        sa.Column('id', sa.UUID(as_uuid=False), server_default=sa.text('gen_random_uuid()'), nullable=False),
        sa.Column('workspace_id', sa.UUID(as_uuid=False), nullable=False),
        sa.Column('name', sa.Text(), nullable=False),
        sa.Column('icon', sa.Text(), nullable=True),
        sa.Column('pinned_artifact', postgresql.JSONB(astext_type=sa.Text()), nullable=True),
        sa.Column('title', sa.Text(), nullable=True),
        sa.Column('title_manually_set', sa.Boolean(), server_default=sa.text('FALSE'), nullable=True),
        sa.Column('created_by', sa.Text(), nullable=True),
        sa.Column('master_agent', sa.Text(), nullable=True),
        sa.Column('resume_from', sa.Text(), nullable=True),
        sa.Column('forked_from', sa.Text(), nullable=True),
        sa.Column('forked_at_event_id', sa.Text(), nullable=True),
        sa.Column('response_mode', sa.Text(), server_default=sa.text("'proactive'"), nullable=False),
        sa.Column('orchestration_instruction', sa.Text(), nullable=True),
        sa.Column('status', sa.Text(), nullable=True),
        sa.Column('is_channel', sa.Boolean(), server_default=sa.text('FALSE'), nullable=False),
        sa.Column('starred', sa.Boolean(), server_default=sa.text('FALSE'), nullable=True),
        sa.Column('last_event_at', sa.BigInteger(), nullable=True),
        sa.Column('visibility', sa.Text(), server_default=sa.text("'public'"), nullable=False),
        sa.Column('owner_email', sa.Text(), nullable=True),
        sa.Column('participants_can_invite', sa.Boolean(), server_default=sa.text('FALSE'), nullable=False),
        sa.Column('members_can_add_agents', sa.Boolean(), server_default=sa.text('TRUE'), nullable=False),
        sa.Column('director_email', sa.Text(), nullable=True),
        sa.Column('created_at', sa.DateTime(timezone=True), server_default=sa.text('NOW()'), nullable=True),
        sa.ForeignKeyConstraint(['workspace_id'], ['workspaces.id'], ondelete='CASCADE'),
        sa.PrimaryKeyConstraint('id')
    )
    op.create_index('idx_channels_status_last_event', 'channels', ['status', 'last_event_at'], unique=False)
    op.create_index('idx_channels_workspace_status', 'channels', ['workspace_id', 'status'], unique=False)
    op.create_index('idx_channels_workspace_visibility', 'channels', ['workspace_id', 'visibility'], unique=False)
    op.create_index('uq_channels_ws_name', 'channels', ['workspace_id', 'name'], unique=True)
    op.create_table(
        'direct_thread_links',
        sa.Column('id', sa.UUID(as_uuid=False), nullable=False),
        sa.Column('workspace_id', sa.UUID(as_uuid=False), nullable=False),
        sa.Column('session_key', sa.Text(), nullable=False),
        sa.ForeignKeyConstraint(['workspace_id'], ['workspaces.id'], ondelete='CASCADE'),
        sa.PrimaryKeyConstraint('id'),
        sa.UniqueConstraint('workspace_id', 'session_key', name='uq_direct_thread_link')
    )
    op.create_table(
        'files',
        sa.Column('id', sa.Text(), nullable=False),
        sa.Column('workspace_id', sa.UUID(as_uuid=False), nullable=False),
        sa.Column('filename', sa.Text(), nullable=False),
        sa.Column('content_type', sa.Text(), nullable=False),
        sa.Column('size', sa.Integer(), nullable=False),
        sa.Column('storage_key', sa.Text(), nullable=False),
        sa.Column('uploaded_by', sa.Text(), nullable=False),
        sa.Column('channel_name', sa.Text(), nullable=True),
        sa.Column('status', sa.Text(), nullable=False),
        sa.Column('owner', sa.Text(), nullable=True),
        sa.Column('visibility', sa.Text(), nullable=True),
        sa.Column('created_at', sa.DateTime(timezone=True), server_default=sa.text('NOW()'), nullable=True),
        sa.Column('deleted_at', sa.DateTime(timezone=True), nullable=True),
        sa.Column('trash_id', sa.Text(), nullable=True),
        sa.Column('trash_path', sa.Text(), nullable=True),
        sa.ForeignKeyConstraint(['workspace_id'], ['workspaces.id'], ondelete='CASCADE'),
        sa.PrimaryKeyConstraint('id')
    )
    op.create_index('idx_files_trash', 'files', ['workspace_id', 'trash_id'], unique=False)
    op.create_index('idx_files_workspace_status', 'files', ['workspace_id', 'status'], unique=False)
    op.create_table(
        'invitations',
        sa.Column('id', sa.UUID(as_uuid=False), server_default=sa.text('gen_random_uuid()'), nullable=False),
        sa.Column('workspace_id', sa.UUID(as_uuid=False), nullable=False),
        sa.Column('target_agent', sa.Text(), nullable=False),
        sa.Column('invite_token', sa.Text(), nullable=False),
        sa.Column('status', sa.Text(), nullable=True),
        sa.Column('created_at', sa.DateTime(timezone=True), server_default=sa.text('NOW()'), nullable=True),
        sa.Column('expires_at', sa.DateTime(timezone=True), nullable=False),
        sa.ForeignKeyConstraint(['workspace_id'], ['workspaces.id'], ondelete='CASCADE'),
        sa.PrimaryKeyConstraint('id'),
        sa.UniqueConstraint('invite_token')
    )
    op.create_table(
        'issue_boards',
        sa.Column('id', sa.Text(), nullable=False),
        sa.Column('workspace_id', sa.UUID(as_uuid=False), nullable=False),
        sa.Column('name', sa.Text(), nullable=False),
        sa.Column('created_by', sa.Text(), nullable=False),
        sa.Column('created_at', sa.DateTime(timezone=True), server_default=sa.text('NOW()'), nullable=True),
        sa.ForeignKeyConstraint(['workspace_id'], ['workspaces.id'], ondelete='CASCADE'),
        sa.PrimaryKeyConstraint('id')
    )
    op.create_index('idx_issue_boards_workspace', 'issue_boards', ['workspace_id'], unique=False)
    op.create_table(
        'knowledge_entries',
        sa.Column('id', sa.Text(), nullable=False),
        sa.Column('workspace_id', sa.UUID(as_uuid=False), nullable=False),
        sa.Column('folder_path', sa.Text(), server_default='', nullable=False),
        sa.Column('slug', sa.Text(), nullable=False),
        sa.Column('title', sa.Text(), nullable=False),
        sa.Column('description', sa.Text(), nullable=True),
        sa.Column('storage_key', sa.Text(), nullable=True),
        sa.Column('content_size', sa.Integer(), nullable=True),
        sa.Column('created_by', sa.Text(), nullable=False),
        sa.Column('updated_by', sa.Text(), nullable=True),
        sa.Column('status', sa.Text(), nullable=False),
        sa.Column('owner', sa.Text(), nullable=True),
        sa.Column('visibility', sa.Text(), nullable=True),
        sa.Column('created_at', sa.DateTime(timezone=True), server_default=sa.text('NOW()'), nullable=True),
        sa.Column('updated_at', sa.DateTime(timezone=True), server_default=sa.text('NOW()'), nullable=True),
        sa.ForeignKeyConstraint(['workspace_id'], ['workspaces.id'], ondelete='CASCADE'),
        sa.PrimaryKeyConstraint('id'),
        sa.UniqueConstraint('workspace_id', 'slug', name='uq_knowledge_workspace_slug')
    )
    op.create_index('idx_knowledge_workspace_status', 'knowledge_entries', ['workspace_id', 'status'], unique=False)
    op.create_table(
        'knowledge_folders',
        sa.Column('workspace_id', sa.UUID(as_uuid=False), nullable=False),
        sa.Column('path', sa.Text(), nullable=False),
        sa.ForeignKeyConstraint(['workspace_id'], ['workspaces.id'], ondelete='CASCADE'),
        sa.PrimaryKeyConstraint('workspace_id', 'path')
    )
    op.create_table(
        'message_reactions',
        sa.Column('event_id', sa.Text(), nullable=False),
        sa.Column('user_email', sa.Text(), nullable=False),
        sa.Column('emoji', sa.Text(), nullable=False),
        sa.Column('created_at', sa.DateTime(timezone=True), server_default=sa.text('NOW()'), nullable=True),
        sa.ForeignKeyConstraint(['event_id'], ['events.id'], ondelete='CASCADE'),
        sa.PrimaryKeyConstraint('event_id', 'user_email', 'emoji')
    )
    op.create_table(
        'node_pairing_codes',
        sa.Column('code', sa.Text(), nullable=False),
        sa.Column('workspace_id', sa.UUID(as_uuid=False), nullable=False),
        sa.Column('created_by', sa.Text(), nullable=True),
        sa.Column('created_at', sa.DateTime(timezone=True), server_default=sa.text('NOW()'), nullable=True),
        sa.Column('expires_at', sa.DateTime(timezone=True), nullable=False),
        sa.Column('redeemed_at', sa.DateTime(timezone=True), nullable=True),
        sa.Column('node_id', sa.UUID(as_uuid=False), nullable=True),
        sa.ForeignKeyConstraint(['workspace_id'], ['workspaces.id'], ondelete='CASCADE'),
        sa.PrimaryKeyConstraint('code')
    )
    op.create_index('idx_pairing_workspace', 'node_pairing_codes', ['workspace_id'], unique=False)
    op.create_table(
        'nodes',
        sa.Column('id', sa.UUID(as_uuid=False), server_default=sa.text('gen_random_uuid()'), nullable=False),
        sa.Column('workspace_id', sa.UUID(as_uuid=False), nullable=False),
        sa.Column('owner_email', sa.Text(), nullable=True),
        sa.Column('legacy_workspace_token', sa.Boolean(), server_default=sa.text('FALSE'), nullable=False),
        sa.Column('node_key', sa.Text(), nullable=False),
        sa.Column('token', sa.Text(), nullable=True),
        sa.Column('scope_channel', sa.Text(), nullable=True),
        sa.Column('scope_agent', sa.Text(), nullable=True),
        sa.Column('name', sa.Text(), nullable=True),
        sa.Column('hostname', sa.Text(), nullable=True),
        sa.Column('device_type', sa.Text(), nullable=True),
        sa.Column('os', sa.Text(), nullable=True),
        sa.Column('launcher_version', sa.Text(), nullable=True),
        sa.Column('status', sa.Text(), nullable=True),
        sa.Column('last_heartbeat', sa.DateTime(timezone=True), nullable=True),
        sa.Column('agents', postgresql.JSONB(astext_type=sa.Text()), nullable=True),
        sa.Column('runtimes', postgresql.JSONB(astext_type=sa.Text()), nullable=True),
        sa.Column('fs', postgresql.JSONB(astext_type=sa.Text()), nullable=True),
        sa.Column('created_at', sa.DateTime(timezone=True), server_default=sa.text('NOW()'), nullable=True),
        sa.ForeignKeyConstraint(['workspace_id'], ['workspaces.id'], ondelete='CASCADE'),
        sa.PrimaryKeyConstraint('id'),
        sa.UniqueConstraint('workspace_id', 'node_key', 'owner_email', name='uq_node_workspace_key_owner')
    )
    op.create_index('idx_nodes_workspace', 'nodes', ['workspace_id'], unique=False)
    op.create_index(op.f('ix_nodes_owner_email'), 'nodes', ['owner_email'], unique=False)
    op.create_index(op.f('ix_nodes_token'), 'nodes', ['token'], unique=True)
    op.create_table(
        'notifications',
        sa.Column('id', sa.Text(), nullable=False),
        sa.Column('workspace_id', sa.UUID(as_uuid=False), nullable=False),
        sa.Column('created_by', sa.Text(), nullable=False),
        sa.Column('title', sa.Text(), nullable=False),
        sa.Column('message', sa.Text(), nullable=False),
        sa.Column('priority', sa.Text(), nullable=False),
        sa.Column('is_read', sa.Boolean(), server_default=sa.text('FALSE'), nullable=True),
        sa.Column('channel_name', sa.Text(), nullable=True),
        sa.Column('thread_id', sa.Text(), nullable=True),
        sa.Column('link_url', sa.Text(), nullable=True),
        sa.Column('status', sa.Text(), nullable=False),
        sa.Column('created_at', sa.DateTime(timezone=True), server_default=sa.text('NOW()'), nullable=True),
        sa.Column('read_at', sa.DateTime(timezone=True), nullable=True),
        sa.Column('recipient_email', sa.Text(), nullable=True),
        sa.Column('kind', sa.Text(), nullable=True),
        sa.Column('action_ref', sa.Text(), nullable=True),
        sa.ForeignKeyConstraint(['workspace_id'], ['workspaces.id'], ondelete='CASCADE'),
        sa.PrimaryKeyConstraint('id')
    )
    op.create_index('idx_notifications_created_at', 'notifications', ['created_at'], unique=False)
    op.create_index('idx_notifications_recipient', 'notifications', ['workspace_id', 'recipient_email'], unique=False)
    op.create_index('idx_notifications_workspace_read', 'notifications', ['workspace_id', 'is_read'], unique=False)
    op.create_index('idx_notifications_workspace_status', 'notifications', ['workspace_id', 'status'], unique=False)
    op.create_table(
        'personal_settings',
        sa.Column('workspace_id', sa.UUID(as_uuid=False), nullable=False),
        sa.Column('user_email', sa.Text(), nullable=False),
        sa.Column('key', sa.Text(), nullable=False),
        sa.Column('value', postgresql.JSONB(astext_type=sa.Text()), nullable=False),
        sa.Column('updated_at', sa.DateTime(timezone=True), server_default=sa.text('NOW()'), nullable=True),
        sa.ForeignKeyConstraint(['workspace_id'], ['workspaces.id'], ondelete='CASCADE'),
        sa.PrimaryKeyConstraint('workspace_id', 'user_email', 'key')
    )
    op.create_table(
        'read_markers',
        sa.Column('workspace_id', sa.UUID(as_uuid=False), nullable=False),
        sa.Column('user_email', sa.Text(), nullable=False),
        sa.Column('session_id', sa.Text(), nullable=False),
        sa.Column('read_at', sa.BigInteger(), nullable=False),
        sa.Column('updated_at', sa.BigInteger(), nullable=False),
        sa.ForeignKeyConstraint(['workspace_id'], ['workspaces.id'], ondelete='CASCADE'),
        sa.PrimaryKeyConstraint('workspace_id', 'user_email', 'session_id')
    )
    op.create_table(
        'resource_grants',
        sa.Column('id', sa.Text(), nullable=False),
        sa.Column('workspace_id', sa.UUID(as_uuid=False), nullable=False),
        sa.Column('resource_kind', sa.Text(), nullable=False),
        sa.Column('resource_id', sa.Text(), nullable=False),
        sa.Column('grantee_kind', sa.Text(), nullable=False),
        sa.Column('grantee_id', sa.Text(), nullable=False),
        sa.Column('rights', postgresql.JSONB(astext_type=sa.Text()), nullable=False),
        sa.Column('scope', postgresql.JSONB(astext_type=sa.Text()), nullable=True),
        sa.Column('expires_at', sa.DateTime(timezone=True), nullable=True),
        sa.Column('budget', sa.Numeric(), nullable=True),
        sa.Column('granted_by', sa.Text(), nullable=True),
        sa.Column('note', sa.Text(), nullable=True),
        sa.Column('created_at', sa.DateTime(timezone=True), server_default=sa.text('NOW()'), nullable=True),
        sa.Column('revoked_at', sa.DateTime(timezone=True), nullable=True),
        sa.Column('revoked_by', sa.Text(), nullable=True),
        sa.ForeignKeyConstraint(['workspace_id'], ['workspaces.id'], ondelete='CASCADE'),
        sa.PrimaryKeyConstraint('id')
    )
    op.create_index('idx_resource_grants_grantee', 'resource_grants', ['workspace_id', 'grantee_kind', 'grantee_id'], unique=False)
    op.create_index('idx_resource_grants_resource', 'resource_grants', ['workspace_id', 'resource_kind', 'resource_id'], unique=False)
    op.create_table(
        'security_groups',
        sa.Column('id', sa.Text(), nullable=False),
        sa.Column('workspace_id', sa.UUID(as_uuid=False), nullable=False),
        sa.Column('name', sa.Text(), nullable=False),
        sa.Column('slug', sa.Text(), nullable=False),
        sa.Column('kind', sa.Text(), server_default=sa.text("'custom'"), nullable=False),
        sa.Column('created_by', sa.Text(), nullable=True),
        sa.Column('created_at', sa.DateTime(timezone=True), server_default=sa.text('NOW()'), nullable=True),
        sa.ForeignKeyConstraint(['workspace_id'], ['workspaces.id'], ondelete='CASCADE'),
        sa.PrimaryKeyConstraint('id'),
        sa.UniqueConstraint('workspace_id', 'slug', name='uq_security_groups_workspace_slug')
    )
    op.create_index('idx_security_groups_workspace', 'security_groups', ['workspace_id'], unique=False)
    op.create_table(
        'timers',
        sa.Column('id', sa.Text(), nullable=False),
        sa.Column('workspace_id', sa.UUID(as_uuid=False), nullable=False),
        sa.Column('channel_name', sa.Text(), nullable=False),
        sa.Column('thread_id', sa.Text(), nullable=True),
        sa.Column('created_by', sa.Text(), nullable=False),
        sa.Column('message', sa.Text(), nullable=False),
        sa.Column('delay_seconds', sa.Integer(), nullable=False),
        sa.Column('fires_at', sa.DateTime(timezone=True), nullable=False),
        sa.Column('status', sa.Text(), nullable=False),
        sa.Column('created_at', sa.DateTime(timezone=True), server_default=sa.text('NOW()'), nullable=True),
        sa.ForeignKeyConstraint(['workspace_id'], ['workspaces.id'], ondelete='CASCADE'),
        sa.PrimaryKeyConstraint('id')
    )
    op.create_index('idx_timers_fires_at_status', 'timers', ['fires_at', 'status'], unique=False)
    op.create_index('idx_timers_workspace_channel', 'timers', ['workspace_id', 'channel_name'], unique=False)
    op.create_table(
        'todos',
        sa.Column('id', sa.Text(), nullable=False),
        sa.Column('workspace_id', sa.UUID(as_uuid=False), nullable=False),
        sa.Column('channel_name', sa.Text(), nullable=False),
        sa.Column('thread_id', sa.Text(), nullable=True),
        sa.Column('created_by', sa.Text(), nullable=False),
        sa.Column('assignee', sa.Text(), nullable=False),
        sa.Column('content', sa.Text(), nullable=False),
        sa.Column('status', sa.Text(), nullable=False),
        sa.Column('position', sa.Integer(), nullable=False),
        sa.Column('created_at', sa.DateTime(timezone=True), server_default=sa.text('NOW()'), nullable=True),
        sa.Column('updated_at', sa.DateTime(timezone=True), server_default=sa.text('NOW()'), nullable=True),
        sa.ForeignKeyConstraint(['workspace_id'], ['workspaces.id'], ondelete='CASCADE'),
        sa.PrimaryKeyConstraint('id')
    )
    op.create_index('idx_todos_workspace_channel', 'todos', ['workspace_id', 'channel_name'], unique=False)
    op.create_index('idx_todos_workspace_created_by', 'todos', ['workspace_id', 'created_by'], unique=False)
    op.create_table(
        'workspace_collaborators',
        sa.Column('id', sa.UUID(as_uuid=False), server_default=sa.text('gen_random_uuid()'), nullable=False),
        sa.Column('workspace_id', sa.UUID(as_uuid=False), nullable=False),
        sa.Column('email', sa.Text(), nullable=False),
        sa.Column('role', sa.Text(), nullable=True),
        sa.Column('added_by', sa.Text(), nullable=True),
        sa.Column('added_at', sa.DateTime(timezone=True), server_default=sa.text('NOW()'), nullable=True),
        sa.Column('display_name', sa.Text(), nullable=True),
        sa.ForeignKeyConstraint(['workspace_id'], ['workspaces.id'], ondelete='CASCADE'),
        sa.PrimaryKeyConstraint('id'),
        sa.UniqueConstraint('workspace_id', 'email', name='uq_collaborator_workspace_email')
    )
    op.create_index('idx_collaborators_email', 'workspace_collaborators', ['email'], unique=False)
    op.create_index('idx_collaborators_workspace', 'workspace_collaborators', ['workspace_id'], unique=False)
    op.create_table(
        'workspace_invites',
        sa.Column('id', sa.UUID(as_uuid=False), server_default=sa.text('gen_random_uuid()'), nullable=False),
        sa.Column('workspace_id', sa.UUID(as_uuid=False), nullable=False),
        sa.Column('token', sa.Text(), nullable=False),
        sa.Column('email', sa.Text(), nullable=True),
        sa.Column('role', sa.Text(), server_default=sa.text("'member'"), nullable=False),
        sa.Column('created_by', sa.Text(), nullable=True),
        sa.Column('created_at', sa.DateTime(timezone=True), server_default=sa.text('NOW()'), nullable=True),
        sa.Column('expires_at', sa.DateTime(timezone=True), nullable=False),
        sa.Column('accepted_at', sa.DateTime(timezone=True), nullable=True),
        sa.Column('accepted_by', sa.Text(), nullable=True),
        sa.Column('revoked_at', sa.DateTime(timezone=True), nullable=True),
        sa.Column('target_kind', sa.Text(), nullable=True),
        sa.Column('target_id', sa.Text(), nullable=True),
        sa.Column('note', sa.Text(), nullable=True),
        sa.ForeignKeyConstraint(['workspace_id'], ['workspaces.id'], ondelete='CASCADE'),
        sa.PrimaryKeyConstraint('id'),
        sa.UniqueConstraint('token')
    )
    op.create_index('idx_workspace_invites_workspace', 'workspace_invites', ['workspace_id'], unique=False)
    op.create_table(
        'workspace_memberships',
        sa.Column('workspace_id', sa.UUID(as_uuid=False), nullable=False),
        sa.Column('user_id', sa.UUID(as_uuid=False), nullable=False),
        sa.Column('role', sa.Text(), server_default=sa.text("'member'"), nullable=False),
        sa.Column('created_at', sa.DateTime(timezone=True), server_default=sa.text('NOW()'), nullable=True),
        sa.ForeignKeyConstraint(['user_id'], ['users.id'], ondelete='CASCADE'),
        sa.ForeignKeyConstraint(['workspace_id'], ['workspaces.id'], ondelete='CASCADE'),
        sa.PrimaryKeyConstraint('workspace_id', 'user_id')
    )
    op.create_index('idx_memberships_user', 'workspace_memberships', ['user_id'], unique=False)
    op.create_table(
        'workspace_skills',
        sa.Column('id', sa.Text(), nullable=False),
        sa.Column('workspace_id', sa.UUID(as_uuid=False), nullable=False),
        sa.Column('slug', sa.Text(), nullable=False),
        sa.Column('name', sa.Text(), nullable=False),
        sa.Column('summary', sa.Text(), server_default=sa.text("''"), nullable=False),
        sa.Column('category', sa.Text(), server_default=sa.text("'custom'"), nullable=False),
        sa.Column('tags', postgresql.JSONB(astext_type=sa.Text()), server_default=sa.text("'[]'"), nullable=False),
        sa.Column('created_by', sa.Text(), nullable=False),
        sa.Column('latest_version_id', sa.Text(), nullable=True),
        sa.Column('status', sa.Text(), server_default=sa.text("'active'"), nullable=False),
        sa.Column('created_at', sa.DateTime(timezone=True), server_default=sa.text('NOW()'), nullable=True),
        sa.Column('updated_at', sa.DateTime(timezone=True), server_default=sa.text('NOW()'), nullable=True),
        sa.ForeignKeyConstraint(['workspace_id'], ['workspaces.id'], ondelete='CASCADE'),
        sa.PrimaryKeyConstraint('id'),
        sa.UniqueConstraint('workspace_id', 'slug', name='uq_workspace_skills_slug')
    )
    op.create_index('idx_workspace_skills_workspace', 'workspace_skills', ['workspace_id', 'status'], unique=False)
    op.create_table(
        'channel_agent_sharing',
        sa.Column('channel_id', sa.UUID(as_uuid=False), nullable=False),
        sa.Column('owner_email', sa.Text(), nullable=False),
        sa.Column('enabled', sa.Boolean(), server_default=sa.text('FALSE'), nullable=False),
        sa.Column('mode', sa.Text(), server_default='no', nullable=False),
        sa.ForeignKeyConstraint(['channel_id'], ['channels.id'], ondelete='CASCADE'),
        sa.PrimaryKeyConstraint('channel_id', 'owner_email')
    )
    op.create_table(
        'channel_human_members',
        sa.Column('channel_id', sa.UUID(as_uuid=False), nullable=False),
        sa.Column('user_email', sa.Text(), nullable=False),
        sa.Column('joined_at', sa.DateTime(timezone=True), server_default=sa.text('NOW()'), nullable=True),
        sa.ForeignKeyConstraint(['channel_id'], ['channels.id'], ondelete='CASCADE'),
        sa.PrimaryKeyConstraint('channel_id', 'user_email')
    )
    op.create_index('idx_channel_human_members_email', 'channel_human_members', ['user_email'], unique=False)
    op.create_table(
        'channel_members',
        sa.Column('channel_id', sa.UUID(as_uuid=False), nullable=False),
        sa.Column('agent_name', sa.Text(), nullable=False),
        sa.ForeignKeyConstraint(['channel_id'], ['channels.id'], ondelete='CASCADE'),
        sa.PrimaryKeyConstraint('channel_id', 'agent_name')
    )
    op.create_table(
        'direct_thread_preferences',
        sa.Column('thread_id', sa.UUID(as_uuid=False), nullable=False),
        sa.Column('user_email', sa.Text(), nullable=False),
        sa.Column('pinned', sa.Boolean(), server_default=sa.text('FALSE'), nullable=False),
        sa.Column('starred', sa.Boolean(), server_default=sa.text('FALSE'), nullable=False),
        sa.ForeignKeyConstraint(['thread_id'], ['direct_thread_links.id'], ondelete='CASCADE'),
        sa.PrimaryKeyConstraint('thread_id', 'user_email')
    )
    op.create_table(
        'issues',
        sa.Column('board_id', sa.Text(), nullable=True),
        sa.Column('knowledge_ids', postgresql.JSONB(astext_type=sa.Text()), server_default=sa.text("'[]'"), nullable=False),
        sa.Column('file_ids', postgresql.JSONB(astext_type=sa.Text()), server_default=sa.text("'[]'"), nullable=False),
        sa.Column('id', sa.Text(), nullable=False),
        sa.Column('workspace_id', sa.UUID(as_uuid=False), nullable=False),
        sa.Column('number', sa.Integer(), nullable=True),
        sa.Column('title', sa.Text(), nullable=False),
        sa.Column('description', sa.Text(), server_default='', nullable=False),
        sa.Column('status', sa.Text(), server_default='open', nullable=False),
        sa.Column('due_date', sa.Date(), nullable=True),
        sa.Column('assignee', sa.Text(), nullable=True),
        sa.Column('assignee_name', sa.Text(), nullable=True),
        sa.Column('labels', postgresql.JSONB(astext_type=sa.Text()), server_default=sa.text("'[]'"), nullable=False),
        sa.Column('participants', postgresql.JSONB(astext_type=sa.Text()), server_default=sa.text("'[]'"), nullable=False),
        sa.Column('created_by', sa.Text(), nullable=False),
        sa.Column('created_by_name', sa.Text(), nullable=True),
        sa.Column('created_at', sa.DateTime(timezone=True), server_default=sa.text('NOW()'), nullable=True),
        sa.Column('updated_at', sa.DateTime(timezone=True), server_default=sa.text('NOW()'), nullable=True),
        sa.ForeignKeyConstraint(['board_id'], ['issue_boards.id'], ondelete='SET NULL'),
        sa.ForeignKeyConstraint(['workspace_id'], ['workspaces.id'], ondelete='CASCADE'),
        sa.PrimaryKeyConstraint('id')
    )
    op.create_index('idx_issues_board', 'issues', ['board_id'], unique=False)
    op.create_index('idx_issues_workspace_status', 'issues', ['workspace_id', 'status'], unique=False)
    op.create_index('uq_issues_workspace_number', 'issues', ['workspace_id', 'number'], unique=True)
    op.create_table(
        'node_commands',
        sa.Column('id', sa.UUID(as_uuid=False), server_default=sa.text('gen_random_uuid()'), nullable=False),
        sa.Column('node_id', sa.UUID(as_uuid=False), nullable=False),
        sa.Column('workspace_id', sa.UUID(as_uuid=False), nullable=False),
        sa.Column('action', sa.Text(), nullable=False),
        sa.Column('command', postgresql.JSONB(astext_type=sa.Text()), nullable=True),
        sa.Column('status', sa.Text(), nullable=True),
        sa.Column('result', postgresql.JSONB(astext_type=sa.Text()), nullable=True),
        sa.Column('created_by', sa.Text(), nullable=True),
        sa.Column('created_at', sa.DateTime(timezone=True), server_default=sa.text('NOW()'), nullable=True),
        sa.Column('delivered_at', sa.DateTime(timezone=True), nullable=True),
        sa.Column('finished_at', sa.DateTime(timezone=True), nullable=True),
        sa.ForeignKeyConstraint(['node_id'], ['nodes.id'], ondelete='CASCADE'),
        sa.ForeignKeyConstraint(['workspace_id'], ['workspaces.id'], ondelete='CASCADE'),
        sa.PrimaryKeyConstraint('id')
    )
    op.create_index('idx_node_commands_node_status', 'node_commands', ['node_id', 'status'], unique=False)
    op.create_table(
        'security_group_members',
        sa.Column('group_id', sa.Text(), nullable=False),
        sa.Column('principal_kind', sa.Text(), nullable=False),
        sa.Column('principal_id', sa.Text(), nullable=False),
        sa.Column('added_by', sa.Text(), nullable=True),
        sa.Column('created_at', sa.DateTime(timezone=True), server_default=sa.text('NOW()'), nullable=True),
        sa.ForeignKeyConstraint(['group_id'], ['security_groups.id'], ondelete='CASCADE'),
        sa.PrimaryKeyConstraint('group_id', 'principal_kind', 'principal_id')
    )
    op.create_index('idx_security_group_members_principal', 'security_group_members', ['principal_kind', 'principal_id'], unique=False)
    op.create_table(
        'thread_pins',
        sa.Column('channel_id', sa.UUID(as_uuid=False), nullable=False),
        sa.Column('user_email', sa.Text(), nullable=False),
        sa.ForeignKeyConstraint(['channel_id'], ['channels.id'], ondelete='CASCADE'),
        sa.PrimaryKeyConstraint('channel_id', 'user_email')
    )
    op.create_table(
        'workspace_members',
        sa.Column('workspace_id', sa.UUID(as_uuid=False), nullable=False),
        sa.Column('agent_name', sa.Text(), nullable=False),
        sa.Column('display_name', sa.Text(), nullable=True),
        sa.Column('role', sa.Text(), nullable=True),
        sa.Column('agent_type', sa.Text(), nullable=True),
        sa.Column('server_host', sa.Text(), nullable=True),
        sa.Column('node_id', sa.UUID(as_uuid=False), nullable=True),
        sa.Column('working_dir', sa.Text(), nullable=True),
        sa.Column('description', sa.Text(), nullable=True),
        sa.Column('enabled_skills', postgresql.JSONB(astext_type=sa.Text()), nullable=True),
        sa.Column('model', sa.Text(), nullable=True),
        sa.Column('status', sa.Text(), nullable=True),
        sa.Column('last_heartbeat', sa.DateTime(timezone=True), nullable=True),
        sa.Column('joined_at', sa.DateTime(timezone=True), server_default=sa.text('NOW()'), nullable=True),
        sa.Column('capabilities', postgresql.JSONB(astext_type=sa.Text()), nullable=True),
        sa.Column('session_id', sa.Text(), nullable=True),
        sa.Column('session_started_at', sa.DateTime(timezone=True), nullable=True),
        sa.Column('owner_email', sa.Text(), nullable=True),
        sa.Column('visibility', sa.Text(), server_default=sa.text("'personal'"), nullable=False),
        sa.Column('purpose', sa.Text(), nullable=True),
        sa.Column('example_requests', postgresql.JSONB(astext_type=sa.Text()), nullable=True),
        sa.Column('required_inputs', sa.Text(), nullable=True),
        sa.Column('shared_instructions', sa.Text(), nullable=True),
        sa.Column('allowed_knowledge', postgresql.JSONB(astext_type=sa.Text()), nullable=True),
        sa.Column('cost_owner', sa.Text(), nullable=True),
        sa.Column('request_approver_email', sa.Text(), nullable=True),
        sa.Column('presence_state', sa.Text(), nullable=True),
        sa.Column('busy_channels', postgresql.JSONB(astext_type=sa.Text()), nullable=True),
        sa.Column('queue_depth', sa.Integer(), server_default=sa.text('0'), nullable=False),
        sa.ForeignKeyConstraint(['node_id'], ['nodes.id'], ondelete='SET NULL'),
        sa.ForeignKeyConstraint(['workspace_id'], ['workspaces.id'], ondelete='CASCADE'),
        sa.PrimaryKeyConstraint('workspace_id', 'agent_name')
    )
    op.create_index('idx_workspace_members_owner', 'workspace_members', ['workspace_id', 'owner_email'], unique=False)
    op.create_table(
        'workspace_skill_versions',
        sa.Column('id', sa.Text(), nullable=False),
        sa.Column('workspace_skill_id', sa.Text(), nullable=False),
        sa.Column('version_seq', sa.Integer(), nullable=False),
        sa.Column('version', sa.Text(), nullable=False),
        sa.Column('file_id', sa.Text(), nullable=False),
        sa.Column('package_type', sa.Text(), nullable=False),
        sa.Column('content_sha256', sa.Text(), nullable=False),
        sa.Column('frontmatter', postgresql.JSONB(astext_type=sa.Text()), server_default=sa.text("'{}'"), nullable=False),
        sa.Column('changelog', sa.Text(), server_default=sa.text("''"), nullable=False),
        sa.Column('created_by', sa.Text(), nullable=False),
        sa.Column('created_at', sa.DateTime(timezone=True), server_default=sa.text('NOW()'), nullable=True),
        sa.ForeignKeyConstraint(['file_id'], ['files.id'], ondelete='RESTRICT'),
        sa.ForeignKeyConstraint(['workspace_skill_id'], ['workspace_skills.id'], ondelete='CASCADE'),
        sa.PrimaryKeyConstraint('id'),
        sa.UniqueConstraint('workspace_skill_id', 'version', name='uq_workspace_skill_version'),
        sa.UniqueConstraint('workspace_skill_id', 'version_seq', name='uq_workspace_skill_version_seq')
    )
    op.create_index('idx_workspace_skill_versions_skill', 'workspace_skill_versions', ['workspace_skill_id', 'version_seq'], unique=False)
    op.create_table(
        'issue_agent_sharing',
        sa.Column('issue_id', sa.Text(), nullable=False),
        sa.Column('owner_email', sa.Text(), nullable=False),
        sa.Column('mode', sa.Text(), server_default='no', nullable=False),
        sa.ForeignKeyConstraint(['issue_id'], ['issues.id'], ondelete='CASCADE'),
        sa.PrimaryKeyConstraint('issue_id', 'owner_email')
    )
    op.create_table(
        'issue_comments',
        sa.Column('id', sa.Text(), nullable=False),
        sa.Column('issue_id', sa.Text(), nullable=False),
        sa.Column('author', sa.Text(), nullable=False),
        sa.Column('author_name', sa.Text(), nullable=True),
        sa.Column('content', sa.Text(), nullable=False),
        sa.Column('kind', sa.Text(), server_default='comment', nullable=False),
        sa.Column('source_event_id', sa.Text(), nullable=True),
        sa.Column('file_ids', postgresql.JSONB(astext_type=sa.Text()), server_default=sa.text("'[]'"), nullable=False),
        sa.Column('created_at', sa.DateTime(timezone=True), server_default=sa.text('NOW()'), nullable=True),
        sa.ForeignKeyConstraint(['issue_id'], ['issues.id'], ondelete='CASCADE'),
        sa.ForeignKeyConstraint(['source_event_id'], ['events.id'], ondelete='SET NULL'),
        sa.PrimaryKeyConstraint('id'),
        sa.UniqueConstraint('issue_id', 'source_event_id', name='uq_issue_comment_event')
    )
    op.create_index('idx_issue_comments_issue_created', 'issue_comments', ['issue_id', 'created_at'], unique=False)
    op.create_table(
        'issue_threads',
        sa.Column('issue_id', sa.Text(), nullable=False),
        sa.Column('channel_id', sa.UUID(as_uuid=False), nullable=False),
        sa.Column('created_at', sa.DateTime(timezone=True), server_default=sa.text('NOW()'), nullable=True),
        sa.ForeignKeyConstraint(['channel_id'], ['channels.id'], ondelete='CASCADE'),
        sa.ForeignKeyConstraint(['issue_id'], ['issues.id'], ondelete='CASCADE'),
        sa.PrimaryKeyConstraint('issue_id', 'channel_id')
    )


def downgrade() -> None:
    """Remove the Moot baseline schema."""
    op.drop_table('issue_threads')
    op.drop_index('idx_issue_comments_issue_created', table_name='issue_comments')
    op.drop_table('issue_comments')
    op.drop_table('issue_agent_sharing')
    op.drop_index('idx_workspace_skill_versions_skill', table_name='workspace_skill_versions')
    op.drop_table('workspace_skill_versions')
    op.drop_index('idx_workspace_members_owner', table_name='workspace_members')
    op.drop_table('workspace_members')
    op.drop_table('thread_pins')
    op.drop_index('idx_security_group_members_principal', table_name='security_group_members')
    op.drop_table('security_group_members')
    op.drop_index('idx_node_commands_node_status', table_name='node_commands')
    op.drop_table('node_commands')
    op.drop_index('uq_issues_workspace_number', table_name='issues')
    op.drop_index('idx_issues_workspace_status', table_name='issues')
    op.drop_index('idx_issues_board', table_name='issues')
    op.drop_table('issues')
    op.drop_table('direct_thread_preferences')
    op.drop_table('channel_members')
    op.drop_index('idx_channel_human_members_email', table_name='channel_human_members')
    op.drop_table('channel_human_members')
    op.drop_table('channel_agent_sharing')
    op.drop_index('idx_workspace_skills_workspace', table_name='workspace_skills')
    op.drop_table('workspace_skills')
    op.drop_index('idx_memberships_user', table_name='workspace_memberships')
    op.drop_table('workspace_memberships')
    op.drop_index('idx_workspace_invites_workspace', table_name='workspace_invites')
    op.drop_table('workspace_invites')
    op.drop_index('idx_collaborators_workspace', table_name='workspace_collaborators')
    op.drop_index('idx_collaborators_email', table_name='workspace_collaborators')
    op.drop_table('workspace_collaborators')
    op.drop_index('idx_todos_workspace_created_by', table_name='todos')
    op.drop_index('idx_todos_workspace_channel', table_name='todos')
    op.drop_table('todos')
    op.drop_index('idx_timers_workspace_channel', table_name='timers')
    op.drop_index('idx_timers_fires_at_status', table_name='timers')
    op.drop_table('timers')
    op.drop_index('idx_security_groups_workspace', table_name='security_groups')
    op.drop_table('security_groups')
    op.drop_index('idx_resource_grants_resource', table_name='resource_grants')
    op.drop_index('idx_resource_grants_grantee', table_name='resource_grants')
    op.drop_table('resource_grants')
    op.drop_table('read_markers')
    op.drop_table('personal_settings')
    op.drop_index('idx_notifications_workspace_status', table_name='notifications')
    op.drop_index('idx_notifications_workspace_read', table_name='notifications')
    op.drop_index('idx_notifications_recipient', table_name='notifications')
    op.drop_index('idx_notifications_created_at', table_name='notifications')
    op.drop_table('notifications')
    op.drop_index(op.f('ix_nodes_token'), table_name='nodes')
    op.drop_index(op.f('ix_nodes_owner_email'), table_name='nodes')
    op.drop_index('idx_nodes_workspace', table_name='nodes')
    op.drop_table('nodes')
    op.drop_index('idx_pairing_workspace', table_name='node_pairing_codes')
    op.drop_table('node_pairing_codes')
    op.drop_table('message_reactions')
    op.drop_table('knowledge_folders')
    op.drop_index('idx_knowledge_workspace_status', table_name='knowledge_entries')
    op.drop_table('knowledge_entries')
    op.drop_index('idx_issue_boards_workspace', table_name='issue_boards')
    op.drop_table('issue_boards')
    op.drop_table('invitations')
    op.drop_index('idx_files_workspace_status', table_name='files')
    op.drop_index('idx_files_trash', table_name='files')
    op.drop_table('files')
    op.drop_table('direct_thread_links')
    op.drop_index('uq_channels_ws_name', table_name='channels')
    op.drop_index('idx_channels_workspace_visibility', table_name='channels')
    op.drop_index('idx_channels_workspace_status', table_name='channels')
    op.drop_index('idx_channels_status_last_event', table_name='channels')
    op.drop_table('channels')
    op.drop_table('channel_briefs')
    op.drop_index('idx_approvals_workspace_status', table_name='approvals')
    op.drop_index('idx_approvals_workspace_channel', table_name='approvals')
    op.drop_table('approvals')
    op.drop_table('approval_policies')
    op.drop_index('idx_agent_skill_installations_skill', table_name='agent_skill_installations')
    op.drop_table('agent_skill_installations')
    op.drop_table('agent_pins')
    op.drop_index('idx_agent_grants_grantee', table_name='agent_grants')
    op.drop_index('idx_agent_grants_agent', table_name='agent_grants')
    op.drop_table('agent_grants')
    op.drop_index('idx_workspaces_creator_email_lower', table_name='workspaces')
    op.drop_table('workspaces')
    op.drop_table('users')
    op.drop_index('idx_events_poll_tool_result', table_name='events', postgresql_where=sa.text("type LIKE 'workspace.tool_result%'"))
    op.drop_index('idx_events_poll_message', table_name='events', postgresql_where=sa.text("type LIKE 'workspace.message.posted%'"))
    op.drop_index('idx_events_poll_control', table_name='events', postgresql_where=sa.text("type LIKE 'workspace.agent.control%'"))
    op.drop_index('idx_events_network_type_target_ts', table_name='events')
    op.drop_index('idx_events_network_type', table_name='events')
    op.drop_index('idx_events_network_timestamp', table_name='events')
    op.drop_index('idx_events_network_target', table_name='events')
    op.drop_index('idx_events_human_message_created_at', table_name='events', postgresql_where=sa.text("type = 'workspace.message.posted' AND source LIKE 'human:%'"), sqlite_where=sa.text("type = 'workspace.message.posted' AND source LIKE 'human:%'"))
    op.drop_index('idx_events_dm_history', table_name='events', postgresql_include=['visibility'], postgresql_where=sa.text("visibility = 'direct' AND type = 'workspace.message.posted'"), sqlite_where=sa.text("visibility = 'direct' AND type = 'workspace.message.posted'"))
    op.drop_index('idx_events_channel_latest', table_name='events', postgresql_where=sa.text("target LIKE 'channel/%'"))
    op.drop_table('events')
    op.drop_table('dm_summary_backfills')
    op.drop_table('dm_pair_summaries')
    op.drop_table('agents')
