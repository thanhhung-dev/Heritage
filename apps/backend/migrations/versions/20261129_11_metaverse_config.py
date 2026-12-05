"""Add per-heritage Metaverse spawn and exhibit configuration."""
from alembic import op

revision = "20261129_metaverse_config"
down_revision = "20261129_metaverse_model_url"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.execute("ALTER TABLE heritage ADD COLUMN IF NOT EXISTS metaverse_config JSONB")


def downgrade() -> None:
    op.drop_column("heritage", "metaverse_config")
