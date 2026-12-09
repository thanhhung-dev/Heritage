# Chat API and local verification

Updated locally on 2026-11-30 for tour conversation persistence, steps 0–2.
The approved missing `BigInteger`/`false` imports are fixed. Targeted backend
checks ran 58 tests: 56 passed, with one failure and one error in the existing
provider HTTP-contract test (both reproduced on HEAD plus the two import fixes).
Conversation API tests use isolated SQLite, signed JWTs and mocked retrieval/LLM.
Additional disposable PostgreSQL 17.9 service checks passed for concurrent first
sends, ordered history, current rollback/deletion, cancellation and lock timeout.
This does not validate a PostgreSQL 16 deployment, real inference or migration.
The new migration is written, not executed. See the linked implementation
progress for logs, the two baseline failures and remaining acceptance gates.
Both legacy and refactored router paths mount `api/conversations.py` around
`services/conversations.py`.

## Scene navigation suggestions — 2026-12-09

Tour chat supports optional scene invitations via `scene_navigation` in the request and response. Older clients that omit `scene_navigation` retain their existing behavior without change.

- **Request (`scene_navigation`, optional; requires `tour_context`):**
  - `action: "suggest"`: opt-in scene matching for a new question against published scenes (title, description, up to 4 interactive highlights) of the same `heritage_id`.
  - `action: "reply"` with `question`: sent when the visitor replies while a previous scene suggestion is pending; a refusal/request to answer immediately continues the pending `question`, while a new topic replaces it.
  - `action: "answer_here"` with `question`: bypasses scene planning and answers `question` immediately in the current scene without re-offering scenes.
  - `action: "arrived"` with `question` and `target_scene_id` (must equal `tour_context.scene_id`): sent once after the visitor navigates to the selected scene and it becomes ready; bypasses scene planning and answers `question` in the destination scene's own conversation scope.
- **Response (`scene_navigation`, optional `SceneNavigationOffer`):**
  - Present on `answer_type: "suggestion"` when 1–3 real scenes (excluding the current scene) match the question using verbatim metadata quotes.
  - Contains `question` and `destinations[]` (`scene_id`, canonical `scene_key`, `scene_title`, `reason`).
  - Kept separate from `follow_up_questions` (which is empty on scene suggestions) and `sources` (always `[]`, because scene metadata is routing data, never historical evidence).
  - Persisted on saved assistant messages and returned by conversation history endpoints; no database schema migration is required.
  - Planner timeouts, invalid JSON, or missing metadata fall back transparently to the normal answer pipeline.

## Scene conversation update — 2026-12-01

The current conversation scope is now account + heritage + canonical area + scene.
`/content/lang-tu-duc/s0` and `/content/lang-tu-duc/s2` use separate conversations;
returning to either scene restores its own history. An unvisited scene is empty.
Changing mode or selected highlight within a scene does not start a new session.
This supersedes the older tour-wide scope description below.

- Owned sends derive scene identity from the existing `tour_context.scene_id`.
  The server checks that the scene belongs to the requested published heritage.
- Restore with `GET /api/chat/conversations/current?heritage_id=1&active_area_id=lang-tu-duc&scene_id=<actual_scene_id>`.
  `scene_id` is the positive database ID, not the route's `s0`/`s2` number.
- Conversation metadata and history now include nullable `scene_id`.
- Omitting scene context/query keeps the legacy tour-wide scope for old clients.
  A scene-scoped conversation ID cannot be appended from another or missing scene.
- `start_new`, deletion, current selection and transaction locks are scoped to
  the selected scene; they do not replace another scene's current conversation.
- Guest storage and component lifecycle use heritage + area + route scene key.
  Guest API requests remain transient and carry only that scene's local history.
- Migration `20261201_scene_conversations` adds nullable `conversation.scene_id`
  and separate partial unique indexes for legacy tour scope and scene scope.
  Existing mixed-scene history is retained without guessing a scene assignment.
  **Migration has been written, not executed on a deployment.**

## Companion mode — sources optional (2026-12-01)

Per the updated product decision, the default is now `CHAT_REQUIRE_SOURCES=false`.
The assistant can discuss heritage, ordinary life, general knowledge, translation,
writing and other topics using model knowledge and the supplied conversation.
It should admit uncertainty and never pretend to have browsed or verified sources.

- `CHAT_REQUIRE_SOURCES=false` controls mandatory citations, not whether search is
  available. Factual questions query the internal repository first (unless
  `use_rag=false`). A standalone question is answered from that evidence in one
  generation. Web search runs only when that answer is `insufficient_evidence`,
  when internal retrieval is empty, or when the user explicitly asks to search
  the web. It does not spend a model turn grading coverage first.
- Follow-up questions are rewritten only when the latest turn is anaphoric or
  elliptical (`ông ấy`, `lăng này`, `còn … thì sao`, an explicit web-search
  follow-up). A standalone question keeps its wording even if history exists.
  Prior assistant turns identify the subject only; their historical claims never
  become evidence.
- Greetings, conversation recall and explicit translation/creative tasks retain
  ordinary companion responses. Retrieved answers use `answer_type=answered`,
  verified citation IDs and `resolution_status=resolved`; plain conversation uses
  `answer_type=conversation`, `sources=[]`, `resolution_status=unverified`.
- Both standalone and tour chat can use bounded Tavily research. It requires
  `TAVILY_API_KEY` and `WEB_RESEARCH_ENABLED=true` (the default). Explicit requests
  to search the web bypass a sufficient-coverage decision, but retain tour scope,
  approved HTTPS domains, extraction limits and the existing research deadline.
- Grounded prompts support historical people and family relationships; they are
  not restricted to places/artifacts unless an explicit server-owned scope applies.
  The answer model decides `answered` or `insufficient_evidence`; coverage is not
  graded before that call. Web excerpts are still graded after retrieval and before
  they can be cited. Partial evidence can support a qualified answer; absent evidence
  after the web fallback produces `insufficient_evidence`. Invalid JSON or a truncated
  answer is a 503 service error. An answered claim that cites nothing usable is not
  another search: it returns `insufficient_evidence` with no sources. Sources are never attached by guess.
- Web sources remain marked `source_type=web`, `verification_status=unreviewed`;
  they are never ingested into the internal knowledge base. Failed or disabled
  search is reported accurately rather than presented as successful research.
- Tour identity, same-area passage/highlight filters, JWT ownership, server
  history, cancellation and deadlines remain enforced. Scene labels are not evidence.
- `CHAT_REQUIRE_SOURCES=true` retains strict source-required answers, with web
  supplementation also available for standalone chat. No migration or frontend
  schema change is required. A running deployment must reload the backend code.
- The older sections below describe source-required mode unless stated otherwise.

## Endpoints

| Method and route | Authentication | Success |
| --- | --- | --- |
| `POST /api/chat/stream` | None (same transient chat access as `/api/chat`) | 200, server-sent `status` events followed by `result` or `error` |
| `POST /api/chat/message` | Optional access JWT | 201, committed user/assistant pair |
| `POST /api/chat/message/stream` | Required access JWT | 200 SSE; result contains real IDs only after commit |
| `GET /api/chat/conversations/current?heritage_id=1&active_area_id=lang-tu-duc` | Required access JWT | 200, `conversation` metadata or null; read-only |
| `GET /api/chat/conversations?limit=50&offset=0` | Required access JWT | 200, own conversations ordered by latest update |
| `GET /api/chat/conversations/{id}/messages?limit=100&offset=0` | Required access JWT | 200, chronological messages and `total_messages` |
| `DELETE /api/chat/conversations/{id}` | Required access JWT | 204, messages and citations cascade |
| `GET /api/admin/interactive-highlights/{id}/passages` | Admin JWT | 200, reviewed links |
| `POST /api/admin/interactive-highlights/{id}/passages` | Admin JWT | 201, link one existing OpenSearch passage |
| `DELETE /api/admin/interactive-highlights/{id}/passages?passage_id=...` | Admin JWT | 204, unlink one passage |

List limits are 1–100; history limits are 1–500. Offset must be nonnegative.
`POST /api/chat` remains available as the legacy transient contract; it does not
save history. Legacy persisted clients use `/api/chat/message`. Signed-in tour
UI uses `/api/chat/message/stream`; guest tour UI and standalone chat remain on
transient `/api/chat/stream`. The latter never saves conversation history in DB.

The stream emits JSON in SSE `data` frames. `status.stage` values are:
`analyzing`, `searching`, `graph_search`, `web_search`, and `synthesizing`.
Search stages are emitted only when that retrieval step runs; `web_search` is
emitted only when external source lookup starts. A successful request ends with
`{"type":"result","data":<normal chat response>}`. An unsuccessful request
ends with `{"type":"error","message":"...","status":<HTTP status>}`.

### Current tour conversation and persisted streaming

`POST /api/chat/message/stream` requires `heritage_id` and canonical
`active_area_id`, with optional `conversation_id` and `start_new=false`.
The published heritage must match the area. `conversation_context` is forbidden
even when empty or creating the first conversation; unknown fields, including
summary payloads, are rejected. History comes from the server.

Without an ID the service reuses the current owned conversation for that tour,
or creates it on the first successful send. `start_new=true` cannot be combined
with an ID. It replaces current only if the new turn commits successfully.
Opening a tour or clicking new without sending does not create an empty row.
An archived ID returns 409, a foreign-owned ID 403, and an unknown ID 404.
Validation before streaming uses HTTP errors; failures after opening SSE use
the error event. No successful result is emitted before the pair and citations
commit. A disconnect after commit can still leave a saved turn; no automatic
POST retry or exactly-once guarantee is provided.

PostgreSQL transaction advisory locks serialize sends/current changes for one
account/heritage/area, including first creation. Lock acquisition is bounded
to five seconds and sends have the configured overall chat deadline. A partial
unique index backs current selection. Deleting current never selects an older
archived conversation as a replacement.

For restoration, read current then use
`GET /api/chat/conversations/{id}/messages?latest=true&limit=100`.
The response includes `has_more` and `before`; pass that UUID with `latest=true`
to load older messages. Pages are chronological, with stable `(created_at,id)`
ordering. Cursor/latest mode cannot be combined with a nonzero offset. Existing
offset pagination is retained. Reading history never creates a conversation.

**Rollout prerequisite:** migration `20261130_current_conversation` adds
`is_current`, backfills the newest valid canonical owned tour conversation, and
creates the partial index. It has not been run. No summary fields, route or
worker are implemented. See [implementation progress](../../docs/chat-conversation-mvp.md#7-kế-hoạch-và-tiến-độ-triển-khai).

## Request and response

```json
{
  "message": "Giới thiệu câu chuyện đang xem tại Khiêm Lăng.",
  "conversation_id": null,
  "active_area_id": "lang-tu-duc",
  "heritage_context": {"slug": "lang-tu-duc"},
  "scene_context": {"key": "s0", "title": "Hòa Khiêm Điện"},
  "conversation_context": []
}
```

Only `message` is required for standalone chat. Optional `heritage_id` must refer
to a published heritage; its server-side slug must match the selected area.
Structured heritage/scene context requires a registered `active_area_id`; a
heritage-context slug must match it. Bounded strings are accepted as legacy hints.
Hints and history are user data, never historical evidence or system instructions.

Tour requests may include `recent_suggestions`, an optional list of up to six
previously displayed questions (1–200 characters each). Older clients may omit
it. This hint only reduces repeated suggestions; it is not evidence or a signal
of a lasting user preference. The existing `follow_up_questions` response field
contains zero to two suggestions for cited tour answers. In the answered path,
the local NetworkX heritage graph proposes a related place only when the place
is named in both the answer and a cited internal passage. Previously displayed
questions are suppressed. This path does not call the model a second time;
uncited, web-only, social, recall and out-of-scope replies have no follow-ups.
The separate `/api/chat/suggestions` opening-chip endpoint may still use the
optional model planner; its invalid or timed-out output remains an empty list.
The UI displays suggestions only for the latest assistant reply. The client does
not currently distinguish a suggestion click from an identical typed question.
Opening-chip planning uses the cancellable `llama_server` backend, at most three
candidates and an 8-second budget within the chat deadline. The in-process
`llama_cpp` backend skips this optional pass. Legacy unscoped chat with no evidence
returns `insufficient_evidence`; scoped Tavily research remains in the tour service.

Messages must contain 1–8,000 characters after trimming. Client context contains
at most six user/assistant messages, 2,000 characters each, 6,000 total. Each
heritage/scene context is limited to 2,000 serialized characters. Invalid request
fields, UUIDs or unsupported roles return 422.

Saved conversations still load that bound from PostgreSQL. When `REDIS_HOST` is
set, the context worker prepares the same bound after each committed turn. The
next turn uses the snapshot only if `through_message_id` is still the latest
saved message. A miss, a stale snapshot, or a Redis error reads PostgreSQL and
does not change the answer contract. The snapshot is user history, not evidence.

Questions about this conversation are answered from the saved user and assistant
turns. Those turns are not historical evidence. The model must use
`answer_type=conversation` and no sources for them; the server keeps that answer
instead of treating it as out of scope. Heritage facts still require passages.

### Optional tour companion context

The tour client additionally sends `heritage_id` and a bounded `tour_context`:

```json
{
  "message": "Kể thêm về điểm đang chọn.",
  "active_area_id": "lang-tu-duc",
  "heritage_id": 1,
  "tour_context": {
    "scene_id": 3,
    "mode": "standard",
    "highlight_id": 4,
    "story_id": null,
    "completed_story_ids": [],
    "narration": "partial"
  }
}
```

IDs above illustrate the inspected development payload, not stable seed data.
The server validates published heritage → scene → interaction/highlight ownership
and the interaction's mode against SQL data before retrieval. Client labels are
not authoritative. Mode is `scene`, `standard`, `free`, or `walk`; a highlight is
invalid in `scene`. Narration is `unavailable`, `not_started`, `partial`,
`completed`, or `skipped`, and is a UI hint, not historical evidence.

`completed_story_ids` contains at most 32 IDs, each 1–80 characters. A requested
`story_id` must match an editorial branch for the resolved scene/point and its
exact question. Each branch requires its reviewed passage IDs both in retrieved
evidence and in the answer's citations. Invalid relations or branch requests
return 422; unavailable identity storage returns 503. Requests without
`tour_context` retain their existing contract.

Responses and saved assistant history include optional `reply_context`:
`scene_id`, canonical `scene_key`/`scene_title`, `mode`, `highlight_id`/
`highlight_title`, and `story_id`. Non-answered replies clear `story_id`; local
scoped service-unavailable replies retain validated scene/point identity. Tour
replies return up to three server-filtered follow-up questions for the active
area or verified artifact. Old messages without metadata remain unlabeled.

The single-load heritage/tour payload adds optional-default-empty `guide_stories`
to scenes and interactive highlights. The registry is currently empty: no
Khiêm Lăng historical branch has approved independent sources. See
[`docs/tour-guide-mvp.md`](../../docs/tour-guide-mvp.md) for the pilot audit,
session lifecycle, verification evidence, and remaining acceptance gates.

The 201 response includes:

- `conversation_id`, `message_id`, `answer`.
- `sources`: cited passage id, URL and retrieval metadata. Internal passages with a location note carry that label in `doc` for saved citation titles; web hits carry the page title in `doc`.
- `citations`: normalized records with `id`, `message_id`, `source_title`,
  `source_url`, `relevance_score`. Unsafe URLs and nonfinite scores are removed.
- `answer_type`, `needs_user_choice`, `clarification_question`, `suggestions`.
- `abstained`, `abstention_reason`, `active_area_id`, `follow_up_questions`.
- Existing correction/entity/intent/resolution fields.

`answered` requires retrieved citations. `conversation` covers nonfactual social
replies without invented citations. Clarification asks a safe question and does
not invent evidence. `insufficient_evidence` and `out_of_scope` set `abstained`;
service outages in a local locked tour use `abstention_reason=service_unavailable`.
History returns these outcomes, the original sources and normalized citations,
including their original order, with every stored message.

## Ownership, Guest and continuation

Signed-in requests send `Authorization: Bearer <access_token>`. Ownership comes
from the verified JWT subject and active account record. Client-supplied account
IDs are not accepted. Invalid, expired, wrong-purpose or malformed supplied
credentials are rejected with 401, rather than silently becoming Guest requests.

Guest requests omit Authorization. The legacy `/chat/message` endpoint can
create a null-owner record, but its UUID grants no read, append, delete or claim
permission. The tour Guest UI does not use that endpoint: it stores a versioned
per-tour envelope in localStorage and calls transient `/chat/stream` with bounded
history. After seven inactive days it no longer restores that envelope. Merely
opening/reading it does not extend expiry. Guest storage is capped at 1 MiB per
tour (UTF-16 estimate); storage errors or missing Web Locks show an in-memory-only
warning rather than silently dropping older messages. Web Locks serialize sends
across same-origin tabs. Successful login clears the guest chat namespace and
loads the account's current conversation without importing any guest messages.

Owners resume by sending `conversation_id`. The server supplies bounded history
from the database and rejects replacement client history with 400. The persisted
area is inherited if omitted; switching or removing its scope is rejected. Open
a new conversation when switching tours. Another account receives 403 for read,
append and delete; an unknown UUID returns 404. Management without a JWT returns
401. Accounts that have been disabled or deleted cannot use saved chat.

The tour UI discovers current on the server, without relying on a browser
pointer, so the same account can restore on another device. Standalone chat is
not opted into this persistence lifecycle. Auth changes reset the old tour state
and abort pending requests, including changes in another browser tab. An invalid
account token does not silently fall back to guest chat. Logout does not delete
account history in DB; account inactivity expiry is not implemented.

## AI, transaction and failures

Chat retrieval is OpenSearch hybrid, then an in-process join to `graph-index.json`
when that file sits beside a configured snapshot. Microsoft `global_search` stays on
`/api/graphrag/query` and is not called from `/api/chat`. Area-locked requests keep
retrieval filters, source validation and safe follow-up questions. Scene changes supply
current story labels while retaining the same area-owned conversation. Assistant history is never accepted as source evidence.

Area scope is enforced by `active_area_id` metadata, not a blacklist of place
names. A passage about the active site may mention another place; related
questions may use it when it actually supports the answer. Explicit requests
for another registered tour are generated as normal `out_of_scope` chat
responses with no sources. The server permits the destination name only for
navigation and falls back to safe wording if the model cites evidence, emits
links/source labels, dates, or historical claims in that response.

An area-locked tour turn in source-required mode makes one structured generation
call, including greetings and explicit out-of-scope questions. Companion mode
returns a pure greeting or a visitor-operations question (ticket price, opening
hours, parking) without retrieval, web search, or a model call. A selected badge
with no reviewed links or no usable linked evidence abstains without invoking the model.
The internal JSON contains `answer_type`, `answer`, `source_ids` and optional
`follow_up_questions`. `answered` still requires citations belonging to the
bounded active-area Passages. A partially supported answer remains `answered`:
it states that the requested detail is unverified, then may present only the
related fact supported by its citation. Other outcomes cannot attach citations.
Invalid JSON, invalid citations and unsafe scope output are discarded. A factual
turn without a citation that belongs to the retrieved passages abstains; raw passage text is not returned as the answer.
Retrieval/context service failures retain their HTTP
errors; the total request deadline remains unchanged.

Bounded user/assistant turns are retained in the generation prompt to resolve
pronouns, omitted subjects and confirmation questions; they are not historical
evidence. Server-validated scene/highlight titles identify what the visitor is
viewing. Passage labels remain attached to their text so the model can assign
source IDs correctly. Rejected tour answers log a reason category without user
text or model output; they return `insufficient_evidence` with no sources instead
of a raw passage dump. The response contract remains unchanged.
For anaphoric turns the retrieval query is rewritten from bounded prior user
topics. Standalone questions are not rewritten. A locked tour still appends the
server-owned scene hint without a model call.

P2 applies to a server-validated `(active_area_id, scene_id, mode, highlight_id)`.
PostgreSQL `interactive_highlight_passage` stores each reviewed pair of badge ID
and OpenSearch `_id`, plus the SHA-256 content hash and source `object_key`/`bucket`
at review time. One passage may be linked to multiple badges. An admin supplies
the actual passage ID to the link endpoint; the backend reads the passage and
checks its text hash and area before committing the link. It does not infer a
link from popup labels. Duplicate labels therefore cannot grant access to a
different badge's sources. Admin listing and unlinking do not modify the corpus.

After badge selection, chat retrieves using the existing hybrid ranking but
restricts both OpenSearch branches to the linked IDs and current area. It checks
the returned `_id`, area, current text hash and source provenance again; only
verified chunks can reach the prompt or citations.
The selected point's short title is a reference hint, not evidence. No links,
stale/changed passages, or no relevant linked evidence yields
`insufficient_evidence`, without a general area fallback. Deselecting the badge
returns to P1 area retrieval. `artifact_key` remains in the existing database
and admin edit API but is not used for P2 retrieval. The link map is never
included in chat responses or saved `reply_context`.

The new Alembic migration is supplied but has **not** been applied to a real
database; no real passage links have been entered or audited. Existing badges
will not have P2 evidence until an admin reviews and links their actual passages.
Reimported passages with changed IDs, text hashes or provenance require review
again. Citation checks still apply; source locking alone cannot guarantee every
claim in generated text is correct.

Chat inference is bounded by `CHAT_TIMEOUT_SECONDS` (default **120 seconds**),
shared by `/api/chat`, `/api/chat/message` and area-locked tour generation in both
router paths. Set it in the backend environment to a finite positive number of
seconds; invalid values fail startup. This is the total retrieval and
answer-generation budget, not an additional budget for each phase.
`LLAMA_SERVER_TIMEOUT` remains the separate upstream HTTP timeout; increasing it
alone does not extend the chat deadline. A 504 detail reports the configured
chat limit rather than a hard-coded 30 seconds.

The backend initializes BGE-M3 and encodes a short warmup query in its lifespan
before accepting requests. It then sends one 1-token chat completion with the
same system prompt so llama-server can fill its KV cache. A missing llama server
does not block startup. First-start imports/model loading therefore do not
consume the first user's chat deadline. Startup can take longer on a cold cache;
wait for `Query embedding model ready` and Uvicorn's startup-complete log before
sending chat requests. Embedding initialization failure fails startup and releases
database/tracing resources instead of reporting a ready API with a cold model.

Both messages and all citations commit in one transaction before a 201 response.
Timeout, cancellation, provider failure, invalid output and persistence errors
roll back partial turns. A row lock serializes continuation/deletion of the same
conversation.

| Failure | Persisted API result |
| --- | --- |
| Inference timeout, fallback disabled | 504 with safe Vietnamese detail |
| Provider/generation failure, fallback disabled | 500 with safe Vietnamese detail |
| Database transaction failure | 500 with safe Vietnamese detail |
| Database unconfigured | 503 |
| Ownership mismatch | 403 |
| Invalid credentials or missing required credentials | 401 |
| Inconsistent saved scope or replacement history | 400 |

Local fallback is enabled only with `APP_ENVIRONMENT=local` and
`CHAT_DEVELOPMENT_FALLBACK=true` (local default). Local primary inference has an
8-second budget within the configured outer chat limit (120 seconds by default).
Standalone chat can try Gemini through `GOOGLE_API_KEY`; if unavailable, it returns a clearly labeled Development
mock. It uses actual retrieved sources where available and a clearly labeled demo
source otherwise. It never invents a public source URL. Locked tours abstain on
outage without calling general Gemini or attaching demo/foreign citations.
Production/test/staging do not enable this fallback. Setting
`CHAT_DEVELOPMENT_FALLBACK=false` enables strict failure testing locally.

## Run on Windows

From repository root, with the project's existing Python environment:

```powershell
.\start-backend.ps1 -Port 8000
# Equivalent:
& "C:\Capstone 1\.venv\Scripts\python.exe" scripts/run-backend.py --port 8000
```

The launcher loads `.env` before security/API imports and explicitly uses
`asyncio:SelectorEventLoop` on Windows, which psycopg async requires. Direct
Uvicorn startup can choose the incompatible Windows Proactor loop.

The previously approved local `heritagegraph` chat-scope migration was applied;
that verification recorded `20261106_chat_scope`. The new
`20261119_highlight_passage` migration has not been run. The compatible existing
tables are singular `conversation`, `chat_message`, `message_citation`, with ownership referencing
`account.id`. Do not create parallel plural tables or run `create_all()` in
production. Migration tooling must already exist in the selected interpreter:

```powershell
python -X utf8 -m alembic -c apps/backend/alembic.ini current
# Only against an explicitly approved target database:
python -X utf8 -m alembic -c apps/backend/alembic.ini upgrade head
```

Open `http://localhost:8000/docs`. Register/login two test accounts, authorize as
A, create a message and record its conversation UUID. Read the list/history,
append a turn, then authorize as B and confirm read/append/delete of A's UUID
return 403. Delete as A: 204, followed by 404; verify B's conversation still exists.
Without authorization, send a new Guest message (201), then confirm its UUID
cannot be resumed (403) and management requires login (401).

See [the completed audit](CHAT_TASK_AUDIT.md) for executable commands, exact test
results and the distinction between controlled AI IO and real-model evaluation.
