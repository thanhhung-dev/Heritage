"""Decouple model_asset from scene via scene_model_asset join table."""
from alembic import op
import sqlalchemy as sa

revision = "20261209_decouple_model_asset"
down_revision = "20261204_scene_highlight"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.create_table(
        "scene_model_asset",
        sa.Column(
            "scene_id",
            sa.Integer(),
            sa.ForeignKey("scene.id", ondelete="CASCADE"),
            primary_key=True,
        ),
        sa.Column(
            "model_asset_id",
            sa.Integer(),
            sa.ForeignKey("model_asset.id", ondelete="CASCADE"),
            primary_key=True,
        ),
        sa.Column(
            "created_at",
            sa.DateTime(timezone=True),
            nullable=False,
            server_default=sa.func.now(),
        ),
    )
    op.add_column(
        "model_asset",
        sa.Column(
            "heritage_id",
            sa.BigInteger(),
            sa.ForeignKey("heritage.id", ondelete="SET NULL"),
            nullable=True,
        ),
    )
    op.execute(
        """
        UPDATE model_asset ma
        SET heritage_id = s.heritage_id
        FROM scene s
        WHERE s.id = ma.scene_id
        """
    )
    op.execute(
        """
        INSERT INTO scene_model_asset (scene_id, model_asset_id)
        SELECT scene_id, id
        FROM model_asset
        WHERE scene_id IS NOT NULL
        ON CONFLICT DO NOTHING
        """
    )
    op.drop_column("model_asset", "scene_id")


def downgrade() -> None:
    op.add_column(
        "model_asset",
        sa.Column(
            "scene_id",
            sa.Integer(),
            sa.ForeignKey("scene.id", ondelete="CASCADE"),
            nullable=True,
        ),
    )
    op.execute(
        """
        UPDATE model_asset ma
        SET scene_id = sub.scene_id
        FROM (
            SELECT DISTINCT ON (model_asset_id) model_asset_id, scene_id
            FROM scene_model_asset
            ORDER BY model_asset_id, scene_id
        ) sub
        WHERE sub.model_asset_id = ma.id
        """
    )
    op.drop_column("model_asset", "heritage_id")
    op.drop_table("scene_model_asset")
