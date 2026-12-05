"""Optional water configuration per Story scene; existing scenes stay dry."""
from alembic import op
import sqlalchemy as sa
from sqlalchemy.dialects import postgresql

revision = "20261202_scene_water"
down_revision = "20261201_scene_conversations"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.add_column("scene", sa.Column("water", postgresql.JSONB(none_as_null=True), nullable=True))


def downgrade() -> None:
    op.drop_column("scene", "water")
