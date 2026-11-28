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
screen. Multiplayer, floor detection, and mesh collision are not implemented.
The initial pose uses a matching embedded camera (or a single perspective camera)
when available; otherwise it uses the fitted overview. A model-specific ground
level spawn still needs verification against the supplied GLB.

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
