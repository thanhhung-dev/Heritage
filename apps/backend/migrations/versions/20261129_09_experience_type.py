"""Separate Story and Metaverse experience types without altering scenes."""
from alembic import op

revision = "20261129_experience_type"
down_revision = "20261119_highlight_passage"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.execute("""
        ALTER TABLE heritage ADD COLUMN IF NOT EXISTS
            experience_type TEXT NOT NULL DEFAULT 'story'
    """)
    op.execute("""
        DO $$ BEGIN
            IF NOT EXISTS (
                SELECT 1 FROM pg_constraint
                WHERE conrelid = 'heritage'::regclass
                  AND conname = 'ck_heritage_experience_type'
            ) THEN
                ALTER TABLE heritage ADD CONSTRAINT ck_heritage_experience_type
                    CHECK (experience_type IN ('story', 'metaverse'));
            END IF;
        END $$
    """)
    op.execute("""
        COMMENT ON COLUMN heritage.experience_type IS
            'story: sequenced scenes; metaverse: independent freely explored 3D space.'
    """)


def downgrade() -> None:
    op.drop_constraint("ck_heritage_experience_type", "heritage", type_="check")
    op.drop_column("heritage", "experience_type")
