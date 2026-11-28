"""Add an independent model URL for Metaverse experiences."""
from alembic import op

revision = "20261129_metaverse_model_url"
down_revision = "20261129_experience_type"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.execute("ALTER TABLE heritage ADD COLUMN IF NOT EXISTS metaverse_model_url TEXT")
    op.execute("""
        COMMENT ON COLUMN heritage.metaverse_model_url IS
            'Independent Metaverse GLB URL or R2 object key. NULL until the space is supplied.'
    """)


def downgrade() -> None:
    op.drop_column("heritage", "metaverse_model_url")
