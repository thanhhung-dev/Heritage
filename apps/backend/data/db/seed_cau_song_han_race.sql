-- Manual dev content seed. One highlight drives four lanes in the S4 player.
BEGIN;
DO $$
DECLARE
    target_scene_id integer;
BEGIN
    -- Earlier tours used S4 for the bridge rotation. Do not attach to those.
    SELECT s.id INTO STRICT target_scene_id
    FROM scene s JOIN heritage h ON h.id = s.heritage_id
    WHERE h.slug = 'cau-song-han' AND s.sequence = 3
      AND s.title ~* '[Đđ]ua[[:space:]]+(ghe|thuyền)'
    FOR UPDATE OF s;

    INSERT INTO scene_highlight (
        scene_id, model_url, position, rotation, scale,
        animation_type, start_seconds, end_seconds
    )
    SELECT target_scene_id, '/models/cau-song-han/ghe-dua.glb',
           '[-82,0,166]'::jsonb, '[0,3.141592653589793,0]'::jsonb, '[1,1,1]'::jsonb,
           'han-river-boat-race', 0, NULL
    WHERE NOT EXISTS (
        SELECT 1 FROM scene_highlight
        WHERE scene_id = target_scene_id AND (
            animation_type = 'han-river-boat-race' OR model_url ~ '/ghe-dua[.]glb([?#]|$)'
        )
    );
END;
$$;
COMMIT;
