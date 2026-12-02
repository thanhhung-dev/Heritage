# HER-263 heritage management and tour workspace

Mock frontend implementation of the seven supplied Heritage (4) frames: heritage list, empty search, delete confirmation, create heritage, edit information, media and 3D assets, and tour storyboard. Includes HER-294 (tour workspace and scene create/edit) and HER-295 (scene management and ordering).

- Authenticated route: `/admin/tours` using the existing Admin guard. The Heritage Tours sidebar item is below Dashboard and opens the list. Create Heritage, Edit Info and Open Tour Workspace lead to the corresponding views.
- Development previews: `/preview-heritage-manager` and `/preview-tour-workspace`, unavailable in production.
- Six isolated heritage fixtures support title/slug/region search, publication/region/model filters, table/grid display, page size and pagination, preview, and delete confirmation.
- Create/edit validates title and unique slug, supports location, languages, launch date and publication state. Publishing requires a complete checklist. Incomplete records can be saved as drafts.
- Create shows the supplied compact Before publishing note; edit shows Editorial guidelines with the three-line English copy. Missing publish requirements remain available in a collapsed disclosure in the alert, without a duplicate checklist panel. Create/edit and workspace headers expose a bordered Back to heritage list button.
- Returning to a browser tab revalidates Admin access in the background without remounting an authorized page. Back/Forward between list and editor/workspace views preserves saved mock records; leaving a dirty view requests confirmation. Refresh still resets the mock session.
- Model readiness in filters and the attention KPI requires both exterior and interior assets to be ready.
- Media cards support local selection/drop, replacement/removal, extension/MIME/size checks, GLB header validation, image/audio/video previews, and sample progress/error states. GLB files show metadata and an icon; there is no 3D renderer or optimizer in this screen.
- All workspace labels and mock content are in English.
- The tour selector uses independent fixtures. Scenes can be created and edited with title, slug, description, duration, model source, ambient selection, guide questions and local image/video previews.
- Overview remains first. Other scenes support native drag/drop and keyboard/touch-accessible up/down buttons. Order must be explicitly saved.
- Unsaved changes are guarded when changing scene/tour, following a navigation link or closing/reloading the tab.
- Development mock testing tools can fail the next save; Retry preserves the draft and order.
- Draft preview displays the scene sequence, not the separate 3D authoring/player features.

## Backend handoff

No heritage/scene/tour management requests or uploads are sent to a server. Mock changes and local file previews live only in the mounted page session and are lost on reload. Object URLs are released on unmount. Replace the mock save handlers and fixtures after the backend contract is available. Admin authentication continues to use the configured real API independently.

Dedicated Ngo Mon thumbnail artwork was not supplied as a separate asset. A scene uses its first selected image as thumbnail, otherwise a neutral numbered placeholder. Do not use the whole Figma screenshot as a runtime asset.

## Checks

From `apps/frontend`:

```powershell
node --import tsx --test tests/admin-tour-order.test.ts tests/heritage-manager.test.ts
npx tsc --noEmit --incremental false
```

With the development server on port 3000 and Playwright CLI available:

```powershell
playwright-cli -s=her263 open http://localhost:3000/preview-tour-workspace
playwright-cli -s=her263 run-code --filename=tests/admin-tour-workspace.browser.js
# After logging in to /admin/login in the same browser session:
playwright-cli -s=her263 run-code --filename=tests/heritage-manager.browser.js
playwright-cli -s=her263 run-code --filename=tests/heritage-navigation.browser.js
```

The browser check resets the mock preview and exercises drag/drop, pinned overview, unsaved draft confirmation, save failure/retry, validation, creation, local image preview, empty tour, and responsive overflow checks.
