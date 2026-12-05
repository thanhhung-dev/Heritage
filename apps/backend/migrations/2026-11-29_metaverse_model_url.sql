ALTER TABLE heritage
    ADD COLUMN IF NOT EXISTS metaverse_model_url TEXT;

COMMENT ON COLUMN heritage.metaverse_model_url IS
    'Independent Metaverse GLB URL or R2 object key. NULL until the space is supplied.';
