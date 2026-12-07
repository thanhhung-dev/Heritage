"""Create missing scene_highlight table for Scene.scene_highlights."""
from alembic import op
import sqlalchemy as sa
from sqlalchemy.dialects import postgresql

revision = "20261204_scene_highlight"
down_revision = "20261202_scene_water"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.create_table(
        "scene_highlight",
        sa.Column("id", sa.Integer(), primary_key=True),
        sa.Column(
            "scene_id",
            sa.Integer(),
            sa.ForeignKey("scene.id", ondelete="CASCADE"),
            nullable=False,
        ),
        sa.Column("model_url", sa.Text(), nullable=False),
        sa.Column("position", postgresql.JSONB(), nullable=False),
        sa.Column("rotation", postgresql.JSONB(), nullable=False),
        sa.Column("scale", postgresql.JSONB(), nullable=False),
        sa.Column("animation_type", sa.Text(), nullable=True),
        sa.Column(
            "created_at",
            sa.DateTime(timezone=True),
            nullable=False,
            server_default=sa.func.now(),
        ),
    )


def downgrade() -> None:
    op.drop_table("scene_highlight")
