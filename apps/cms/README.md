# CMS

## Drafts, autosave, and publishing

Pages, Brands, Banners, Common, and Footer use Payload's native
[Versions](https://payloadcms.com/docs/versions/overview),
[Drafts](https://payloadcms.com/docs/versions/drafts), and
[Autosave](https://payloadcms.com/docs/versions/autosave). Edits save as drafts
after an explicitly configured 800 ms debounce; wait for the saved indicator
before closing the editor. New page editors start with an empty draft, so a
brand can be chosen before its first complete save. Required fields are
validated when publishing, while drafts may remain incomplete.

New brands receive an ID automatically so Payload can create their initial
draft. Existing brand IDs and IDs supplied when creating content through the API
are preserved.

The primary button publishes the active language. Its secondary menu can publish
all locales. Payload still shares nonlocalized fields, including page layout and
block order, across languages; publishing one language does not isolate those
structural changes. Experimental localized publication status is disabled.
Editors and admins retain publishing access. Media, redirects, locale
configuration, operational Settings, users, and API keys retain their existing
save workflow.

Use Payload's Versions view to compare and restore previous content, or use
Revert to Published to discard the current draft. The limit is 100 versions per
document/global. Autosaves use Payload's coalesced autosave versions; history is
not a permanent record of every keystroke. Published content remains on the
website while newer drafts are being edited. Unpublishing removes content from
public reads, so unpublish shared globals only when their absence is intended.
Unpublishing a brand makes its pages unavailable on the public website (404)
without changing their own publication state. Other published brands continue to
render; their own branding is used when the Puerta brand is unavailable.

The Payload dependency patch fixes global Restore as Draft to save only a draft
version and leave the published global unchanged. Its normal restore response
also returns the restored document rather than the version-storage envelope. The
patch also keeps explicit live-preview form data authoritative when requesting
draft relationship population; stored drafts must not replace those unsaved
edits.

### Translations

Open Translations after any active save finishes. On editorial content, opening
the drawer flushes the source draft through Payload without requiring Publish.
The comparison shows actual saved draft values in every language, without locale
fallback filling missing translations. Auto-Translate retains the existing
language selection and overwrite warning, and writes generated text as drafts.
Review the target languages and publish them explicitly when ready. The Payload
UI patch keeps native version totals correct when several translated locales
save together.

Translation requests complete before selected results are committed together in
one database transaction. Source/target revision conflicts return HTTP 409 and
require reloading translations before retrying. Provider or database failures
leave the selected translations unchanged. Media translations retain their
normal save behavior. MongoDB must support transactions: the local and E2E
Compose services initialize a single-node replica set. Host-side connections use
`directConnection=true`; the production database must also be a replica set.

### Preview and rollout

Live Preview supports never-published pages and draft-only pathname changes in
both the iframe and popup, including when no brands are published. The website
initially serves an empty, uncached, non-indexable shell; the existing origin-
and window-bound CMS bridge populates it using the editor's CMS session. A
preview URL alone grants no draft access. The frontend API key and anonymous API
requests can read published content only; version history is restricted to CMS
editors/admins and the privileged test role.

Draft saves do not create redirects, synchronize public home links, or clear
website caches. Publishing compares pathnames with the previous published
document, creates redirects for changed languages, synchronizes the public home
link without publishing pending brand edits, and invalidates caches after
commit. Unpublishing, deleting, and restoring published content also invalidate
caches.

The normal release migration `20261128_000000_editorial_drafts` initializes
existing editorial content as published and seeds its first version. It
preserves IDs, timestamps, translations, legacy content, and existing
publication/history state, and is safe to retry. It does not run editorial
validation or publish-time hooks. A successful initialization requests one cache
invalidation after commit. Code rollback keeps this additive publication
metadata and version history. Deploy the CMS and website together; do not remove
the migration or version collections when reverting application code.

The MongoDB adapter waits for Mongoose's background collection/index
initialization to settle before startup completes, so transactional migrations
cannot race catalog changes. Payload's existing index creation and error
handling are preserved. Cache invalidation is registered when the database
adapter is initialized; it also works in Payload's migration CLI, which
deliberately skips `onInit` hooks.

## Type checking

Generate the admin import map, then run
`pnpm --filter @lapuertahostels/cms typecheck`. This generates Next route types
and checks the complete configured project with native TypeScript 7. CI runs
this gate alongside the existing TS6 check inside `next build`. The package
named `typescript` still supplies the TS6 API for ESLint; Next also selects its
build checker from that package. See the
[workspace compatibility report](../../docs/typescript-7-pilot.md) for remaining
removal blockers and rollback instructions.

## Generated Payload types

The CMS and shared-library generated types are committed. Fresh checkouts can
use them without running type generation, and CMS builds generate only the admin
import map before Next builds the application. The import map is committed;
regenerate it with `pnpm --filter @lapuertahostels/cms generate:importmap` when
custom component registrations change. The bridge component is registered
unconditionally so build-time generation also works without runtime preview
settings.

After schema changes or Payload dependency changes that affect generated types,
run this command from the repository root and commit both generated files:

```bash
pnpm --filter @lapuertahostels/payload-types pull-payload-types
```

Use `pnpm --filter @lapuertahostels/payload-types check-payload-types` to
regenerate and compare both files with `HEAD`. CI rejects stale committed types
before staging or preview deployment. Keep the generator's formatting and do not
edit these files by hand. The CMS's `generate:types` command remains the
low-level generator; use `pull-payload-types` to synchronize the shared copy
too.

## Internal links and anchors

For an internal link, choose the target page and select an Element ID in the
Anchor field. To enter a custom anchor, type its value without `#` and select
**Use …**. Clear the field to link to the whole page.

Query string and Anchor share a row on wide screens and stack on narrow screens.
Each field has an info button with more detail, available by hover, keyboard
focus, or tap; press Escape or move focus away to close it.

Suggestions use Element IDs from the target page's latest saved draft hero and
content blocks. Wait for its autosave, then reopen the link editor to refresh
suggestions. Existing fragments remain unchanged even if an anchor is renamed or
deleted, the target page changes, or suggestions cannot load. Renaming an
Element ID does not update incoming links automatically.

The selector is shared by structured links and rich-text internal links.
Fragments remain plain strings; no content migration is needed.

## Tests

Run `pnpm --filter @lapuertahostels/cms test` for anchor extraction and fragment
field tests. Frontend link-rendering regressions are covered by
`pnpm --filter @lapuertahostels/frontend test --run`.

CI runs the CMS unit suite in the **Build / CMS: Unit Tests** job. Browser
regressions for structured and rich-text links run in the existing E2E suite.
The E2E CMS advertises `http://localhost:3001` so the host browser can reach its
API; container-to-container requests use `http://cms:3001`.

## Image focal points

Open a media image, choose **Edit Image**, and drag the focal-point marker onto
the subject (or enter X and Y percentages). Apply the changes and save the
media. The point belongs to the image and applies to every placement and locale,
including room thumbnails and social previews. A saved point takes precedence
over hero-slide Image Alignment; that setting remains a fallback for older
images without focal metadata. New uploads default to a centered point.

The original image stays uncropped and byte-identical. Sharp generates
immutable, focal-aware image variants in Tigris. See
[media storage and migration](../../docs/media-storage.md) for configuration,
recipes, backfill, verification, backups, and the cutover runbook. The existing
Payload UI and server patches remain in place for focal editing and safe
original-file refetches.

## Live preview authentication

Pages, Brands, Banners, Footer, and Common register a nonvisual
`LivePreviewBridge` before the document controls. It accepts population requests
only from the active preview iframe or popup at the exact `LIVE_PREVIEW_URL`
origin, for the current document and locale. It reads unsaved data directly from
the form and populates it with the existing same-origin Payload document
endpoint and CMS session cookie. The preview never receives credentials and
cannot choose an arbitrary endpoint or document.

Set `LIVE_PREVIEW_URL` to enable preview for Banner, Footer, and Common. New
Banners must be saved once before preview is available. Banner/Footer preview
the selected brand's real homepage; Common has dedicated Page not found and
Server error scenarios. No preview Page documents are needed.

Invisible UI components in Common's error tabs notify the active preview when a
tab becomes active. Notifications use the existing preview channel and are
validated against the CMS origin, source window, document, locale, and scenario.
Synchronization is one-way: the frontend selector does not change the CMS tab.
Selecting UI Labels leaves the last error preview visible. UI fields do not
store content, and the UI Labels tab and its saved data remain unchanged.

The bridge allows `pages/:id`, `brands/:id`, `banners/:id`, `globals/footer`,
and `globals/common`. Globals use their active slug and existing
`/api/globals/:slug` population endpoint without requiring a collection-document
ID. Unsaved data is never saved or written to frontend caches. The generated
preview URL carries the content locale, cache bypass, and editor language for
preview controls.

The protocol is shared with the website in `@lapuertahostels/live-preview`. It
supports relationship depths zero through three, cancels requests on navigation,
and sanitizes failures to status codes. Existing access control, cookie
settings, and CSRF/CORS restrictions remain in force. No content or database
migration is required. Deploy the website and CMS together; incompatible
versions show a connection error while keeping the last loaded content.

CMS tests cover request validation and iframe/popup wiring. The E2E preview test
uses a fresh cookie-authenticated editor context without the suite's API-key
headers. With the CMS on `localhost` and the website on `127.0.0.1`, it verifies
that a direct cross-site request fails while unsaved edits appear in both
preview modes through same-origin CMS requests.

## Map locations

A Map block has an optional, translated **Heading** above its ordered
**Locations** list. The heading appears once above the frontend tabs and remains
the same when selecting another location. Clear it to omit the heading entirely.
Add an address (including the business name) and an overlay with text, optional
directions label, and position for each location. Addresses must identify a
place on Google Maps. The first available location is selected initially.
Selecting a pin or a location tab switches its details and directions
destination.

Each location also has an optional, translated **Name** for its tab and pin.
This is independent of the shared heading. Empty or whitespace-only names fall
back to the address for new content. Existing unnamed locations can still use
their old location headings as labels.

The frontend shows themed tabs above the details when multiple locations
resolve. The Google Maps directions link remains a separate action button. The
tab list screen-reader label can be translated under **UI Labels → Map →
Locations**.

Single-location maps retain their configured zoom. Maps with multiple locations
fit all available pins, reserving room for the desktop overlay; **Zoom Level**
limits how closely they zoom in. Failed lookups are omitted, and a map with no
resolved locations is hidden.

Existing single-address blocks and historical versions remain compatible. Field
hooks present their address and overlay as the first editable location. When the
shared heading is absent, the first nonblank old location heading (or the
original single-address heading) initializes it, preserving translations.
Explicitly cleared headings stay cleared. Saving persists the location list and
shared heading. Explicit location lists take precedence over legacy fields. No
bulk migration is needed. Deploy the updated frontend before the CMS (or deploy
both together), since older frontends cannot render the new list.

## Page creation transactions

Page creation performs one awaited read in its MongoDB transaction before image
relationship validation runs in parallel. This avoids a production MongoDB race
where a concurrent command reaches the server before the first command starts
the transaction. Pagination is disabled for that read so it does not start a
parallel count query. Updates already read their existing document first.

## Docker runtime and maintenance

The runtime contains Next's standalone server and traced dependencies, its
static/public assets, and a separate production-only dependency tree for Payload
CLI and maintenance operations. `pnpm deploy --prod` packages workspace
libraries with their source and preserves patched production dependencies. The
image also retains CMS `src/` (including migrations), `scripts/` (including
snapshot tests), `tsconfig.json`, workspace/package metadata (including the root
lockfile and patches), pnpm, and MongoDB database tools. The root lockfile also
pins pnpm's own dependencies; omitting it makes maintenance commands try to
resolve and write package-manager metadata as the runtime user. Development
dependencies, Next's duplicate builder output, and build/package caches stay out
of the runtime image.

The default command and operator paths remain unchanged:

```bash
# Default startup (also set HOSTNAME=0.0.0.0 and PORT=3001)
node apps/cms/.next/standalone/apps/cms/server.js
# Fly release command: optional restore, then real Payload migrations
node apps/cms/scripts/content-snapshots/cli.mjs release
# Explicit snapshot commands
node apps/cms/scripts/content-snapshots/cli.mjs publish
node apps/cms/scripts/content-snapshots/cli.mjs preflight <snapshot-id>
# Payload and media maintenance
pnpm --filter @lapuertahostels/cms payload migrate:status
pnpm --filter @lapuertahostels/cms media
```

Run maintenance with the same environment/credentials documented in the
[content snapshot](../../docs/content-snapshots.md) and
[media storage](../../docs/media-storage.md) runbooks. The image runs as UID
1001 (`nextjs`). The standalone server's `.next` directory is owned by
`nextjs:nodejs` and writable by that user; temporary snapshot files use `/tmp`.
Dependencies are fixed at build time, and runtime pnpm commands cannot
automatically install dependencies.

Snapshot CI runs the complete `scripts/content-snapshots/*.test.mjs` suite in
the built image against disposable MongoDB and S3 services. Its integration case
executes the release CLI, verifying restoration and a real pending migration.

The snapshot job also checks runtime UID/cache permissions and MongoDB tools,
and runs the media CLI's benchmark against a mounted fixture. This exercises
Payload's TypeScript loader and Sharp from the production dependency tree and
verifies that the runtime user can write its maintenance report to `/tmp`.
