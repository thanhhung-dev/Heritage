-- Store authored WebVTT on voice_clip so tour playback does not depend on R2.
-- Apply manually to an existing database after approval. schema.sql already includes
-- these columns for new databases. Idempotent.

ALTER TABLE voice_clip
    ADD COLUMN IF NOT EXISTS captions_url TEXT,
    ADD COLUMN IF NOT EXISTS captions_vtt TEXT;

COMMENT ON COLUMN voice_clip.captions_url IS
    'Optional public URL of the caption file. NULL when object storage is unavailable.';
COMMENT ON COLUMN voice_clip.captions_vtt IS
    'Validated WebVTT body. Tour playback reads this column directly.';
