"""Add Moot Subject, Member Agent Binding, and Decision Inbox tables.

Revision ID: 002_moot_hub_tables
Revises: 001_moot_baseline
Create Date: 2026-12-12
"""

from alembic import op
import sqlalchemy as sa
from sqlalchemy.dialects import postgresql


revision = "002_moot_hub_tables"
down_revision = "001_moot_baseline"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.create_table(
        "moot_subjects",
        sa.Column("id", postgresql.UUID(as_uuid=False), primary_key=True, server_default=sa.text("gen_random_uuid()")),
        sa.Column("workspace_id", postgresql.UUID(as_uuid=False), sa.ForeignKey("workspaces.id", ondelete="CASCADE"), nullable=False),
        sa.Column("channel_name", sa.Text(), nullable=False),
        sa.Column("title", sa.Text(), nullable=False),
        sa.Column("router_type", sa.Text(), nullable=False, server_default=sa.text("'general'")),
        sa.Column("stage", sa.Text(), nullable=False, server_default=sa.text("'align'")),
        sa.Column("announcement", sa.Text(), nullable=False, server_default=sa.text("''")),
        sa.Column("is_all_hands", sa.Boolean(), nullable=False, server_default=sa.text("FALSE")),
        sa.Column("invite_token", sa.Text(), nullable=False, unique=True),
        sa.Column("created_by", sa.Text(), nullable=False),
        sa.Column("created_at", sa.DateTime(timezone=True), server_default=sa.text("NOW()")),
        sa.Column("updated_at", sa.DateTime(timezone=True), server_default=sa.text("NOW()")),
    )
    op.create_index("uq_moot_subjects_ws_channel", "moot_subjects", ["workspace_id", "channel_name"], unique=True)
    op.create_index("idx_moot_subjects_ws", "moot_subjects", ["workspace_id"])

    op.create_table(
        "moot_subject_members",
        sa.Column("subject_id", postgresql.UUID(as_uuid=False), sa.ForeignKey("moot_subjects.id", ondelete="CASCADE"), nullable=False),
        sa.Column("user_email", sa.Text(), nullable=False),
        sa.Column("status", sa.Text(), nullable=False, server_default=sa.text("'invited'")),
        sa.Column("invited_by", sa.Text(), nullable=True),
        sa.Column("bound_agent_name", sa.Text(), nullable=True),
        sa.Column("agent_policy", sa.Text(), nullable=False, server_default=sa.text("'confirm_before_act'")),
        sa.Column("joined_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column("updated_at", sa.DateTime(timezone=True), server_default=sa.text("NOW()")),
        sa.PrimaryKeyConstraint("subject_id", "user_email"),
    )
    op.create_index("idx_moot_subject_members_email", "moot_subject_members", ["user_email"])

    op.create_table(
        "moot_inbox_items",
        sa.Column("id", postgresql.UUID(as_uuid=False), primary_key=True, server_default=sa.text("gen_random_uuid()")),
        sa.Column("workspace_id", postgresql.UUID(as_uuid=False), sa.ForeignKey("workspaces.id", ondelete="CASCADE"), nullable=False),
        sa.Column("subject_id", postgresql.UUID(as_uuid=False), sa.ForeignKey("moot_subjects.id", ondelete="CASCADE"), nullable=True),
        sa.Column("channel_name", sa.Text(), nullable=True),
        sa.Column("recipient_email", sa.Text(), nullable=False),
        sa.Column("kind", sa.Text(), nullable=False),
        sa.Column("status", sa.Text(), nullable=False, server_default=sa.text("'pending'")),
        sa.Column("router_type", sa.Text(), nullable=False, server_default=sa.text("'general'")),
        sa.Column("title", sa.Text(), nullable=False),
        sa.Column("summary", sa.Text(), nullable=False, server_default=sa.text("''")),
        sa.Column("payload", postgresql.JSONB(), nullable=False, server_default=sa.text("'{}'::jsonb")),
        sa.Column("created_by", sa.Text(), nullable=False),
        sa.Column("created_at", sa.DateTime(timezone=True), server_default=sa.text("NOW()")),
        sa.Column("updated_at", sa.DateTime(timezone=True), server_default=sa.text("NOW()")),
        sa.Column("resolved_at", sa.DateTime(timezone=True), nullable=True),
    )
    op.create_index("idx_moot_inbox_ws_recipient_status", "moot_inbox_items", ["workspace_id", "recipient_email", "status"])
    op.create_index("idx_moot_inbox_subject", "moot_inbox_items", ["subject_id"])


def downgrade() -> None:
    op.drop_index("idx_moot_inbox_subject", table_name="moot_inbox_items")
    op.drop_index("idx_moot_inbox_ws_recipient_status", table_name="moot_inbox_items")
    op.drop_table("moot_inbox_items")
    op.drop_index("idx_moot_subject_members_email", table_name="moot_subject_members")
    op.drop_table("moot_subject_members")
    op.drop_index("idx_moot_subjects_ws", table_name="moot_subjects")
    op.drop_index("uq_moot_subjects_ws_channel", table_name="moot_subjects")
    op.drop_table("moot_subjects")
