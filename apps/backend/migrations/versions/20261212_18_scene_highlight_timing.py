"""Store narration timing for scene highlight models; preserve existing visibility."""
from alembic import op
import sqlalchemy as sa

revision = "20261212_scene_highlight_timing"
down_revision = "20261211_voice_clip_captions_vtt"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.add_column("scene_highlight", sa.Column(
        "start_seconds", sa.Float(), nullable=False, server_default="0",
    ))
    op.add_column("scene_highlight", sa.Column("end_seconds", sa.Float(), nullable=True))
    op.create_check_constraint(
        "chk_scene_highlight_start_seconds", "scene_highlight",
        "start_seconds >= 0 AND start_seconds < 'Infinity'",
    )
    op.create_check_constraint(
        "chk_scene_highlight_end_seconds", "scene_highlight",
        "end_seconds IS NULL OR (end_seconds > start_seconds AND end_seconds < 'Infinity')",
    )


def downgrade() -> None:
    op.drop_constraint("chk_scene_highlight_end_seconds", "scene_highlight", type_="check")
    op.drop_constraint("chk_scene_highlight_start_seconds", "scene_highlight", type_="check")
    op.drop_column("scene_highlight", "end_seconds")
    op.drop_column("scene_highlight", "start_seconds")
