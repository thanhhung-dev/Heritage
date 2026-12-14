"""Store authored WebVTT on voice_clip."""
from alembic import op

revision = "20261211_voice_clip_captions_vtt"
down_revision = "20261209_decouple_model_asset"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.execute("ALTER TABLE voice_clip ADD COLUMN IF NOT EXISTS captions_url TEXT")
    op.execute("ALTER TABLE voice_clip ADD COLUMN IF NOT EXISTS captions_vtt TEXT")


def downgrade() -> None:
    op.execute("ALTER TABLE voice_clip DROP COLUMN IF EXISTS captions_vtt")
