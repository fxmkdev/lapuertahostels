# Media storage, optimization, and migration

Media originals and immutable image derivatives live in Tigris Standard storage.
Public delivery goes directly to Tigris, independently of Fly app uptime.
Payload uses its S3-compatible adapter with an explicit endpoint; the AWS SDK is
a client library, and runtime requests use the configured Tigris endpoint.

## Configuration

Configure each CMS environment with `MEDIA_STORAGE_ENDPOINT` (normally
`https://t3.storage.dev`), `MEDIA_STORAGE_REGION=auto`, `MEDIA_STORAGE_BUCKET`,
`MEDIA_STORAGE_ACCESS_KEY_ID`, `MEDIA_STORAGE_SECRET_ACCESS_KEY`, and
`MEDIA_PUBLIC_BASE_URL`. The frontend requires only `MEDIA_PUBLIC_BASE_URL`.
Credentials belong in Fly/GitHub secrets; endpoints, bucket names, and public
URLs belong in environment variables. Runtime fails if configuration is missing.
Build/type-generation commands supply isolated placeholder settings and do not
need access to a live bucket or database.

Use separate production, staging, preview, and E2E buckets. Production uses
`https://media.lapuertahostels.co`; other environments can use their Tigris
public bucket domain. Point the production `media` CNAME to
`lapuertahostels-media.t3.tigrisbucket.io`, then attach that domain to the
bucket. The authenticated S3 endpoint is not a public delivery URL.

CI uses `E2E_TESTS_MEDIA_STORAGE_*` and `E2E_TESTS_MEDIA_PUBLIC_BASE_URL`
repository variables/secrets. Set the repository variable
`E2E_TESTS_MEDIA_OBJECT_ACLS_ENABLED=true` when the E2E bucket supports object
ACLs. The build passes it to the E2E CMS as `MEDIA_OBJECT_ACLS_ENABLED`, which
defaults to `false` in local Compose runs. Scheduled cleanup excludes E2E.
Preview provisioning uses `PREVIEW_MEDIA_STORAGE_ACCESS_KEY_ID` and
`PREVIEW_MEDIA_STORAGE_SECRET_ACCESS_KEY` secrets plus the preview CMS
configuration. Storybook uses `STORYBOOK_MEDIA_PUBLIC_BASE_URL`; fixture
documents without manifests use original files.

## Image behavior

Original bytes remain unchanged. Payload retains the focal-point editor and
media metadata. A before-change hook generates WebP quality 80 derivatives and
JPEG quality 85 social previews before publishing their manifest. The CMS
thumbnail uses the generated natural-size image. No request-time image processor
is needed.

Natural widths are 96, 192, 400, 800, 1200, 1600, 2400, and 3200px. Square, 4:3,
3:4, and 9:10 crops use 480, 960, 1600, and 2400px widths. There is a 32px
preview and social crops targeting 1200x630 and 2400x1200. All outputs are
capped at source resolution and duplicate sizes within a preset are omitted.
Actual dimensions are recorded. Transparency is preserved in WebP; JPEG previews
have white backgrounds. Only JPEG, PNG, WebP, AVIF, and HEIF/HEIC uploads enter
the derivative pipeline; HEIF/HEIC still require decoder support in the
installed Sharp build. SVGs, animated images, videos, and other accepted image
formats (including ICO and BMP) use original files without derivative writes.
Replacing an optimized image with an original-only format clears its derivative
manifest and uses the new original for the CMS thumbnail. Previous derivatives
remain subject to the normal cleanup retention window.

Derivatives are EXIF-oriented and cropped around the saved focal point. Their
manifest stores the focal position after cropping so CSS cropping can preserve
it. Missing focal coordinates default to the center; legacy hero alignment
remains available on the frontend. Metadata-only saves do not re-encode images.

Immutable keys include a recipe version, original SHA-256, focal coordinates,
and output dimensions. Derivatives receive a one-day immutable Cache-Control
header. Encoding/upload work is limited to two jobs per CMS process. Failed
derivative generation aborts the media save. Already-uploaded orphan files are
eligible for cleanup 14 days after verified private retirement. Advance the
recipe version when changing encoder settings or geometry, then run the
backfill.

## Maintenance commands

Run from the repository root with the target CMS/storage environment loaded:

```sh
pnpm --filter cms media inventory dry-run
pnpm --filter cms media copy dry-run
pnpm --filter cms media copy apply
pnpm --filter cms media verify-copy dry-run
pnpm --filter cms media backfill dry-run
pnpm --filter cms media backfill apply
pnpm --filter cms media verify dry-run
pnpm --filter cms media cleanup dry-run
pnpm --filter cms media benchmark dry-run /absolute/path/photo.jpg
```

`copy` and `verify-copy` also require explicit source settings:
`SOURCE_STORAGE_ENDPOINT`, `SOURCE_STORAGE_REGION`, `SOURCE_STORAGE_BUCKET`,
`SOURCE_STORAGE_ACCESS_KEY_ID`, and `SOURCE_STORAGE_SECRET_ACCESS_KEY`.
Alternatively, omit the source credential pair and use an existing
`AWS_PROFILE`; the default credential chain is used only by the migration source
client. Inventory lists database media records; with source settings supplied,
it also lists source objects. Copy commands do not initialize Payload. Applying
a copy requires the target DATABASE_URI for exclusive maintenance coordination.
Copy and verification compare actual bytes with SHA-256, including multipart
objects; ETags are not checksums. Existing matching targets are left alone. Copy
and copy-verification process four objects at a time; progress reports are saved
sequentially, including successful items from a failed batch. A retry scans
again and only writes missing/changed files, retaining keys and prefixes.
Target-only files are retained.

Set `MEDIA_MIGRATION_REPORT` to a private absolute JSON file path to persist
progress atomically after each object/document. A failure exits nonzero and
records the affected item. Source credentials are temporary migration inputs and
must not remain configured on the finished apps.

Backfill reads originals sequentially from Tigris and preserves document IDs,
filenames, localized text, relationships, focal metadata, and timestamps. The
legacy display-dimensions migration also writes directly through the database
adapter, preserving timestamps and bypassing upload hooks and the media editing
lock. Complete any pending bulk metadata preparation separately before the
normal release command. Current manifests are skipped after checking the
original file checksum, so a changed original is detected even when its filename
and focal point stay the same. Set `MEDIA_REGENERATE_ALL=true` to repair missing
derivatives or force regeneration. Verification reads one media record at a
time, with its derivative reads in parallel. It checks originals, derivative
hashes, saved focal points, the recipe version, and any referenced legacy
thumbnails. Uploads, backfills, and verification share the same format
eligibility policy. Original-only formats are checked for stored-file presence
without requiring a Sharp decoder or derivative manifest. Verification still
fails on missing objects, corrupt eligible images, or incomplete manifests for
optimizable static images. Decode, encode, and storage failures for eligible
uploads abort saves rather than falling back to originals.

## Automated derivative cleanup

**Media Cleanup** runs at 07:23 UTC daily (02:23 in Colombia) and supports
manual dispatch from `main`. It starts one temporary Fly Machine per enabled
environment, checks the exit code and removes the Machine. Production and
staging use their own deployed CMS image digest. The shared preview database and
bucket get one worker using the trusted staging digest in a separate Fly app
without services or permanent Machines. E2E is excluded. These jobs share the
queued Fly lifecycle groups with deployment, preview cleanup and snapshots.

### Retention and public access

The first successful retirement after the last reference disappears sets and
verifies a private
[Tigris object ACL](https://www.tigrisdata.com/docs/objects/acl.md) and writes
matching ISO UTC `retired-at` and `media-private-since` tags together. A legacy
`retired-at` tag alone cannot establish when private access began. Missing or
mismatched tags restart the clock. At least 14 full days later, a subsequent
scan can delete the object only if it is still private and unused. Object age
never authorizes deletion. Missing, future or invalid dates and public objects
restart retirement. Regeneration republishes the key and clears the clock before
saving its manifest. Cleanup also repairs stale permissions and tags on
referenced derivatives. Unrelated tags survive retirement and reactivation.

ACL verification requires the object's owner to have full control. The Tigris
organization admin group may also have full control. Only the `AllUsers` group
with `READ` establishes public access. Incomplete or unexpected permissions stop
cleanup before it can retire or delete that object.

Cleanup examines all database media records, including hidden manifests, legacy
thumbnails and prefixed originals. Any one reference protects a shared key. Only
recognized recipe-1 derivative paths under `optimized/` qualify. Extend the
allowlist with tests when introducing a new recipe. Unknown paths and originals
are skipped. Malformed manifests, an empty collection, incomplete listing or a
missing listed reference fail closed.

Public URLs usually stop working for new downloads within a day. Delays, failed
runs or disabled retirement extend this period. Previously cached images may
remain visible for up to the original one-year TTL. New derivatives have a
one-day browser TTL. Already downloaded copies cannot be recalled. Staging and
preview remain public and each uses its own reference inventory, so an older
copy may remain accessible until that environment refreshes. The 14-day clock is
independent in each environment. Private backups and completed content snapshots
follow separate retention policies.

### Configuration and rollout

1. Keep repository variables `MEDIA_CLEANUP_STAGING`, `MEDIA_CLEANUP_PREVIEW`
   and `MEDIA_CLEANUP_PRODUCTION` unset or `off` initially. Deploy compatible
   CMS images through the usual release process. The release command requires
   coordination version 1 and binds the database to its environment and bucket.
   Do not enable cleanup while any legacy writer can access the bucket. Upgrade
   or retire all legacy preview apps, including suspended Machines.
2. Use dedicated `staging-media-cleanup`, `preview-media-cleanup` and
   `production-media-cleanup` GitHub environments restricted to the `main`
   branch. Keep the tag-only production CMS deployment policy intact. Each needs
   `MEDIA_CLEANUP_DATABASE` (exact MongoDB name) and a `MEDIA_CLEANUP_FLY_TOKEN`
   secret configured for
   [shared registry access](#shared-registry-access-and-renewal). Preview also
   needs a read-only organization token in `MEDIA_CLEANUP_FLY_READER` to
   discover shared writers and staging's digest. Rotate the one-year tokens
   before expiry. No production database URI or storage key goes through the
   runner.
3. In Tigris enable object ACLs on the media buckets only, starting with
   staging. Verify the scoped media credentials allow list, tag and ACL reads
   and changes, and object deletion. Check a dedicated public, ACL-enabled
   disposable bucket with the prefix `media-acl-test-` using
   `TIGRIS_ACL_TEST_BUCKET`, `TIGRIS_ACL_TEST_KEY_ID` and
   `TIGRIS_ACL_TEST_SECRET`. Run
   `pnpm --filter @lapuertahostels/cms test src/media/tigris.test.ts`. It
   writes, hides, reactivates and removes its own random fixture. Also verify
   anonymous access through the actual staging delivery domain. Set
   `MEDIA_OBJECT_ACLS_ENABLED=true` in the respective `*-cms` environment and
   redeploy each writer. Keep this enabled even if scheduling is turned off.
4. Dispatch **Media Cleanup** in `dry-run` mode for each target. On the first
   preview run, select `provision_preview` to stage the existing preview
   database and media secrets on the empty maintenance app. Repeat after
   credential rotation. The worker must use the same region as the CMS and the
   deployed `https://fly.storage.tigris.dev` endpoint. The CLI checks app,
   bucket, endpoint, database name and the database's deployment binding.
5. Set each repository policy to `dry-run` for scheduled observation. Review
   counts, skipped keys and projected changes. Enable `retire` for staging and
   preview first, then production. After 14 days inspect a dry run for each
   environment before enabling `both`. Roll back to `retire` to suspend
   deletion, `dry-run` to suspend all mutations, or `off` to stop scheduling.
   The `delete` policy only expires already retired objects and repairs
   references. Manual apply respects the selected policy. Never roll back to an
   uncoordinated writer with cleanup enabled.

By default an apply fails before modifying storage when new retirements and
deletions together exceed 20% of recognized derivatives. Set
`MEDIA_CLEANUP_LIMIT` in the cleanup environment to change the percentage.
Review an anomalous dry run, verify the database and bucket pairing and confirm
the affected records before using the manual `override_limit` switch. That
switch cannot bypass reference, ACL or retention checks.

### Shared registry access and renewal

All cleanup workers use an immutable CMS image from
`registry.fly.io/lapuertahostels-cms-staging`. The staging app's deploy token
already covers its image. For each other target, store a **separate** pair of
Fly grants in the environment's `MEDIA_CLEANUP_FLY_TOKEN` secret.

| Environment                | Deploy access                       | Additional read-only access   |
| -------------------------- | ----------------------------------- | ----------------------------- |
| `production-media-cleanup` | `lapuertahostels-cms`               | `lapuertahostels-cms-staging` |
| `preview-media-cleanup`    | `lapuertahostels-media-maintenance` | `lapuertahostels-cms-staging` |

The read grant covers the staging CMS app, including image pulls. It cannot
change staging. Preview's separate `MEDIA_CLEANUP_FLY_READER` discovers apps and
the image digest. The worker credential itself must be able to pull the image or
Fly rejects the launch before inventory starts.

Renew before either grant expires. Work in a private shell with tracing off.
Keep token values out of command arguments, files, logs and reports.

Use your operator credentials to create and revoke grants. Test both temporary
and replacement grants in a subshell. Run `unset FLY_ACCESS_TOKEN` there before
testing because even an empty `FLY_ACCESS_TOKEN` takes precedence over
`FLY_API_TOKEN`. Set `FLY_API_TOKEN` separately for each test command.

1. Start with temporary grants. Use `flyctl tokens create deploy` separately for
   each app in the row, with `--app`, unique dated names and `--expiry 15m`.
   Capture stdout in memory. Set `FLY_API_TOKEN` to the staging grant for
   `flyctl tokens attenuate`, supplying `[{"type":"Action","body":"r"}]` on
   stdin. Discard the unrestricted staging value immediately. Set
   `FLY_API_TOKEN` to the restricted output for `flyctl tokens debug` and verify
   the read-only restriction locally.
2. Combine the worker token and restricted staging token in that order, using
   one `FlyV1` prefix followed by a space and a comma between the two payloads.
   Preserve every segment in each payload. Set `FLY_API_TOKEN` to the combined
   pair for all Machine commands. Launch a service-free Machine on the target
   app with the deployed CMS digest, no restart and `node -e 'process.exit(0)'`.
   Verify exit zero, remove only that Machine and revoke the test grants even on
   failure.
3. After a successful test, repeat the pairing with `--expiry 8760h`. Set
   `FLY_API_TOKEN` to the combined replacement pair for each access check.
   Verify it can read the target and staging CMS and cannot access the other
   worker app. Pipe the pair into
   `gh secret set MEDIA_CLEANUP_FLY_TOKEN --env <environment>` in this
   repository. Run **Media Cleanup** on `main` in `dry-run` mode and check the
   summary. If preview has legacy writers, empty apps or snapshot recovery
   markers, defer its scan until all checks pass. The isolated launch test can
   still verify image access.
4. Revoke superseded token IDs with `flyctl tokens revoke` after verifying the
   replacement. Use `flyctl tokens list --app <app> --json` to match the exact
   names and expiry dates. Revoking the staging parent also invalidates its
   restricted copy. Leave other environments' grants intact.

### Coordination, reporting and recovery

`MEDIA_WRITES_PAUSED=true` remains available for exceptional maintenance.
Routine scans do not pause editing. A MongoDB `media-maintenance` document per
bucket records active writers through commit or rollback. Cleanup waits for
them, rechecks live references and permissions under exclusive ownership in
batches of at most eight and yields to queued writers between batches. Writers
wait up to ten seconds. A blocked cleanup batch times out after two minutes.
Migration copies and restores exclude writers. Backfills, migrations, snapshot
jobs and other cleanup runs cannot overlap cleanup.

The CLI supports `media cleanup dry-run` and `media cleanup apply` inside the
correctly configured maintenance environment. The worker supplies
`MEDIA_CLEANUP_APP`, `MEDIA_CLEANUP_DATABASE`, `DEPLOYMENT_ENVIRONMENT`,
`MEDIA_COORDINATION_VERSION=1`, `MEDIA_OBJECT_ACLS_ENABLED=true` and the
`MEDIA_CLEANUP_RETIRE` and `MEDIA_CLEANUP_DELETE` switches. Prefer workflow
dispatch. Keep `MEDIA_MIGRATION_REPORT` private when running locally.

Review the numeric Actions summary and 30-day JSON artifact. They contain
counts, storage requests, oldest retirement age, bytes and estimated monthly
savings at the [Standard rate](https://www.tigrisdata.com/pricing/) of $0.02/GiB
before allowances. Scans read metadata without downloading images. Fly logs and
detailed reports must stay private. Failures update a single GitHub issue per
environment. **Check Media Cleanup** also watches for more than 48 hours without
a successful apply at 11:43 UTC and after builds and deployments. Start each
apply policy with a successful manual apply. GitHub scheduling can be delayed or
disabled, including during prolonged inactivity in a public repository.
GitHub-only monitoring cannot detect a complete Actions outage.

After a failed run, inspect the private worker logs and the bucket document in
`media-maintenance`. A heartbeat older than 15 seconds is diagnostic only. Never
automatically expire ownership. If an owner remains, confirm the recorded
Machine or local process has stopped, stop competing maintenance, check for
outstanding storage operations and reconcile every key in `job.batch.keys`
against current manifests and ACLs. These keys stay in the private database.
Keep editing paused during ambiguous recovery. Remove only the confirmed dead
owner's `job` or `writers.<id>` field with a conditional update matching its
exact ID. Remove an empty `writers` map atomically with its last entry. Preserve
the deployment binding and revision. Run a dry run and verify referenced images,
then resume editing and retry. A successful apply closes the failure issue.

`backup.sh` takes the maintenance lock, excludes the coordination collection and
keeps a full private copy of the bucket. It leaves `.backup/.incomplete` on
transfer failure or concurrent media edits. Repeat the backup to clear the
marker. `restore.sh` refuses marked backups. Both scripts require installed CMS
dependencies and reject a bucket inconsistent with the target database binding.
`restore.sh` acquires exclusive ownership, preserves the existing deployment
binding and credentials, replaces ordinary content and restores only referenced
optimized objects. Unreferenced target derivatives stay subject to cleanup. A
failed restore leaves a restoreIncomplete flag blocking writers and cleanup
until a successful restore retry. Keep the target offline during disaster
recovery, verify originals, thumbnails and derivative checksums, reconcile
public access and retirement tags before reopening. Test recovery on a separate
database and bucket first.

## Cutover runbook

1. Record all source buckets and corresponding databases; take database and
   object backups. Rehearse the remaining steps in staging, including restore
   and rollback.
2. Copy all source objects to the matching Tigris buckets. Run `verify-copy` and
   retain its checksum report. Keep the old services and configuration
   available. Bulk derivative preparation can also run before the editing pause
   using the future Tigris configuration in an isolated worker. Copy newly
   referenced originals first. The final paused backfill checks source hashes
   again and repairs changed images.
3. Prepare GitHub variables/secrets and stage the new Fly settings. Deployments
   build with no live credentials. Confirm the production media domain serves
   the target bucket over HTTPS before changing production delivery.
4. Announce the short editing pause and set `MEDIA_WRITES_PAUSED=true` on the
   CMS. Take the final database backup, repeat the object copy, and verify
   again. The website stays available on the old deployment throughout
   preparation.
5. Deploy the frontend and CMS with Tigris settings. Original-file fallback lets
   the new frontend work while manifests are absent. Run `backfill apply` as a
   separate maintenance process, outside `payload migrate` and deploy timeouts.
6. Run `verify`, invalidate frontend content caches, and inspect mobile/desktop
   heroes, logos, cards, galleries, social previews, and video/range requests.
   Confirm browser requests contain no old-service hosts. Save a new upload,
   replace one, and edit a focal point with warm browser caches; confirm changed
   derivatives use new URLs and originals remain intact.
7. Benchmark on the actual Fly VM and record time, peak RSS (KiB), output count,
   total derivative bytes, and resulting storage growth. Keep existing VM sizing
   unless these measurements show it is insufficient.
8. Resume media editing. Retain AWS data, the prior release, and private
   migration reports for 14 days. Before editing resumes, rollback can restore
   the previous deployment and database. After editing resumes, retain Tigris
   and roll back to original-file delivery so newly uploaded media remains
   available. To disable image processing during recovery, set
   `MEDIA_OPTIMIZATION_ENABLED=false` on the CMS and
   `MEDIA_USE_DERIVATIVES=false` on the frontend.

## Fly benchmark (2026-11-28)

Recipe 1 was measured on the existing staging machine in `cdg`: one shared CPU,
2048 MiB RAM, Sharp 0.35.5. These are the three largest staging JPEGs. Encoding
excludes object downloads and uploads. Peak process RSS, including Payload
initialization, was 453,688 KiB (443 MiB). These timings used available burst
credits. Sustained backfills exhausted a fresh shared worker’s credits and
experienced substantial CPU throttling, so bulk jobs use a temporary performance
CPU with the same 2048 MiB RAM. Website VM sizing is assessed separately from
this temporary worker. See
[Fly CPU performance](https://fly.io/docs/machines/cpu-performance/).

| Photo                                                     | Original bytes | Derivative bytes | Encoding time | Outputs |
| --------------------------------------------------------- | -------------: | ---------------: | ------------: | ------: |
| Piscina.jpg                                               |     20,352,272 |       14,509,339 |        28.2 s |      27 |
| mesmerizing-scenery-seascape-with-lush-nature-daytime.jpg |     15,138,691 |        6,929,616 |        14.6 s |      27 |
| Twin room.jpg                                             |     14,837,563 |        4,671,835 |        24.9 s |      27 |

The derivatives add 26,110,790 bytes alongside 50,328,526 original bytes for
this sample (52% additional storage). Full-bucket growth depends on image sizes,
videos, and focal-edit history; retain the final migration inventory with the
cutover report. Metadata-only edits reuse these outputs.

A real 20,352,272-byte upload through the staging CMS completed in 33.7 seconds
on the existing shared-CPU, 2048 MiB VM, including 27 outputs and their uploads.
The stored original checksum matched. Normal CMS/website VM sizing remains
unchanged; temporary bulk workers are removed after their jobs.

Staging verification covered all 91 media records and compared every existing
database field against the pre-migration backup, allowing only new manifests. A
forced manifest write preserved timestamps, and a repeat backfill generated zero
images. Verification peaked at 471,168 KiB RSS (460 MiB). The bucket held
394,968,174 bytes across 179 originals/legacy files and 373,580,755 bytes across
2,300 derivative objects before upload smoke tests. The source inventory had 11
missing legacy thumbnails still referenced by media documents; these were
reconstructed from originals at their recorded filenames and dimensions, then
checksum-verified, without changing the documents. Existing source objects
remained byte-for-byte copies.

Live staging checks covered uploads, replacements, admin WebP thumbnails, focal
editing at 0/100, cache refresh, immutable previous URLs, social JPEGs, and
desktop/mobile pages for the homepage, Aqua, Azul, and Lost City. Original
delivery from Tigris was also rehearsed with `MEDIA_USE_DERIVATIVES=false`
before restoring optimized delivery. CMS startup had no missing-Sharp warning.

## Cutover record (2026-11-28)

Production delivery uses `https://media.lapuertahostels.co` with media editing
enabled. Production, staging, preview, and E2E use separate Tigris buckets. All
265 production source objects were copied and SHA-256 verified. Final production
verification covered 211 media records and preserved existing fields across all
16 collections. The previously pending display-dimensions migration updated 90
JPEG dimension pairs without changing timestamps or other fields.

Before upload smoke tests, production held 574,595,658 original/legacy bytes in
299 objects and 489,140,560 derivative bytes in 4,167 objects. Thirty-four
legacy thumbnails were already missing from AWS and were reconstructed from
unchanged originals at their recorded keys and dimensions. Repeated backfill
generated zero outputs. Final verification peaked at 455,392 KiB RSS (445 MiB).

Preview verification covered all 91 media records, preserved existing fields
across 18 collections, and generated zero outputs on repeat. Its 11 missing
legacy thumbnails were repaired in the same way as staging. Private database
backups for all three environments were restored to isolated scratch databases
and compared by document checksum, including IDs and relationships.

Production desktop/mobile browsing, social JPEG delivery, immutable cache
headers, stored derivative checksums, and video playback/range requests were
verified through the public media domain. Browser requests contained no ImageKit
or AWS S3 hosts. Retain the old services and credentials through **2026-12-12**,
then follow the retirement checklist below. After editing resumes, use Tigris
with original-file delivery for operational rollback; restoring the old database
would discard newly edited content.

## Final retirement checklist

After the rollback window, verify the final release, backups/restores, media
checksums, and traffic again. Then:

- Remove `IMAGEKIT_BASE_URL`, `MEDIA_S3_BUCKET`, and `MEDIA_S3_REGION` from the
  production, staging, and preview GitHub environments where they remain.
- Remove repository variables `E2E_TESTS_IMAGEKIT_BASE_URL`,
  `E2E_TESTS_MEDIA_S3_BUCKET`, `E2E_TESTS_MEDIA_S3_REGION`, and
  `STORYBOOK_IMAGEKIT_BASE_URL`.
- Remove repository secrets `IMAGEKIT_PRIVATE_KEY`,
  `E2E_TESTS_MEDIA_S3_ACCESS_KEY_ID`, `E2E_TESTS_MEDIA_S3_SECRET_ACCESS_KEY`,
  `PREVIEW_MEDIA_S3_ACCESS_KEY_ID`, and `PREVIEW_MEDIA_S3_SECRET_ACCESS_KEY`.
  Remove unused `MEDIA_S3_ACCESS_KEY_ID` and `MEDIA_S3_SECRET_ACCESS_KEY` Fly
  secrets and legacy ImageKit settings from the CMS apps. Retire IAM keys and
  grants dedicated to these source buckets.
- Retire the ImageKit endpoint and subscription after confirming current
  website, social, video, and alt-text requests use Tigris.
- Retire AWS buckets `lapuertahostels-media`, `lapuertahostels-media-staging`,
  and `lapuertahostels-media-preview` only after confirming independent
  object/database backups and their restores. Explicitly select the AWS profile,
  `eu-west-3` region, and `https://s3.eu-west-3.amazonaws.com` endpoint. Active
  Tigris buckets share these names; they remain the delivery storage.
- Follow the [automated cleanup rollout](#configuration-and-rollout)
  independently of source retirement. The 14-day minimum starts at private
  retirement.

Remove private temporary credential files after migration. Keep checksum,
restore, and cutover reports in the private backup bucket.
