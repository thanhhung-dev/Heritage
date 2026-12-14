# Admin UI and icons

The Admin workspace lives under `app/(admin)/admin`. Its shared layout mounts
`features/admin/AdminShell.tsx`; `/admin` renders `DashboardPage` and `DashboardView`.

## Where to change icons

- `features/admin/AdminIcon.tsx`: named imports from `lucide-react`, the typed icon
  registry, default size (20 px), and decorative accessibility defaults.
- `features/admin/admin-icon.module.css`: inherited color and stroke width.
- `features/admin/DashboardIcon.tsx`: compatibility mapping for existing sidebar names.
- `features/knowledge/DesignIcon.tsx`: maps functional library/upload icons to Lucide.
  Brand artwork continues to use the original SVG assets.
- `public/admin-dashboard`, `public/knowledge-icons`, and `access/icons`: original
  exported SVG files. Functional icons migrated to Lucide do not require editing them.

Use `<AdminIcon name="upload" size={16} />` alongside a visible action label. Give
icon-only buttons an `aria-label` on the button. Import specific Lucide components
into the registry instead of loading the entire icon set dynamically.

## Styling and page ownership

| Area | Source |
| --- | --- |
| Sidebar, breadcrumbs, account menu, mobile navigation | `features/admin/AdminShell.tsx` and `admin-shell.module.css` |
| Dashboard cards, regional coverage and processing counts | `features/admin/DashboardView.tsx` and `dashboard.module.css` |
| Reviews, ingestion, members, roles and activity log | Respective `features/admin/*Page.tsx` and `figma-ops.module.css` |
| Heritage tour list and editing forms | `features/admin/heritages/heritages.module.css` |
| Document Library and upload workflows | `features/knowledge/knowledge.module.css` |
| Bucket-backed Document Library and Tours | `features/knowledge/R2BucketBrowser.tsx` and `r2-browser.module.css` |
| Admin sign-in | `features/admin-auth/AdminSignIn.tsx` and `admin-sign-in.module.css` |

The shell scopes `--admin-text`, `--admin-muted`, `--admin-border`,
`--admin-accent`, `--admin-accent-soft`, and `--admin-icon-stroke`. Keep changes
inside Admin styles so the public experience retains its own appearance. Inter
is loaded from the installed font package in the Admin route layout.

Use warm orange for primary actions and selected navigation, and explicit text
alongside status colors. Charts and counts must use API data or clearly labeled
preview data; do not add simulated growth indicators. Provide visible keyboard
focus, responsive tables, and reduced-motion behavior when adding animation.

Sidebar open/collapsed preferences persist in `localStorage`, separately for
desktop and mobile (`heritage:admin:sidebar:desktop:v1` and
`heritage:admin:sidebar:mobile:v1`). Defaults are expanded on desktop and collapsed
on mobile. Only explicit user toggles write a preference; storage failures leave
navigation usable. These keys contain presentation preferences only.

References: [Lucide global styling](https://lucide.dev/guide/lucide/advanced/global-styling)
and [Lucide for React](https://lucide.dev/guide/react).

## Audio available for a place

Audio & Transcript and the Studio audio tab list existing MP3, WAV, OGG and M4A
files from `storage/<province>/<heritage-slug>/audio/`, including language
subfolders and paginated results. The folder and public URL base come from an
existing model, image or audio asset on the selected heritage. Display region
labels are never treated as storage keys. If no asset identifies the folder, the
editor explains this and still permits a new upload.

Listing uses the existing authenticated Heritage R2 browser and its
`heritage.read` grant. A narration track must exist before selecting a file.
Selection changes the draft only; Save attaches the URL through the existing
audio API. It does not copy or delete R2 files, automatically assign tracks, or
change the upload destination.

## Verification

The December 1, 2026 redesign was checked with TypeScript, ESLint, and 21 targeted
Admin/library/heritage tests. A Chrome preview with a local fixture API exercised
sign-in into the dashboard, the management pages, the create-member form, and
mobile navigation. Dashboard/login screenshots cover 1440 px desktop and 390 px
mobile widths; the dashboard had no page-level horizontal overflow or uncaught
JavaScript exceptions. This fixture run does not validate a deployed backend or
real R2 writes.

## Bucket-backed screens and folder management

| Main screen | R2 bucket | Editor/workflow route |
| --- | --- | --- |
| `/admin/documents` — Document Library | `R2_KNOWLEDGE_BUCKET` (`knowledge-heritage`) | `/admin/documents/library` and existing upload/review routes |
| `/admin/heritages` — Tours di sản | `R2_HERITAGE_BUCKET` (`heritage`) | `/admin/heritages/manage` and existing scene editor routes |

There is no separate R2 storage menu. The former `/admin/storage` route redirects
to Document Library. The two main screens show real R2 listings and errors instead
of sample folders. Knowledge upload/metadata workflows retain their provider on
subroutes; the main bucket browser does not depend on the legacy knowledge API.

`/api/admin/r2/entries?space=knowledge|heritage` verifies the bearer token against
the configured identity server. Modern knowledge access requires `knowledge.read`
and `storage.read`; heritage access requires `heritage.read`. Folder mutations
at `/api/admin/r2/folders` additionally require `storage.manage` or
`heritage.manage`, respectively. Legacy identities are still verified as Admin by
the identity API. A caller can select only these two server-configured workspaces,
never an arbitrary bucket.

Folder creation writes an empty marker with `If-None-Match: *`. Rename/delete
operate on empty markers only, reject populated prefixes and bucket roots, and
never delete child objects recursively. Rename checks that its destination is
unused and rolls back its empty destination if removing the source fails. The UI
requires typing the selected folder name before deletion.

Set `R2_ENDPOINT_URL`, `R2_ACCESS_KEY_ID`, `R2_SECRET_ACCESS_KEY`,
`R2_KNOWLEDGE_BUCKET`, and `R2_HERITAGE_BUCKET` in the frontend server environment
(`.env.local` locally), then restart Next.js. `R2_BUCKET` is a fallback knowledge
bucket name. These variables must never use a `NEXT_PUBLIC_` prefix or be committed.

The bucket integration was verified with 20 targeted tests and live R2 folder
checks in both buckets. Unique disposable folders were created, renamed and
deleted; attempts to change populated folders or bucket roots were rejected.
The browser check exercised User sign-in → Admin login → Dashboard, both main
screens, and create/rename/delete dialogs in each screen. All disposable test
markers were removed afterward. Authentication in the isolated browser preview
used a fixture identity API; R2 listings and folder operations used the real buckets.
