-- Additive and repeatable: existing heritages remain Story.
ALTER TABLE heritage
    ADD COLUMN IF NOT EXISTS experience_type TEXT NOT NULL DEFAULT 'story';

DO $$
BEGIN
    IF NOT EXISTS (
        SELECT 1 FROM pg_constraint
        WHERE conrelid = 'heritage'::regclass
          AND conname = 'ck_heritage_experience_type'
    ) THEN
        ALTER TABLE heritage ADD CONSTRAINT ck_heritage_experience_type
            CHECK (experience_type IN ('story', 'metaverse'));
    END IF;
END $$;

COMMENT ON COLUMN heritage.experience_type IS
    'story: sequenced scenes; metaverse: independent freely explored 3D space.';
