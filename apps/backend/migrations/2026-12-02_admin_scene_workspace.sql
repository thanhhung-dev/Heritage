-- Additive editor state. Existing camera, interactive and highlight records remain authoritative.
BEGIN;
CREATE TABLE IF NOT EXISTS admin_scene_workspace (
    scene_id integer PRIMARY KEY REFERENCES scene(id) ON DELETE CASCADE,
    version integer NOT NULL DEFAULT 1 CHECK (version > 0),
    settings jsonb NOT NULL DEFAULT '{}'::jsonb
);
COMMIT;
