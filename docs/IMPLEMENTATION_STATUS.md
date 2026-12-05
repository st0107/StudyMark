# StudyMark frontend implementation status

This checklist maps the original product plan to the current **frontend-only** scope. React, TypeScript, Vite, React Router, TanStack Query, PDF.js, and a typed API boundary implement the browser workflow. Figma matching is outside the current scope.

## Requirements

| Plan                       | Frontend behavior                                                                                                                                               | Verification                                                                                                      |
| -------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------- |
| FR-01 Authentication       | Register, sign in/out, restore a local session, validate forms, and restrict admin navigation. Pending account work is guarded when the active session changes. | Mock API and auth component tests; registration and route browser tests.                                          |
| FR-02 Shared library       | Browse published shared PDFs, search titles, filter subjects, and open the reader.                                                                              | API publication tests and shared-library browser flows.                                                           |
| FR-03 Personal upload      | Inspect PDFs up to 25 MB / 1000 pages; upload, rename, and delete private documents. Ownership applies to metadata, bytes, and annotations.                     | Upload validation and cancellation tests, API isolation tests, browser upload/rename/delete.                      |
| FR-04 Reader               | Render a real PDF canvas and selectable text; scroll continuously, jump to pages, and zoom. Only nearby pages and the selected page render.                     | Browser rendering, page navigation, mouse selection, zoom, and mobile checks.                                     |
| FR-05 Highlight            | Capture multi-line selections as versioned normalized rectangles; offer five highlight colors.                                                                  | Anchor unit tests and real-PDF alignment checks at 75% / 150% zoom, resize, and reload.                           |
| FR-06 Highlight note       | Add/edit/remove note text and delete highlights with their notes.                                                                                               | API annotation tests, note editor tests, browser annotation CRUD.                                                 |
| FR-07 Page note            | Create, edit, and delete notes without selecting PDF text.                                                                                                      | Validation tests and browser page-note flows.                                                                     |
| FR-08 Persistence          | Commit annotations and uploaded PDF blobs to IndexedDB; restore saved work after reload and signing back in on the same browser profile.                        | Persistence tests and browser reload/re-login checks.                                                             |
| FR-09 Annotation sidebar   | Show the current account's notes for the document; navigate to a page and selected anchor.                                                                      | Browser account isolation and annotation navigation.                                                              |
| FR-10 Edit/delete feedback | Keep drafts available after failed saves, filter changes and in-app navigation. Let the user retry a version conflict and request a browser warning before discarding edits on reload. | Note editor and filtered conflict regressions, browser save/retry. |
| FR-11 Admin publishing     | Upload a separate shared draft, publish it, and confirm before unpublishing.                                                                                    | API permissions tests and browser shared upload/publication for both student accounts.                            |
| FR-12 Access revocation    | Deny access to unpublished shared metadata/content while preserving annotations for republication.                                                              | API revocation tests and browser unpublish/republish.                                                             |
| FR-13 Study progress       | Order progress saves within a tab for each account and document. Resume the latest page after navigation, including a backward page turn. | Delayed writes, quick exits, backward jumps, account changes and failed-save retries in reader regressions. |
| FR-14 Library organization | Assign subjects, filter/search the library, sort results, and paginate the local catalog.                                                                       | Component tests for combined filters, clearing results, and catalog retries; browser subject entry during upload. |
| FR-15 Export notes         | Search/filter annotations grouped by document and download the displayed results as Markdown.                                                                   | Browser export content verification.                                                                              |
| PWA extension | Install with app icons; open cached app routes and read/edit local PDFs offline; offer updates without automatic reloads. HTTP API responses remain uncached. | Install lifecycle and offline query tests; production-preview PWA browser checks. |

The privacy and authentication behavior above is simulated in browser storage. It does not provide server security or synchronization between devices. Bundled sample PDFs are public fixtures.

## Structure and integration

- `src/app` owns routing, route guards, and the responsive application shell.
- `src/features` separates authentication, shared/personal libraries, uploads, reader rendering, annotations, and administration.
- `src/shared/types` defines document, annotation, anchor, and API contracts.
- `src/shared/api` supplies interchangeable mock and HTTP adapters. Features call the same interface in either mode.

The PDF engine, text-selection geometry, stored anchors, highlight overlays, and annotation forms remain separate. Anchors use one-based pages and rectangles normalized against the intrinsic cropped/rotated PDF viewport. Replacing PDF bytes in place is unsupported because existing anchors belong to an immutable content version.

## Remaining backend work

The user will create the backend. The reader and accessibility work for audit findings 07–14 was brought forward at the user's request. The next backend checks include ordering progress writes from independent clients. The handoff and remaining work are in the [post-backend plan](POST_BACKEND_PLAN.md).

The next product phase is Spring Boot and PostgreSQL integration, outside this frontend implementation. Implement the contract in [API.md](API.md), including sessions, CSRF handling, server ownership checks, validated uploads, protected PDF streaming, database migrations, durable file storage, and server pagination. Then exercise the HTTP adapter with real API integration tests and deployed performance measurements.

OCR, cross-page selections, embedded PDF export, collaborative notes, offline server synchronization and transfer of anchors to replacement PDFs are outside the browser demo's scope. An unsaved draft lives in tab memory until it is saved, discarded or the tab is reloaded or closed. Manual screen-reader testing across supported browsers remains outstanding.

## Run and verify

```sh
npm install
npm run dev
```

```sh
npm run typecheck
npm run lint
npm test
npm run build
npm run test:e2e
npm run test:pwa
```

Browser tests use Microsoft Edge on Windows and Chromium elsewhere; see [README.md](../README.md) for browser installation and demo accounts. Automated results describe the local frontend and mock transport, not a live backend.

On 5 December 2026, TypeScript, ESLint, and the production build passed. All 76 unit/component tests, 22 browser tests, and 6 production-preview PWA tests passed. Browser coverage includes restoring an edited note after dismissing a reload prompt, retrying an app update, keyboard focus after navigation, and the mobile reader controls.
