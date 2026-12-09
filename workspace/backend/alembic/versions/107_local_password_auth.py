"""Add credentials for self-hosted accounts."""

import sqlalchemy as sa
from alembic import op

revision = "107"
down_revision = "106"
branch_labels = None
depends_on = None
deployment_backward_compatible = True


def upgrade():
    op.add_column("users", sa.Column("password_hash", sa.Text(), nullable=True))
    op.add_column("users", sa.Column("password_set_at", sa.DateTime(timezone=True), nullable=True))
    op.add_column("users", sa.Column("session_epoch", sa.Integer(), nullable=False, server_default="0"))


def downgrade():
    op.drop_column("users", "session_epoch")
    op.drop_column("users", "password_set_at")
    op.drop_column("users", "password_hash")
