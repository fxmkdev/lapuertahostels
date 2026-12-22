# Content snapshots for preview and staging

Production publishes a content snapshot after each successful deployment when
`SNAPSHOT_PUBLISH_ENABLED=true` in the `production-cms` GitHub environment. The
**Publish Content Snapshot** workflow also refreshes content manually from the
currently deployed production release tag, using the production CMS image's
immutable deployed digest. Neither path passes a production database URI through
GitHub.

Preview and staging deployments restore the latest completed snapshot when
`SNAPSHOT_RESTORE_ENABLED=true` in their respective CMS GitHub environments.
Both flags are disabled when absent. CMS edits after publishing wait for another
production deployment or manual refresh.

## Manual publishing

Run **Publish Content Snapshot** from the release tag currently deployed to
production. Identify the tag from the last successful production **Deploy** run.
The `production-cms` GitHub environment permits tags, and branch runs skip the
publisher job. In GitHub Actions, select the deployed tag under **Use workflow
from**, or dispatch it through the CLI:

```sh
gh workflow run content-snapshot.yml --repo fxmkdev/lapuertahostels --ref <deployed-release-tag>
```

Replace `<deployed-release-tag>` with the actual deployed tag. Selecting the
correct tag is the operator's responsibility; the workflow does not verify its
commit against the deployed image. The tag selects the orchestration code, while
the publisher always uses production's current immutable image digest and
rejects mixed production images. Publishing shares the production lifecycle lock
with deployments.

The manual workflow does not require `SNAPSHOT_PUBLISH_ENABLED`; that flag only
controls automatic publication after production deployment.

The historical migration compatibility fix must reach a **new deployed release**
before retrying publication from that release's tag. Merging into `main` or
retrying `v1.21.0` does not update the publisher in production's deployed image;
existing tags remain unchanged. The new production image must contain the
reviewed catalog and shared compatibility check.

## Storage and credentials

Create the **private** `lapuertahostels-content-snapshots` Tigris bucket in the
`lapuertahostels` organization. Do not attach it as the CMS media bucket. Give
the production publisher access to list, read, write and delete objects in this
bucket. Give a separate reader key only list/read access to this bucket; disable
default permissions and access to other buckets. The website's public media
credentials must not grant access to snapshots.

Configure these non-secret GitHub variables in each CMS environment, including
production (they become Fly environment variables on deployment):

| Variable                   | Value                                                         |
| -------------------------- | ------------------------------------------------------------- |
| `SNAPSHOT_ENDPOINT`        | `https://fly.storage.tigris.dev`                              |
| `SNAPSHOT_REGION`          | `auto`                                                        |
| `SNAPSHOT_BUCKET`          | `lapuertahostels-content-snapshots`                           |
| `SNAPSHOT_TARGET_DATABASE` | Exact destination MongoDB database name; staging/preview only |

The repository's `FLY_PREVIEW_CMS_APP_PREFIX` supplies the preview allowlist.
Repository variables `SNAPSHOT_PRODUCTION_APP` and `SNAPSHOT_STAGING_APP`
default to `lapuertahostels-cms` and `lapuertahostels-cms-staging`. Change these
explicitly if renaming apps; production and preview/staging allowlists must not
overlap.

Stage publisher credentials as `SNAPSHOT_ACCESS_KEY_ID` and
`SNAPSHOT_SECRET_ACCESS_KEY` on the production Fly app. Stage reader credentials
under those same names on staging. Store the reader key in the `staging-cms` and
`preview-cms` GitHub environments as `SNAPSHOT_READ_ACCESS_KEY_ID` and
`SNAPSHOT_READ_SECRET_ACCESS_KEY`. Preview provisioning installs that reader key
on new preview CMS apps. GitHub preflight uses the reader to verify the snapshot
inside the target CMS image before maintenance starts.

Maintenance uses the app's existing `DATABASE_URI` and `MEDIA_STORAGE_*`
settings. `MEDIA_STORAGE_ENDPOINT` is required for the Tigris media
source/destination. Snapshot storage has independent credentials and endpoint.
Local S3 tests additionally set `SNAPSHOT_FORCE_PATH_STYLE` and
`MEDIA_STORAGE_FORCE_PATH_STYLE`; production does not need them.

## Snapshot contract

Each immutable `snapshots/<id>/` prefix contains `database.archive.gz`, media
objects, and a format-version-1 `manifest.json`. Media objects have numbered
snapshot keys; the manifest retains their original destination keys, content
types, cache controls, metadata, SHA-256 checksums and sizes. It also records
source database, deployed image/version, applied migrations and included
collections.

An explicit content collection allowlist includes globals, content versions and
`payload-migrations`. It excludes users, API keys, preferences, authentication
sessions, document locks, jobs, and unknown future collections. Add new content
collections to that allowlist deliberately when changing the schema.

The publisher reads artifacts back and verifies them before updating
`latest.json`. Export, upload or verification failure leaves the previous latest
snapshot available; the workflow fails without rolling back production.
Retention cleanup runs afterward: a cleanup failure fails the job while keeping
the newly verified snapshot available. The latest five completed snapshots are
retained. Successful publications also clean incomplete uploads older than 24
hours. Individual objects must be smaller than 5 GB. Verification discards each
object after checking it. Verification and media transfers process up to four
files of at most 4 MiB each concurrently; larger files run alone. Scratch space
must accommodate the database archive plus the larger of 16 MiB or the largest
media object. All ordinary files and referenced originals, legacy thumbnails and
derivatives are included. Unused optimized objects stay out of new snapshots.
The publisher checks the media writer revision around the archive and media
transfers, retries a changed capture up to twice and leaves the previous latest
pointer on failure. The environment-local media-maintenance collection is never
exported.

These exports are for content refreshes, not point-in-time disaster recovery.
Production editing remains available during export, so concurrent edits can span
different collection/media read times. Missing referenced media or a change to
production migration history fails publication. Full recovery backups, including
production credentials, need separate storage and access controls.

## Restoration and downtime

Preflight pins one snapshot ID and checks every artifact's checksum and
migration compatibility against the target image using the policy below. No
missing-snapshot fallback silently skips restoration.

The deployment then disables autostart/restart and stops the affected CMS
Machines. Staging has its own deployment lock. All previews share the existing
database, media bucket and preview lifecycle lock, including preview cleanup.
Consequently every preview CMS pauses during a preview content reset. Keep edits
out of these environments during deployments: staging/preview content is
replaced.

The release command validates the pinned snapshot again, performs a MongoDB
restore dry run and acquires exclusive media ownership. It replaces content and
source migration history with explicit namespace mapping, then uses restored
media records to filter even older snapshot artifacts. It restores referenced
derivatives with one-day immutable cache headers and public access, removes
stale ordinary target files and leaves unreferenced optimized objects to
[automated cleanup](media-storage.md#automated-derivative-cleanup). It preserves
target `users`, `api-keys` and `payload-preferences`, clears transient
locks/jobs, and then runs Payload migrations. Application environment secrets
and external API keys remain configured on their existing Fly apps.

Only explicitly enabled staging/preview app names and the configured target
database are accepted. Production's release command runs migrations without a
restore. After successful deployment, paused Machines resume and each affected
frontend invalidates its cache through its existing authenticated endpoint. The
invalidation secret is evaluated within each frontend Machine and never printed.
Connection failures and warming HTTP responses are retried; authentication
failures stop immediately.

## Migration compatibility

Publishing, preflight and restoration share one exact-name check: each applied
migration must have a shipped migration file or an entry in the image's
[reviewed retired migration catalog](../apps/cms/scripts/content-snapshots/retired-migrations.mjs).
Unknown names fail even when their timestamps are old. Newer migrations absent
from the target image also fail, preventing restoration of newer schemas into
older branches. There is no date cutoff or general exemption for missing files.
Publishing rejects incompatible history before export/upload; preflight and
restoration reject it before target media or database changes. Errors identify
the incompatible names.

The catalog records previously registered or filename-discovered migrations
whose implementations were retired from this repository. The
[production migration-history audit](snapshot-migration-audit.md) documents all
46 Payload 2 names still missing from the catalog in production v1.21.2,
including implementation and introduction evidence for each name. Its evidence
comes from these historical changes:

- [434cc26d2](https://github.com/fxmkdev/lapuertahostels/commit/434cc26d2d8983f52804c5a8a3ea3539bd68a243)
  retired 29 filename-discovered Payload 2 migrations during the Media cleanup.
- [35978799f](https://github.com/fxmkdev/lapuertahostels/commit/35978799fbc44385020c7c5edb9c958bbb6521b7)
  retired 17 filename-discovered migrations during the Payload 3 upgrade.
- [2667a19e2](https://github.com/fxmkdev/lapuertahostels/commit/2667a19e23e87ecb7fc295d57499c759dbef4eec)
  retired four Payload 3, page and media-text migrations.
- [c156524a6](https://github.com/fxmkdev/lapuertahostels/commit/c156524a6a58cc44fd50ec6e6c7697d2e24d577a)
  retired six page/text/localization migrations.
- [be501689b](https://github.com/fxmkdev/lapuertahostels/commit/be501689b6662e2c7ae9a434518278f82ae1cf7f)
  retired the inline-links migration.
- [309357e93](https://github.com/fxmkdev/lapuertahostels/commit/309357e93c9f422e1093dd9a84fa813f257844c7)
  registered the inline-all-texts implementation as
  `20250412_233818_inline_page_title`;
  [10fe4db58](https://github.com/fxmkdev/lapuertahostels/commit/10fe4db58a6e08189a50b3cfc3c368b5efbee797)
  changed its registered name to `20250412_233818_inline_all_texts`. Both exact
  names are supported because either or both can remain in applied history.

Catalog additions require a reviewed code change with evidence of the exact
historical registration, implementation and retirement, plus regression
coverage. Do not add an unknown name merely to unblock a snapshot. Keep the
catalog outside Payload's runnable migration directory and registry; it supplies
compatibility evidence, never migration implementations or executable stubs.

The archive preserves the complete source `payload-migrations` collection,
including duplicate names, IDs, batches, timestamps and other metadata. The
manifest retains all applied-name occurrences; only development records with
`batch: -1` are excluded from its compatibility list, and those records remain
in the archive. Restoration replaces target migration history with the complete
source history before Payload executes pending shipped migrations. It does not
deduplicate, rename or delete retired records to satisfy compatibility checks.
The snapshot format remains version 1.

## Failure and recovery

Cancellation cleanup stops any active release-command worker before pausing app
Machines, preventing a background restore from outliving the workflow lock.

On restore, migration, deployment or invalidation failure after maintenance
begins, the workflow keeps affected CMS apps offline, including newly created
Machines. Each paused Machine retains original autostart/restart settings and
the pinned snapshot ID in `content_snapshot_maintenance` metadata. The workflow
also uploads a `snapshot-recovery-<environment>-<sha>` artifact containing
Machine IDs, original settings and snapshot ID; it contains no database
credentials.

Rerun the failed deployment: preflight reads the maintenance markers and its
saved workflow pin artifact, reusing the same snapshot even if latest has
advanced or the failed deployment had no surviving CMS Machine. Pin upload must
succeed before deployment can proceed. The **Deploy** workflow also accepts an
explicit `snapshot_id` for staging recovery. A different snapshot is rejected
while recovery markers remain. Do not manually enable autostart or disable
restoration to bypass an incomplete restore. The restore is repeatable and
preserves target users/keys even if a previous attempt dropped content before
failing.

Recover before five newer publications retire the pinned snapshot. Retention
does not lease snapshots for failed deployments. If the pinned artifacts have
expired, ordinary reruns fail preflight and keep CMS apps offline; an operator
must arrange a replacement snapshot and explicitly reconcile the recovery pin
before retrying. Long-lived recovery leases are outside this retention policy.

If a publisher fails, inspect its Fly logs. The orchestration waits for the
actual process exit code, fails on a nonzero/missing exit status or a 30-minute
timeout, and removes the temporary Machine afterward. An unconditional workflow
cleanup step also removes the worker after cancellation, identified by that
workflow run and attempt, before the production lifecycle lock is released. A
launch/start event alone never counts as a successful publication.

## Initial rollout and validation

1. Provision the bucket and scoped credentials with both enable flags absent or
   `false`. Staging and preview retain their existing deployment behavior.
2. Merge this publishing fix and include it in a new release through the normal
   build/release process. Deploy that release's maintenance-capable CMS image to
   production with automatic publishing and restoration still disabled.
3. Publish the first snapshot manually from that newly deployed release tag.
   Wait for a successful workflow completion and confirm the verified snapshot
   is available through `latest.json` and passes preflight inside each intended
   staging/preview target image. Those images must also contain the
   compatibility fix; older images will still reject retired source history.
   Only after this validation, separately set production
   `SNAPSHOT_PUBLISH_ENABLED=true` for subsequent production deployments.
4. Configure the staging database allowlist and reader credentials, enable
   staging restoration, and deploy staging. Check existing admin login, frontend
   API authentication, restored content/media and cache freshness.
5. Enable preview restoration only after staging validation. Confirm all
   existing previews pause, resume and invalidate their caches together.

For an existing installation affected by the `v1.21.0` publication failure, ship
the compatibility fix through the normal release process before retrying the
manual workflow. Keep existing enable flags unchanged during this fix, and do
not edit production migration records or bypass compatibility checks. Review and
deploy production separately; merging this PR does not perform that rollout.

Use a snapshot published with the corrected `mediacategories` collection
allowlist before enabling restoration. Snapshots produced with the former
`media-categories` entry omit category documents and must be refreshed; a
restore cannot recover documents absent from its source archive.

Shared previews still affect one another through edits and application versions.
The lifecycle lock prevents concurrent restores/migrations, not schema
isolation. The repository-wide Fly deployment token remains privileged
infrastructure access; read-only snapshot credentials do not reduce that
existing token's permissions.

## Local tests

Run `pnpm --filter @lapuertahostels/cms test:snapshots` for snapshot unit tests;
integration tests skip unless their local service environment is supplied.

```sh
docker compose -f tests/snapshots/compose.yml up --wait
SNAPSHOT_TEST_MONGODB_URI=mongodb://127.0.0.1:27141 \
SNAPSHOT_TEST_S3_ENDPOINT=http://127.0.0.1:9014 \
pnpm --filter @lapuertahostels/cms test:snapshots
docker compose -f tests/snapshots/compose.yml down --volumes
```

Host execution requires `mongodump` and `mongorestore`. CI runs these tests
inside the built CMS image, which includes the tools, against disposable MongoDB
and MinIO. CI helper tests cover app allowlists, maintenance/recovery ordering,
completion status checking and invalidation across shared previews.

The MinIO fixture is built from its pinned September 2025 upstream source commit
and verified archive checksum because its community image/binary downloads are
no longer available. CI caches that test image. Fixture changes under
`tests/snapshots/` trigger the required E2E job without forcing application
rebuilds.
