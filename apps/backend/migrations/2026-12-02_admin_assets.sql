BEGIN;
CREATE TABLE IF NOT EXISTS admin_asset_upload (
    id VARCHAR(36) PRIMARY KEY,
    actor_account_id BIGINT NOT NULL,
    purpose VARCHAR(16) NOT NULL,
    bucket VARCHAR(255) NOT NULL,
    staging_key TEXT NOT NULL,
    object_key TEXT NOT NULL UNIQUE,
    filename VARCHAR(255) NOT NULL,
    content_type VARCHAR(128) NOT NULL,
    size_bytes BIGINT NOT NULL CHECK(size_bytes > 0),
    public_url TEXT NOT NULL,
    expires_at TIMESTAMPTZ NOT NULL,
    completed_at TIMESTAMPTZ
);
COMMIT;
