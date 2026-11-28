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
repository variables/secrets. Preview provisioning uses
`PREVIEW_MEDIA_STORAGE_ACCESS_KEY_ID` and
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
and output dimensions. Derivatives receive a one-year immutable Cache-Control
header. Encoding/upload work is limited to two jobs per CMS process. Failed
derivative generation aborts the media save. Already-uploaded orphan files are
safe to remove with the explicit cleanup command after 14 days. Advance the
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
it also lists source objects. Copy commands do not initialize Payload or access
the database. Copy and verification compare actual bytes with SHA-256, including
multipart objects; ETags are not checksums. Existing matching targets are left
alone. Copy and copy-verification process four objects at a time; progress
reports are saved sequentially, including successful items from a failed batch.
A retry scans again and only writes missing/changed files, retaining keys and
prefixes. Target-only files are retained.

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

`MEDIA_WRITES_PAUSED=true` blocks media create/update/delete operations on the
CMS, including focal saves. Maintenance backfills use a server-only request
context to continue. Before applying cleanup, pause writes on all CMS machines
and stop any backfill or other maintenance writers. Set this variable in the
cleanup process too; cleanup and backfill must not run concurrently. Cleanup
only removes unreferenced `optimized/` objects whose retirement tags are at
least 14 days old; originals are protected. The first applied cleanup marks
newly unreferenced files for retirement. A later cleanup may delete them after
the window; file creation age alone never permits deletion. Regenerating/reusing
a key clears its retirement tag before publishing the new reference. This also
protects in-progress generations. Inspect the dry-run report first.

`backup.sh` and `restore.sh` use these Tigris settings with the AWS-compatible
CLI. They retain the existing database settings and store objects in
`.media-backup`. A restore replaces the target bucket contents, so run it only
against the intended restore target. Keep backup data private and test
restoration in a separate bucket and database before production cutover.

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
- Run derivative cleanup separately with all writers paused and maintenance jobs
  stopped. Its retirement tags enforce a further 14-day minimum before
  unreferenced derivatives can be deleted.

Remove private temporary credential files after migration. Keep checksum,
restore, and cutover reports in the private backup bucket.
