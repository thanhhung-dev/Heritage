-- Manual content seed, NOT part of Alembic or application startup.
-- Apply only after the timing migration and approval for the target database.
-- Existing rows with the same scene/model URL are preserved on repeat runs.
BEGIN;

DO $$
DECLARE
    target_scene_id integer;
BEGIN
    -- Routes use sequence + 1: s5 is sequence 4, not a fixed database ID.
    SELECT s.id INTO STRICT target_scene_id
    FROM scene s
    JOIN heritage h ON h.id = s.heritage_id
    WHERE h.slug = 'cung-an-dinh' AND s.sequence = 4
    FOR UPDATE OF s;

    INSERT INTO scene_highlight (
        scene_id, model_url, position, rotation, scale,
        animation_type, start_seconds, end_seconds
    )
    SELECT target_scene_id,
           'https://pub-0182e2e340f94d6ea22f3a9db40efe85.r2.dev/storage/hue/cung-an-dinh/models/visitors/' || v.filename,
           v.position::jsonb, v.rotation::jsonb, '[1,1,1]'::jsonb,
           NULL, v.start_seconds, NULL
    FROM (VALUES
        ('photographer.glb', '[2.24,0.22,0.78]', '[0,2.25,0]', 3.0),
        ('pose-v.glb', '[3.6,0.445,0.35]', '[0,-1.5707963267948966,0]', 4.0),
        ('pose-casual.glb', '[3.6,0.445,0.1]', '[0,-1.5707963267948966,0]', 5.0)
    ) AS v(filename, position, rotation, start_seconds)
    WHERE NOT EXISTS (
        SELECT 1 FROM scene_highlight existing
        WHERE existing.scene_id = target_scene_id
          AND existing.model_url =
              'https://pub-0182e2e340f94d6ea22f3a9db40efe85.r2.dev/storage/hue/cung-an-dinh/models/visitors/' || v.filename
    );
END;
$$;

COMMIT;
