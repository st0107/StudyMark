# StudyMark

A React and TypeScript frontend for reading study PDFs, highlighting passages, and keeping private notes. This implementation follows the original frontend MVP plan and the supplied feature-oriented folder structure. The browser demo is functional; no Spring Boot server or PostgreSQL database is included. See [implementation status](docs/IMPLEMENTATION_STATUS.md) for the requirement checklist and backend handoff.

## Run locally

Use Node.js 20.19+ (or a supported newer LTS) and npm.

```sh
npm install
npm run dev
```

Open the localhost URL printed by Vite. Installation also copies PDF.js character maps, fonts, and codecs into `public/pdfjs`. If your checkout includes a lockfile, use `npm ci` for a locked installation. The original sample PDFs are already included; regenerate them with `npm run fixtures` if needed.

```sh
npm run typecheck
npm run lint
npm test
npm run build
npm run preview
```

Browser tests use installed Microsoft Edge on Windows. On Linux/macOS, first run `npx playwright install chromium`. An alternative installed browser can be selected with the `PLAYWRIGHT_CHANNEL` environment variable. Tests use isolated browser contexts and a development server on port 5174.

```sh
npm run test:e2e
```

## Install and use offline

StudyMark can be installed from **Settings**, or from the Install button in the header when the browser offers installation. On iPhone/iPad, use Safari's Share menu and **Add to Home Screen**. The installed app opens in its own window with the StudyMark icon.

Offline reading works on the local `npm run dev` server and in production over HTTPS. Open your usual StudyMark address online and wait for **Ready for offline use** in Settings. You can then disconnect, open Java Collections from the library for the first time, and reload the reader. Keep the same browser and address to access the PDFs and notes stored there.

In the default local demo, you can add PDFs, read bundled materials and save highlights, notes and reading progress offline. Demo work stays in this browser. **Search Google** and **Meaning** are disabled while offline and become available again when the connection returns.

New versions show an **Update and reload** action. Save any open note before applying an update; **Later** leaves the current view open, and Settings keeps the update available. Update notices wait until you leave the PDF reader. Activating an update in another tab does not automatically reload a tab containing unfinished work.

In HTTP mode, sign in online first. You can then open previously read PDFs, add a new PDF, and save notes or highlights while offline. The app saves the PDF bytes and pending changes in account-specific IndexedDB storage. Reloading or closing the app preserves them. Clearing site storage removes offline copies and unsynced work.

When you reconnect with StudyMark open, or next open it online, the app checks the server session and uploads each new PDF before sending its annotations. The pending count appears in the workspace and reader. Temporary connection failures retry automatically. If another device edited the same note, you can choose which version to keep. Spring Boot must implement the authenticated requests and retry contract described in the [offline sync API handoff](docs/API.md#offline-sync-in-http-mode).

The service worker caches public app assets, PDF.js resources and bundled sample PDFs. The HTTP adapter stores account-specific offline data separately in IndexedDB.

```sh
npm run test:pwa
```

The production-preview tests use port 4174 for the local demo and port 4175 for the HTTP build with a simulated API. They exercise offline reloads, account isolation, lookup availability, and PDF and annotation sync on reconnect. The development-server tests also open the reader from the library offline and reload a saved note. Regenerate the icons in `public/icons` with `npm run icons`.

## Try the demo

Use the sign-in screen's account buttons, or sign in with:

| Account              | Email                 | Password        |
| -------------------- | --------------------- | --------------- |
| Alex, student        | `alex@studymark.app`  | `StudyMark123!` |
| Sam, student         | `sam@studymark.app`   | `StudyMark123!` |
| Jamie, administrator | `admin@studymark.app` | `StudyMark123!` |

1. Open Java Collections. Scroll down or swipe up to continue through its pages; the page counter and saved reading position follow your scroll. The arrows and page-number field still jump directly to a page. Select a passage with the mouse, or touch and hold a word on a phone. Drag to extend the selection, then adjust it with the blue handles. Choose a highlight color or attach a private note. The toolbar also offers Search Google and Meaning; both open a new tab, and Meaning looks up a word definition or a simple explanation of the selected passage on Google.
2. Edit the highlight in the sidebar, change its color, and add a note. A paperclip in the page margin marks the saved note. Hover over it or focus it with the keyboard for a preview. Click or tap it to read the note in the sidebar. Whole-page notes appear at the top right, and a number on a clip shows how many notes it opens. Navigate from a note’s page link, zoom, and refresh.
3. Visit My highlights to search, filter, edit, and export your notes as Markdown.
4. Upload a PDF in My PDFs, then rename or delete it through its actions menu.
5. Sign in as Sam to see a separate personal library and annotations.
6. Sign in as the administrator to upload a shared draft and publish/unpublish it. Unpublishing retains students' annotations for republication.

Registration and profile-name changes also work locally. Uploads accept PDFs up to 25 MB and 1000 pages. Password-protected, malformed, oversized, or non-PDF inputs produce errors; selected files and note drafts remain available for retries.

Touch selection uses the app's own text overlay and handles inside the PDF, keeping the browser's native selection menu out of that flow. Quick swipes still scroll, and the mobile actions panel sits below the page. Selected text is sent to Google only when a lookup link is activated; there is no in-app definition or AI explanation service. On a focused selection handle, arrow keys adjust the selection by word.

## Architecture

```text
src/
  app/
    AppShell/                 Navigation, account menu, responsive layout
    routes/                   Authentication/admin guards, lazy-loaded screens
  features/
    auth/                     Login, registration, session context, settings
    shared-library/           Catalog, cards, search, filters, progress
    personal-library/         Private library and rename/delete dialogs
    pdf-reader/
      PdfToolbar/             Page navigation, zoom, save status
      PdfViewport/            PDF.js canvas and selectable text layer
      AnnotationLayer/        Page-relative highlight overlays
      SelectionToolbar/       Color and selection-note actions
      pdfAnchorAdapter.ts     Selection geometry and serialization
    annotations/
      NotesSidebar/
      AnnotationCard/
      NoteEditor/
      HighlightsPage.tsx     Grouped search, filtering, Markdown export
    uploads/                  File inspection and upload dialog
    admin/                    Shared drafts and publication controls
  shared/
    api/                      Typed mock/HTTP transports, IndexedDB, validation
    types/                    Domain and API contracts
    ui/                       Common loading, branding, error boundary
```

TanStack Query handles asynchronous server state. A small auth context holds the active identity; account changes clear the query cache. Features call a single `StudyMarkApi` interface, so backend integration does not require replacing the screens.

The default mock transport applies account ownership and publication rules and commits metadata and uploaded blobs together in IndexedDB. Concurrent annotation updates use `rowVersion`. No note content is logged. Authenticated reads and mutations check for an account change while asynchronous work is pending.

PDF.js **5.4.624** is pinned with its matching worker and assets, compatible with this project's Node 20 runtime. The reader provides continuous vertical scrolling, with lightweight placeholders for distant pages and canvases/text layers mounted only near the viewport (plus any selected page). Measured page sizes preserve the reading position through zoom, resize, and mixed-size documents. Canvas, selectable text, geometry capture, annotation storage, and overlays are separate concerns. Anchors use one-based page numbers and normalized rectangles relative to the PDF's intrinsic cropped/rotated viewport. Multi-line highlights contain several rectangles. Document bytes are immutable for a content version.

## Validation

The automated suites cover API account isolation, pending requests during account changes, publication/revocation, annotation CRUD and version conflicts, committed persistence, failed saves, upload cancellation, multi-line coordinate scaling, note validation, and retained drafts. Browser coverage checks real PDF rendering, mouse/text-range selection, 75%/150% zoom, resizing, reload/re-login, cached reading progress, cropped/rotated PDF upload, private data, note retry, Markdown export, personal rename/delete, mobile navigation, registration, and shared draft publication for both students.

Test output and production-build output are the authority for the current result. Browser screenshots/traces are generated under `.qa` and `test-results` and are excluded from source control.

## Scope and limitations

- The current scope follows the functional project plan. Figma matching is no longer an implementation requirement; the app uses its existing responsive component styling.
- This is browser-local demo storage, not production security. Developer tools can inspect/change demo accounts and data. Use demo information and passwords. Data does not sync across devices; clearing site data removes it. All tabs in one browser share the active account.
- Bundled sample PDFs are public fixtures. Private document bytes must be protected by the future backend. Local account checks do not replace server authorization.
- OCR, cross-page selections, user-controlled PDF rotation, embedded-PDF export and collaborative notes are outside this implementation. Scanned pages can be read and receive page notes but need an existing text layer for highlights.
- In-app navigation updates the browser tab title and focuses the destination heading. In the PDF reader, changing pages keeps focus on the active control. PDF text selection depends on the browser's text-layer and caret-navigation support. Comprehensive screen-reader testing remains outstanding.
- Unsaved notes stay in this tab for the account and document you were editing. You can change a filter, close the sidebar, or visit another StudyMark page and return to the draft. On reload or close, the app requests a browser warning for unsaved changes. Confirming the reload or close discards those drafts. Save the note to keep it across sessions.
- The reader saves the latest page in order within a tab, including when you turn back to an earlier page or leave the reader while a save is pending. Ordering writes from independent tabs or devices requires backend coordination.
- The demo paginates its loaded catalog locally. Backend pagination, CSRF/session configuration, request telemetry, and deployed performance measurements remain integration work. Uploaded file validation must be repeated on the server.
- Google Fonts are an optional external font request; system fonts are the fallback. PDF assets and sample material are local.

## Connect Spring Boot

Copy `.env.example` to `.env.local`, set `VITE_API_MODE=http` and `VITE_API_BASE_URL` to the API origin/prefix, then restart Vite. Implement the contract in [docs/API.md](docs/API.md), including its explicitly documented frontend extensions. The HTTP adapter sends cookie credentials and has not yet been exercised against a live backend.

The server must provide session authentication, CSRF protection, ownership checks, validated uploads, private storage/streaming, persistence, and paginated queries. For highlighting behavior, PDF.js's [official rendering examples](https://mozilla.github.io/pdf.js/examples/) and [layer overview](https://mozilla.github.io/pdf.js/getting_started/) informed the display/text/worker separation.
