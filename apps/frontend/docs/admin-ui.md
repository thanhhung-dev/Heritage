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
| Complete R2 bucket browser | `features/knowledge/R2BucketBrowser.tsx` and `r2-browser.module.css` |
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

## Verification

The December 1, 2026 redesign was checked with TypeScript, ESLint, and 21 targeted
Admin/library/heritage tests. A Chrome preview with a local fixture API exercised
sign-in into the dashboard, the management pages, the create-member form, and
mobile navigation. Dashboard/login screenshots cover 1440 px desktop and 390 px
mobile widths; the dashboard had no page-level horizontal overflow or uncaught
JavaScript exceptions. This fixture run does not validate a deployed backend or
real R2 writes.

## Complete R2 bucket browser

`/admin/storage` lists the root and nested prefixes of the configured knowledge
bucket, including folders outside the backend's writable knowledge prefix. The
same-origin `/api/admin/r2/entries` Node route verifies the bearer token against
the configured identity API and requires `storage.read` on modern identities.
Legacy identities must still be verified as Admin by that API. Folder queries
cannot select a different bucket. The route only lists objects; upload, deletion,
and other mutation workflows continue to use the existing document administration API.

Set `R2_ENDPOINT_URL`, `R2_ACCESS_KEY_ID`, `R2_SECRET_ACCESS_KEY`, and
`R2_KNOWLEDGE_BUCKET` in the frontend server environment (`.env.local` locally),
then restart Next.js. `R2_BUCKET` is accepted as a fallback bucket name. All R2
keys are server-only and must never use a `NEXT_PUBLIC_` prefix or be committed.
The UI shows genuine errors for missing credentials, API denials and R2 outages;
it does not replace bucket listings with sample files. Grid/list views, folder
breadcrumbs, filtering loaded entries, cursor pagination and file metadata are
available without changing objects on R2.
