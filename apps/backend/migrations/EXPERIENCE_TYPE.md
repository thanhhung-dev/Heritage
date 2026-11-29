# Story and Metaverse

`heritage.experience_type` is required and accepts `story` or `metaverse`.
Existing rows and new rows without an explicit type default to `story`.
This classification does not change or delete scenes, models, or media.

The public API exposes the additive `experience_type` field on list items,
content `heritage`, and tour `payload.heritage`. Pydantic includes the enum
and its default in the generated OpenAPI schema. Metaverse content can have
no scenes while its 3D space is being prepared. The frontend content layout
opens a separate Metaverse viewer for that type instead of the Story player.
The viewer reuses the GLB loader and existing walk controls (WASD and mobile
joystick), with loading/error states, retry, pause/resume, and return to start.
It does not require Story scenes. Without a model URL, it shows a preparation
screen. Multiplayer and floor detection are not implemented. Walk controls use
mesh collision rays for walls and obstacles.
The initial pose uses a matching embedded camera (or a single perspective camera)
when available; otherwise it uses the fitted overview. A model-specific ground
level spawn must be authored in each location's model coordinate system.

## Per-location Metaverse configuration

`heritage.metaverse_config` is a nullable JSONB document, exposed on list,
content and tour responses as a typed Pydantic object (and in generated OpenAPI).
It is independent of Story scenes. Example structure (illustrative coordinates,
not a verified spawn for an existing location):

```json
{
  "spawn": {"position": [2, 1.8, 4], "target": [2, 1.8, 3]},
  "highlights": [{
    "id": 1,
    "sort_order": 0,
    "popup_title": "Exhibit title",
    "popup_text": "Verified exhibit description",
    "lens_pos": [2, 1.2, 0],
    "media_url": "media/exhibit.jpg",
    "media_type": "image",
    "audio_url": null
  }]
}
```

Spawn vectors and marker positions have exactly three finite coordinates.
Position and target must differ; exhibit IDs must be unique within a location.
Media/audio URLs follow the existing R2 asset policy. `lens_pos: null` permits
an exhibit available only through the list. The viewer pauses walking while
the exhibit dialog/list is open and resumes without moving the camera.

Old data/API responses with no config remain readable: no invented exhibits
or filename-specific spawn are used. If spawn is absent, the viewer uses an
embedded GLB camera when available, then the overview fit. To guarantee an
interior starting point, author `spawn` for that location before publishing.
Changing the model requires rechecking spawn and exhibit coordinates together.
No authoring/write API is introduced by this change.

Prepared migration: `20261129_metaverse_config` (after
`20261129_metaverse_model_url`); standalone equivalent:
`2026-11-29_metaverse_config.sql`. Neither migration nor content updates are
applied automatically. Apply the migration only after approval, before running
the updated backend ORM against an existing database.

`heritage.metaverse_model_url` stores the independent Metaverse GLB URL or R2
object key, following the existing asset URL policy. It is nullable until a
model is supplied. The API includes it on list items, content `heritage`, and
tour `payload.heritage`; a Metaverse tour's `modelUrl` uses only this field,
without falling back to Story assets. An older API that omits experience type
on an empty record produces a data-update message instead of a false not-found
message. The running API must be updated to expose these fields; the frontend
never infers Metaverse type from the title or reads the database directly.

To assign a supplied asset, set `heritage.metaverse_model_url` for heritage 48
(`Ẩm Thực Huế`) to its HTTPS URL or R2 object key. No admin upload form or write
API is added. The schema migration is `20261129_metaverse_model_url`, with
repeatable SQL equivalent `2026-11-29_metaverse_model_url.sql`.

Alembic revision: `20261129_experience_type`, following
`20261119_highlight_passage`. The repeatable SQL equivalent is
`2026-11-29_experience_type.sql`; it can also be applied to databases managed
with the repository's standalone SQL migrations. Alembic can safely apply
this revision later if the SQL was already applied; do not skip earlier revisions.

On 2026-11-29 the SQL migration was applied to the connected development database
in a transaction. Heritage 48 (`Ẩm Thực Huế`) was explicitly changed to
`metaverse`; the other 16 records remained `story`. This content assignment is
not part of the schema migration and is not repeated on other databases.
The Alembic revision ledger was not changed by the standalone SQL application.
The standalone Metaverse URL migration was also applied on 2026-11-29.
Saving an R2 object key was verified within a savepoint and rolled back;
heritage 48's actual `metaverse_model_url` remains NULL pending the real model.
