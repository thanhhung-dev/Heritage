"""Select one current owned conversation per canonical tour; no summary fields."""
from alembic import op
import sqlalchemy as sa

revision = "20261130_current_conversation"
down_revision = "20261129_metaverse_config"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.add_column("conversation", sa.Column("is_current", sa.Boolean(), nullable=False, server_default=sa.false()))
    # Fixed canonical identities at this revision: never infer a tour from a title
    # or rewrite legacy area aliases/content during the backfill.
    op.execute("""
        WITH eligible AS (
            SELECT c.id, row_number() OVER (
                PARTITION BY c.account_id, c.heritage_id, c.active_area_id
                ORDER BY c.updated_at DESC, c.id DESC
            ) AS position
            FROM conversation c JOIN heritage h ON h.id = c.heritage_id
            WHERE c.account_id IS NOT NULL AND (
                (c.active_area_id = 'lang-tu-duc' AND h.slug IN ('lang-tu-duc', 'khiem-lang', 'tu-duc-tomb')) OR
                (c.active_area_id = 'lang-minh-mang' AND h.slug IN ('lang-minh-mang', 'minh-mang-tomb')) OR
                (c.active_area_id = 'dai-noi-hue' AND h.slug IN ('dai-noi-hue', 'forbidden-city', 'imperial-city')) OR
                (c.active_area_id = 'lang-khai-dinh' AND h.slug IN ('lang-khai-dinh', 'khai-dinh-tomb')) OR
                (c.active_area_id = 'chua-thien-mu' AND h.slug IN ('chua-thien-mu', 'thien-mu-pagoda')) OR
                (c.active_area_id = 'cung-an-dinh' AND h.slug = 'cung-an-dinh')
            )
        )
        UPDATE conversation c SET is_current = true FROM eligible e
        WHERE c.id = e.id AND e.position = 1
    """)
    op.create_index("uq_conversation_current_tour", "conversation",
                    ["account_id", "heritage_id", "active_area_id"], unique=True,
                    postgresql_where=sa.text(
                        "is_current AND account_id IS NOT NULL AND heritage_id IS NOT NULL AND active_area_id IS NOT NULL"))


def downgrade() -> None:
    op.drop_index("uq_conversation_current_tour", table_name="conversation")
    op.drop_column("conversation", "is_current")
