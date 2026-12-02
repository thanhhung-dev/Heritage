-- Requires the existing knowledge_document table. No sample rows or status rewrites.
BEGIN;
CREATE TABLE IF NOT EXISTS admin_document_review (
    id VARCHAR(36) PRIMARY KEY,
    document_id VARCHAR(36) NOT NULL REFERENCES knowledge_document(id) ON DELETE RESTRICT,
    document_revision INTEGER NOT NULL CHECK (document_revision > 0),
    status VARCHAR(24) NOT NULL DEFAULT 'pending',
    note TEXT NOT NULL DEFAULT '',
    submitted_by INTEGER NOT NULL,
    decided_by INTEGER,
    document_snapshot JSONB NOT NULL DEFAULT '{}'::jsonb,
    created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT uq_admin_review_document_revision UNIQUE(document_id, document_revision),
    CONSTRAINT ck_admin_review_status CHECK (status IN ('pending','approved','changes_requested'))
);
ALTER TABLE admin_document_review ADD COLUMN IF NOT EXISTS document_snapshot JSONB NOT NULL DEFAULT '{}'::jsonb;
CREATE INDEX IF NOT EXISTS ix_admin_review_document ON admin_document_review(document_id);
CREATE INDEX IF NOT EXISTS ix_admin_review_status ON admin_document_review(status);
COMMIT;
