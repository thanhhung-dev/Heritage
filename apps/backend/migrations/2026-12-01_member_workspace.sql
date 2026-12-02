-- Review/apply on the intended server database, after taking its normal backup.
-- Additive only: no account seed, password reset, or automatic startup migration.
BEGIN;
CREATE TABLE IF NOT EXISTS member_workspace (
    account_id INTEGER PRIMARY KEY REFERENCES account(id) ON DELETE CASCADE,
    full_name VARCHAR(255),
    last_active_at TIMESTAMPTZ,
    setup_required BOOLEAN NOT NULL DEFAULT FALSE
);
CREATE TABLE IF NOT EXISTS member_library_grant (
    account_id INTEGER NOT NULL REFERENCES account(id) ON DELETE CASCADE,
    scope_key VARCHAR(64) NOT NULL,
    bucket VARCHAR(255) NOT NULL,
    prefix TEXT NOT NULL,
    label TEXT NOT NULL,
    PRIMARY KEY (account_id, scope_key)
);
CREATE TABLE IF NOT EXISTS member_setup_token (
    token_hash VARCHAR(64) PRIMARY KEY,
    account_id INTEGER NOT NULL REFERENCES account(id) ON DELETE CASCADE,
    expires_at TIMESTAMPTZ NOT NULL,
    used_at TIMESTAMPTZ
);
CREATE INDEX IF NOT EXISTS ix_member_setup_token_account_id ON member_setup_token(account_id);
COMMIT;
