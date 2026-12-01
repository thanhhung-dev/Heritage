"""Keep a current conversation per scene; retain legacy tour-wide history."""
from alembic import op
import sqlalchemy as sa

revision = "20261201_scene_conversations"
down_revision = "20261130_current_conversation"
branch_labels = None
depends_on = None

BASE = "is_current AND account_id IS NOT NULL AND heritage_id IS NOT NULL AND active_area_id IS NOT NULL"


def upgrade() -> None:
    # Old mixed-scene conversations stay unassigned; never guess their scene.
    op.add_column("conversation", sa.Column("scene_id", sa.Integer(), nullable=True))
    op.drop_index("uq_conversation_current_tour", table_name="conversation")
    op.create_index("uq_conversation_current_tour", "conversation",
                    ["account_id", "heritage_id", "active_area_id"], unique=True,
                    postgresql_where=sa.text(BASE + " AND scene_id IS NULL"))
    op.create_index("uq_conversation_current_scene", "conversation",
                    ["account_id", "heritage_id", "active_area_id", "scene_id"], unique=True,
                    postgresql_where=sa.text(BASE + " AND scene_id IS NOT NULL"))


def downgrade() -> None:
    # Restore at most one tour-wide current without deleting any conversation.
    op.execute("""
        WITH ranked AS (
            SELECT id, row_number() OVER (
                PARTITION BY account_id, heritage_id, active_area_id
                ORDER BY updated_at DESC, id DESC
            ) AS position
            FROM conversation WHERE is_current AND account_id IS NOT NULL
                AND heritage_id IS NOT NULL AND active_area_id IS NOT NULL
        )
        UPDATE conversation c SET is_current = false FROM ranked r
        WHERE c.id = r.id AND r.position > 1
    """)
    op.drop_index("uq_conversation_current_scene", table_name="conversation")
    op.drop_index("uq_conversation_current_tour", table_name="conversation")
    op.drop_column("conversation", "scene_id")
    op.create_index("uq_conversation_current_tour", "conversation",
                    ["account_id", "heritage_id", "active_area_id"], unique=True,
                    postgresql_where=sa.text(BASE))
