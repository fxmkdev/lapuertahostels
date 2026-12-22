# Selective CI and image reuse

The Build workflow tracks frontend, CMS, and E2E inputs separately. Pull
requests compare against their merge base; pushes compare against the event's
`before` commit. Missing baselines and manual Build runs validate both apps
conservatively.

Each app includes its own directory and transitive workspace dependencies. The
frontend consumes `libs/payload-types`, `libs/rich-text`, and
`libs/live-preview`; the CMS consumes `libs/payload-types` and
`libs/live-preview`. Shared media helpers are exported from the payload-types
package, so their changes invalidate both application images. Root package

manifests, lockfile, pnpm workspace configuration, `.npmrc`, patches, shared
formatting/Docker configuration, CI helpers, and Actions configuration affect
both apps. Changes inside an app's directory are conservatively considered app
changes, including its documentation. Root `README.md` and `docs/` changes do
not affect either app.

The Prepare build job uses one full-history checkout to calculate the version,
detect changes, and check the current PR revision. Build and manual Deploy share
the local version action, including the root-only frozen install. Manual Deploy
keeps its existing Version workflow and does not run Build's change detection or
admission checks.

## Generated CMS types

Both generated Payload type files are committed. Frontend fingerprints include
`libs/payload-types/src/payload-types.ts` through its workspace dependency, so
CMS implementation changes with identical shared types do not invalidate
frontend. Schema changes that change the committed shared types invalidate
frontend and E2E.

`Build / CMS: Verify Generated Types` runs alongside image preparation whenever
CMS/type inputs change, validation is forced, or the baseline is missing. It
regenerates both files and fails if they differ from the committed versions.
Both images use the committed files, so they can build and publish version
aliases while verification runs. Failed verification blocks application E2E,
snapshot tests, validated cache promotion, and automatic deployment.

## Images and versions

Each staging Fly registry repository stores successfully validated images under
`ci-v2-<content fingerprint>` tags. The fingerprint includes tracked input
paths, contents, file modes, and a cache schema version. It excludes the run's
injected `APP_VERSION`, allowing ordinary runs to reuse a prior build.

The two image-preparation jobs always resolve an image. A cache hit is pinned to
its digest and copied to the usual `v<version_with_sha>` tag without rebuilding.
A missing image triggers a build plus the app's checks and E2E, even when the
source comparison marked it unchanged. Authentication errors fail immediately;
transient registry errors receive bounded retries and persistent errors fail.
Builds use unique run/attempt tags before publishing the per-version alias.

An image is promoted to the fingerprint cache only after the final result gate
has verified all required checks and E2E. A failed build or validation cannot
seed the reuse cache. Per-version tags are published during image preparation,
as before; automatic deployment waits for validation. Manual deployment should
select a successful Build revision.

Reusing an image preserves its original embedded application version and image
labels. Frontend and CMS can therefore report different build versions during
ordinary development. Requested/new releases rebuild and validate both images
with the new release version. Manual Build also exposes `force_rebuild` (default
`false`) to refresh images, for example after an upstream base-image update.
Content fingerprints do not independently track mutable upstream Docker tags.

## Builder isolation and concurrency

Image preparation uses the reusable Prepare Image workflow. Both apps select
`--depot=true --depot-scope app --builder-pool=false` against their existing
staging apps. This explicitly uses app-scoped Depot builders and prevents the
pinned CLI's experimental pooled-builder selection from overriding Depot. Docker
layers and pnpm/Next cache mounts remain on Depot; builder recreation or cache
eviction requires warming them again. Builder sizing is unchanged. Validated
registry images remain reusable without contacting a builder.

Each staging app has one image-preparation job running at a time across all PRs,
main pushes, and manual runs. Other jobs wait in a `queue: max` concurrency
group, covering registry inspection, building, and version-alias publication.
Frontend and CMS can prepare images concurrently on their separate builders.

The caller also has a separate cancellation group for each app and PR. Once a
new revision reaches image preparation, it cancels that PR's previous active or
pending image job for the same app. Other PRs are unaffected; main pushes and
manual runs have unique request groups and are not superseded. Cancellation does
not cover checks or deployments already underway. The existing preview lifecycle
lock continues to protect provisioning, deployment, and cleanup.

The last step of Prepare build checks the PR's current head with GitHub before
image requests can enter those cancellation groups. This rejects known stale
runs whose prerequisites finished after a newer revision's, and rejects closed
PRs. API errors fail closed. Main pushes and manual releases are admitted
without a PR lookup. The result gate also requires successful admission, so
rejected requests cannot promote images or deploy.

The caller's request group and callee's builder group must remain distinct:
reusing a group would make the nested workflow contend with or cancel itself. A
canceled image job fails the result gate and cannot promote an image into the
validated reuse cache or start deployment.

Cancellation may leave a unique `ci-build-<run>-<attempt>` image tag in the
registry. These unvalidated tags are not fingerprint-cache entries and are never
selected for reuse by another run.

The image step replaces its shell with the Node helper, which forwards `SIGINT`
and `SIGTERM` to Fly and waits for it to exit. This gives Fly an opportunity to
cancel its remote build session before the runner forcibly cleans up orphan
processes. A signal received during a Fly build fails image preparation even if
the CLI exits successfully, preventing subsequent alias publication. If Fly
ignores cancellation or the one-hour build deadline, the helper forces
termination after a five-second grace period so its app's queue can advance.

## Checks and deployments

Each app's image job decides whether its checks are required based on changes
and rebuilds. Each required app installs dependencies once in its Checks job,
then runs lint, formatting, unit tests, and typechecking in separate sequential
steps. CMS generates its admin import map before typechecking. Chromatic runs
separately alongside the frontend checks. E2E runs for either affected app or
changes to E2E inputs. E2E and automatic deployments both use the immutable
digests selected by the image-preparation jobs, so concurrent tag updates cannot
change the tested/deployed image pair. The reusable deployment workflow accepts
optional `frontend_image` and `cms_image` inputs; manual Deploy keeps its
version-tag fallback and existing interface.

Application E2E, mobile Storybook/layout checks, and content-snapshot
integration run in independent jobs. Mobile checks wait only for CI helper tests
and Prepare build. They do not need images, registry access, or CMS credentials.
Snapshot integration needs the immutable CMS image and its prerequisites, but
never waits for the frontend image. Application E2E retains both immutable
images and its existing affected-input/rebuild policy. Browser reports are
uploaded separately as `playwright-report-application` and
`playwright-report-mobile`.

Mobile and snapshot checks run on every eligible Build, including docs-only
changes. This deliberately preserves coverage when image reuse unexpectedly
misses without making either suite wait for both image decisions. Both are
required by `Build / Result`, including when application E2E intentionally
skips. Each job fails explicitly on unsuccessful prerequisites; snapshot
validation permits an intentional generated-types verification skip. The final
gate still requires both image jobs, current admission, and every affected app
check before validated-image promotion or deployment.

Docs-only changes with warm image caches publish per-version image aliases but
skip app checks, application E2E, previews, and staging deployment. Those
aliases keep the existing manual Deploy interface usable from the docs-only
revision. Cold or evicted image caches require app builds/validation.

Image-preparation job IDs and outputs remain stable; their check names now
include the reusable workflow's `Prepare image` job. `Build / Result` retains
its existing name, always runs, and rejects failed/cancelled dependencies and
unexpectedly skipped required checks. Branch protection, staging deployment, and
preview deployment all require this gate to pass. The E2E prerequisite guard
also explicitly fails when prerequisite jobs fail or unexpectedly skip, while
permitting intentional CMS-verification skips.

The image-preparation job summaries record changes, build/reuse decisions,
required checks, tags, and resolved digests. To invalidate reuse after changing
the fingerprint algorithm, increment the schema identifiers in the helpers
together.

## Dependency and Docker build caches

The shared setup action requires an `installation-scope` matching the job's
frozen-lockfile install: `root`, `frontend`, `cms`, `e2e`, or `mobile` (frontend
plus E2E). Store cache keys include that scope, runner OS/architecture, Node
major, the pinned pnpm version through package manifests, lockfile, workspace
settings, registry configuration, and patches. There is no cross-scope restore
fallback: a root-only version job cannot claim an app job's immutable cache key.
Each scope warms independently; simultaneous first writers install the same
subset before caching it. Only the pnpm store is cached, not `node_modules`.

Both Docker builders configure `/pnpm/store` for all nested pnpm processes and
mount that path for dependency installation and dependency-changing commands.
CMS compilation also mounts the store. After its explicit frozen-lockfile
installation, the CMS build stage disables pnpm's automatic repair installs;
aligning the store alone stops duplicate downloads but still invokes an install
before nested scripts. This setting is confined to the immutable Docker build
and runtime, leaving normal development and CI dependency verification intact.
Workspace library source is copied before installation so injected workspace
packages contain actual source, rather than just manifests. Changing a library
invalidates that dependency layer; changing only application source does not.

`APP_VERSION` is declared immediately before its use. Frontend versions remain
bundled during compilation; CMS versions are injected after compilation into the
standalone package. Version-only changes can reuse dependency/tool layers, and
CMS compilation itself. A dedicated BuildKit cache mount persists
`apps/cms/.next/cache`, including Next's filesystem build cache. Reuse depends
on the selected builder retaining its local cache; this does not transfer cache
mounts between builders or add a remote cache service. The cache is excluded
from the runtime image.

The CMS image uses explicit standalone and maintenance files rather than the
entire builder filesystem. See
[CMS runtime maintenance](../apps/cms/README.md#docker-runtime-and-maintenance)
for its supported command surface.

## Preview cleanup

The Clean Preview workflow runs when a PR closes (including a merge), daily at
02:00 UTC, and on manual dispatch. Preview deployment finishes without waiting
for a cleanup scan. Cleanup and preview deployment share the
`fly-preview-lifecycle` concurrency group, so cleanup holds the lock before
listing apps through the final deletion.

Cleanup only considers app names beginning with the configured frontend or CMS
preview prefix followed by `-`. It deletes apps whose last release was more than
30 elapsed days ago, using Fly's `CurrentRelease.CreatedAt` timestamp. Apps at
exactly 30 days are retained. Age is measured independently for each app and
deployed revision, regardless of when its PR was created. There is no app-count
limit. Missing release timestamps do not qualify an app for age-based deletion.

For remaining apps, cleanup reads GitHub deployments in `preview-frontend` and
`preview-cms`, matching exact HTTPS Fly app origins from deployment status URLs.
It uses the deployment's source branch to find all matching PRs from this
repository. If every matching PR is closed, the app is deleted and its PR
numbers are logged. This supports existing SHA-based app names and multiple
previews for a PR without a migration. Any open or reopened PR on a reused
branch keeps the app from PR-based deletion. Missing or conflicting source
branches, missing PRs, and overlapping prefix configurations also skip PR-based
deletion. The 30-day age rule still applies to these apps and to open-PR
previews. Apps with unknown age are retained unless their PRs are confirmed
closed.

Deployment and PR lists are paginated. Deployment statuses are fetched in
GraphQL batches of 50 deployments, with REST pagination for histories exceeding
100 statuses, so scanning deployment history does not require one request per
deployment. Partial or mismatched batch responses skip PR-based deletion. A
GitHub lookup failure logs a warning and skips PR-based deletion for the
affected environment or branch; retention cleanup continues. Fly discovery and
deletion failures fail the job. Each app is deleted at most once, with its
deletion reasons logged. Shared databases and media are not deleted.

The close trigger uses `pull_request_target` restricted to `closed`. Every
cleanup caller pins the reusable workflow to this repository's `main`, and the
workflow explicitly checks out `main` with persisted credentials disabled. This
keeps the workflow and its helper in sync. Cleanup never checks out the PR's
branch. Cleanup and its callers grant only `contents: read`,
`pull-requests: read`, and `deployments: read`. Authentication uses the existing
`GITHUB_TOKEN` and `FLY_API_TOKEN`; no new secrets are needed.

## Local verification

```bash
node --test scripts/ci/*.test.mjs
pnpm exec prettier --check scripts/ci .github/actions/version .github/workflows/{build,version,deploy,prepare-image,clean-preview,clean-preview-reusable}.yml docs/ci-build-reuse.md
# Install actionlint separately, then:
actionlint -ignore 'unexpected key "queue" for "concurrency" section' .github/workflows/{build,version,deploy,prepare-image,clean-preview,clean-preview-reusable}.yml
```

Actionlint 1.7.12 does not yet recognize GitHub's `queue` property. The narrow
exception above covers that property only. Explicitly queued groups use `max`
with `cancel-in-progress: false`, as required by GitHub. Remove the exception
when actionlint supports the property.

The tests use isolated Git fixtures, simulated registries, and mocked GitHub/Fly
responses; they do not need credentials. Full workflow validation additionally
requires a GitHub Actions run with the existing Fly, Chromatic, and E2E secrets.

For live concurrency verification, overlap revisions of the same PR and image
jobs from different PRs. Confirm superseded image jobs are canceled, jobs for
the same staging app do not overlap, and frontend/CMS jobs can overlap. An
active deployment must finish independently of newer image requests. Main and
release image jobs must queue rather than cancel one another.

Compare the initial cold build with subsequent warm-cache builds. Record queue
time separately from builder startup, CMS compilation, runtime-file copying,
layer export, and registry upload. The investigated slow CMS job took 9m 28s,
including 140s copying runtime files and 220s exporting layers, while the CMS
build itself took 39s. Builder isolation bounds concurrent load; Docker image
size, cache fingerprints, and check scheduling are unchanged.

## Validation observations (2026-11-28)

Overlapping revisions of PR #451 and the disposable PR #452 verified that
frontend and CMS can run concurrently, requests from different PRs queue for the
same app, and superseded requests cancel only their own PR's image work. The
canceled run's result gate failed and skipped image promotion and deployment.
The disposable PR was closed and its branch removed after validation.

The runner logs for the
[original slow build](https://github.com/fxmkdev/lapuertahostels/actions/runs/46152748950/job/141002918410),
[first completed app-scoped build](https://github.com/fxmkdev/lapuertahostels/actions/runs/46155782505/job/141012266993),
and
[next app-scoped build](https://github.com/fxmkdev/lapuertahostels/actions/runs/46157328715/job/141017008078)
show the following CMS timings. Queueing time is excluded; the controlled
overlap test deliberately queued the first completed build behind the disposable
CMS test for about eleven minutes.

| Stage                     | Original slow build | First app-scoped build | Next app-scoped build |
| ------------------------- | ------------------- | ---------------------- | --------------------- |
| Runner log duration       | 9m 28s              | 7m 05s                 | 3m 44s                |
| Depot builder acquisition | 13s                 | 206s                   | 2s                    |
| Dependency installation   | 55s                 | 48s                    | 42s                   |
| CMS build                 | 39s                 | 43s                    | 49s                   |
| Copy runtime files        | 140s                | 26s                    | 28s                   |
| Export layers             | 220s                | 36s                    | 35s                   |
| Upload layers             | 7s                  | 18s                    | 17s                   |

All three images were approximately 474 MB. Layer processing improved in these
two runs, but a 3m 26s builder-acquisition delay still contributed to the first
run's total time. These individual measurements are not a guarantee of future
build duration. The
[disposable CMS test](https://github.com/fxmkdev/lapuertahostels/actions/runs/46155671149/job/141011882486)
was deliberately canceled after 10m 38s: acquisition took 0.6s, dependencies
took 66.9s, and Turbopack then remained in production compilation for almost
nine minutes without reaching runtime copying or export. Builder isolation does
not establish a fix for that separate observed compilation stall.

The earlier revision passed E2E and deployed both preview apps successfully
while the newer revision continued running, confirming that image requests do
not cancel the deployment lifecycle.

The media migration temporarily disabled Depot for CMS after build stalls and a
lost builder connection. Earlier documentation described these as repeated
image-export failures, but the inspected failed run stopped during compilation;
its underlying cause was not established. The December 19 native-builder test
below is historical. The current configuration explicitly requires app-scoped
Depot for both applications. Cancellation handling and per-app build concurrency
apply to both.

## First-batch performance validation (2026-11-28)

The
[baseline main Build](https://github.com/fxmkdev/lapuertahostels/actions/runs/46190076987)
and
[first changed Build](https://github.com/fxmkdev/lapuertahostels/actions/runs/46194373346)
provide these hosted-run observations. Queue time is job creation to runner
start; execution is runner start to job completion. Neither includes downstream
deployment time. These are individual runs, not a controlled benchmark: builder
load, registry transfers, and cache state can vary.

| Measurement                        | Baseline                 | First changed run         |
| ---------------------------------- | ------------------------ | ------------------------- |
| CMS image-job queue                | 2m 46s                   | 3s                        |
| CMS image-job execution            | 3m 18s                   | 2m 32s                    |
| CMS image size reported by Fly     | 583 MB                   | 350 MB                    |
| CMS dependency installation        | 24.5s                    | 8.4s                      |
| Automatic install during CMS build | 10.3s / 842 downloads    | None                      |
| CMS build command                  | 44.9s                    | 28.3s                     |
| CMS image export                   | 48.1s                    | 26.3s                     |
| Application E2E job execution      | 5m 25s (combined suites) | 3m 18s (application only) |
| Application Playwright cases       | 40 passed, 1 skipped     | 40 passed, 1 skipped      |
| Mobile Playwright cases            | 52 passed                | 52 passed                 |

The first reported CMS image shrank by about 40%; that image job executed 46
seconds faster. The much shorter queue is a separate observation, not an
attributed optimization. Application E2E's job was 2m 07s shorter after moving
mobile and snapshot work out, even though its application test command itself
took longer (2m 16s versus 2m 04s). Independent jobs pull the CMS image
separately, so the saved time is not simply the sum of the old serial commands.
Mobile finished before either app's checks needed to complete.

The first changed image exposed a missing root pnpm lockfile in the release
maintenance command. Snapshot integration failed, `Build / Result` failed, and
image promotion plus both deployments were skipped. The subsequent fix retains
root pnpm metadata and adds a permanent runtime/media smoke check; no workspace
write permissions were broadened.

The new CMS cache was populated by generated-type verification, then restored by
CMS checks in the same run: about 240 MB, with all 842 packages reused and zero
downloads during the frozen install. The old shared cache was about 30 MB;
baseline CMS verification reused 58 packages and downloaded 784. Cache keys also
separate frontend, root, E2E, and mobile installations. A mobile command can
still expand pnpm's verified workspace beyond its initial filtered install; its
cache is saved only after the job completes. This batch does not change normal
CI dependency-verification policy.

Local ARM64 checks passed all 162 CI helper tests, all 52 mobile/layout tests,
CMS lint/formatting, E2E typechecking, and the frontend Docker build. The
production-only maintenance package passed its snapshot unit tests and a media
CLI benchmark from a read-only workspace layout. Local Docker's disk initially
filled; unused build cache was removed with operator approval. A CMS compile
stalled locally, and local builds were heavily resource constrained. Those wall
times are not used to predict hosted performance.

The
[corrected runtime build](https://github.com/fxmkdev/lapuertahostels/actions/runs/46195242822)
reported 351 MB (about 40% below baseline), with a 3-second queue and 3m 17s
image-job execution. Its build command took 36.5s without an automatic install;
production maintenance packaging took 10.7s, and export took 35.3s. Thus the CMS
image-size improvement reproduced, but the first run's overall CMS build-time
improvement did not: this corrected cold build was effectively equal to
baseline.

The follow-up frontend image job took 1m 27s versus 1m 58s on the first changed
run (baseline: 1m 43s). The requested app version changed between these runs;
the native-pnpm and build-tool layers were cached. The dependency RUN still
executed using cached packages. A local frontend rebuild also showed a cached
dependency RUN after the version argument changed. These observations establish
cache reuse where the builder retained it, not a general warm-build timing
guarantee.

The hosted CMS builds rebuilt their base and dependency layers and downloaded
842 packages again on the follow-up; cross-run CMS layer/Next-cache reuse was
not established during this initial validation. The December follow-up below
tests cache retention separately. Builder selection is unchanged. No controlled
full-CMS cold/source-only/version-only benchmark series or queue-time speedup is
claimed.

## CMS cache-retention probe (2026-12-11)

An isolated
[build-only diagnostic run](https://github.com/fxmkdev/lapuertahostels/actions/runs/48863304619)
used the unchanged CMS image helper from PR head
`0919421cb9059e1c7acd5fc42b05e3dc5d770213`, Fly CLI 0.5.11, the existing per-app
concurrency lock, and three separate GitHub-hosted runners. A small Dockerfile
replaced compilation with an invariant layer and markers in the actual
`pnpm-store` and `cms-next-cache` mounts. The second build changed only the late
version argument; the third changed a copied source file while keeping that
version. Every build was forced, bypassing whole-image registry reuse. Unique
diagnostic tags were published; no validated-image promotion or application
deployment ran.

| Probe         | Queue | Job execution | Build/push/alias step |
| ------------- | ----- | ------------- | --------------------- |
| Initial       | 41s   | 38s           | 17s                   |
| Version only  | 2s    | 23s           | 11s                   |
| Source change | 3s    | 43s           | 17s                   |

Queue is job creation to runner start; execution is runner start to completion.
These small-probe timings measure setup and image handling, not full CMS build
performance, and do not establish a speed improvement.

The unchanged layer executed again on both subsequent runners. Both mounts were
empty, with no marker from the preceding build. Thus Docker layers, the pnpm
build store, and the Next build-cache mount do **not** survive runner
replacement in the current CMS build path. This is a measured negative result,
not an unverified potential speedup. The probe tests storage retention; it does
not measure actual CMS compilation or Next incremental-build performance.

The pinned CLI's
[deployment code](https://github.com/superfly/flyctl/blob/v0.5.11/internal/command/deploy/deploy_build.go#L91-L98)
passes CI status as the local-Docker preference, and its
[daemon selection](https://github.com/superfly/flyctl/blob/v0.5.11/internal/build/imgsrc/docker.go#L184-L220)
uses the available local daemon when Depot is disabled. The then-current CMS
helper set `--depot=false` without `--remote-only`. These probes therefore used
the temporary runner's Docker daemon. There was no separate remote-builder
acquisition interval in these probes.

This probe predates the December 19 `--remote-only` fix. The Dockerfile cache
mounts and late version argument require the selected builder to retain cache.
The separate, scope-keyed pnpm cache used by ordinary CI jobs is unaffected.

## Historical native-builder cache verification (2026-12-19)

This intermediate CMS helper passed `--remote-only` with `--depot=false`. This
prevented Fly CLI 0.5.11 from selecting GitHub's temporary Docker daemon and
kept both layers and cache mounts on Fly's standard remote builder. A regression
assertion checked this combination while retaining the existing cancellation
test. Frontend's Depot selection and all builder/deployment locks were
unchanged. The Depot follow-up supersedes this builder choice; these results
establish native-builder behavior only.

The same initial/version-only/source-change probes were repeated on three fresh
GitHub runners in **separate workflow runs**, checking implementation
`26e71d00656bfc430e2b35686d24efcf5af22b29` through the unchanged image helper.
Each run forced a build with a unique diagnostic tag. The version-only run
changed the late version argument; the source-change run kept that version and
changed the copied input. Repeat builds failed automatically if either cache
lost its preceding marker. The source-change probe removed the test markers.

| Probe                                                                                | Queue | Job execution | Build/push/alias | Builder acquisition |
| ------------------------------------------------------------------------------------ | ----- | ------------- | ---------------- | ------------------- |
| [Initial](https://github.com/fxmkdev/lapuertahostels/actions/runs/50538795294)       | 7s    | 1m 14s        | 50s              | 17.8s               |
| [Version only](https://github.com/fxmkdev/lapuertahostels/actions/runs/50539022311)  | 4m 4s | 59s           | 28s              | 8.3s                |
| [Source change](https://github.com/fxmkdev/lapuertahostels/actions/runs/50539606740) | 7s    | 49s           | 28s              | 8.6s                |

Queue is job creation to runner start. Execution includes setup and cleanup;
build/push/alias is the image-helper step. Builder acquisition is the interval
from Fly's `Building image` message until `Building image with Docker`, and is
included in execution. The version-only probe waited behind the real CMS image
build under the existing per-app concurrency lock.

Both repeat probes reported the invariant layer as `CACHED`. Both mounts
retained their markers: version `.1` on the version-only run and `.2` on the
source-change run. Between the first two probes, the normal PR workflow built
the actual CMS on the same remote builder. Subsequent probes found its pnpm
`v11` store and Next `.tsbuildinfo`, `config.json`, and `turbopack` cache
entries. This establishes storage retention across independent CI runs and an
intervening application build. All three used the same remote builder and Docker
24.0.7 on linux/amd64; the earlier failed-retention probes used temporary Docker
29.4.2 runner daemons.

The
[real CMS build](https://github.com/fxmkdev/lapuertahostels/actions/runs/50538688503/job/155941821885)
and a
[forced version-only rebuild](https://github.com/fxmkdev/lapuertahostels/actions/runs/50539699764)
then tested the actual Dockerfile with identical source trees from PR merge
commit `935a61e6849a1a46b684848e85e3d3aec22a502b`, platform, pinned toolchain,
and remote builder. Only the requested application version and diagnostic image
tags differed. Both builds were forced; the rebuild could not reuse a finished
registry image.

| Measurement                   | First real build | Version-only rebuild |
| ----------------------------- | ---------------- | -------------------- |
| Job queue                     | 55s              | 26s                  |
| Job execution                 | 5m 00s           | 1m 05s               |
| Build/push/alias step         | 4m 37s           | 36s                  |
| Builder acquisition           | 6.3s             | 7.8s                 |
| Frozen dependency install     | 91.1s            | `CACHED`             |
| CMS build command             | 31.7s            | `CACHED`             |
| Production maintenance deploy | 43.3s            | `CACHED`             |
| Image export                  | 7.1s             | 0.6s                 |

The hosted version-only rebuild saved 3m 55s of job execution (about 78%) and 4m
01s in the image-helper step (about 87%). The first remote build had a cold
dependency store and took longer than the earlier runner-local examples. These
are individual cold/warm observations, not a predicted speedup for every source
change. Queue waits and builder acquisition are reported separately.

The registry manifests contain 352,840,482 and 352,840,505 compressed layer
bytes (about 353 MB), respectively. Fly's Docker 24 daemon reports 1.2 GB for
the images; that daemon-reported size must not be compared directly with the
older Docker 29 runner's approximately 351 MB report. The compressed
registry-layer measurement is recorded explicitly to distinguish the size
metrics.

The normal PR run passed all 162 CI helper tests, mobile/layout checks (52
cases), application E2E (40 passed, one existing conditional skip), snapshot
integration (28 cases), CMS lint/typechecking/unit tests, and the final
`Build / Result` gate. Snapshot integration exercises migrations, maintenance
commands, runtime permissions, and media tooling against the real image. Local
helper tests also passed all 162 cases; changed files passed the pinned Prettier
check and `git diff --check`. The diagnostic workflows passed actionlint with
its existing unsupported `concurrency.queue` syntax excluded from that check.

These native-builder small-probe timings cover setup and image handling. Next
incremental-compilation performance after a source change on that builder was
not benchmarked. Builder recreation and cache eviction can still cause cold
builds; the fix does not provide durable backup of build caches. Diagnostic
builds did not promote their images or deploy applications.

## Depot restoration and verification (2026-12-19)

Implementation `b23df2b1a9e90414d37f7e5ca5c2b4ac8e996f09` replaces the
native-builder workaround with explicit app-scoped Depot selection for both
apps. The existing Dockerfile cache mounts, version placement, runtime contents,
and toolchain remain unchanged. Depot supports persistent cache mounts as
documented in its
[pnpm Dockerfile guide](https://depot.dev/docs/container-builds/optimal-dockerfiles/node-pnpm-dockerfile#understanding-buildkit-cache-mounts).

The same cache-marker probes passed on three fresh GitHub runners in independent
workflow runs. Each used the normal image helper, the existing CMS staging app
and builder lock, a fixed probe ID, unique diagnostic tags, and forced image
preparation. Both repeat runs reused the invariant layer and retained the
preceding marker in both `pnpm-store` and `cms-next-cache`. The real CMS build
ran between the initial and version-only probes; subsequent probes also found
its pnpm `v11` store and Next/Turbopack cache contents. The source-change probe
removed the markers. Every run explicitly logged `Building image with Depot`.

| Probe                                                                                | Queue | Execution | Build/push/alias | Depot acquisition |
| ------------------------------------------------------------------------------------ | ----- | --------- | ---------------- | ----------------- |
| [Initial](https://github.com/fxmkdev/lapuertahostels/actions/runs/50544173320)       | 8s    | 51s       | 37s              | 17.1s             |
| [Version only](https://github.com/fxmkdev/lapuertahostels/actions/runs/50544376251)  | 2m42s | 26s       | 7s               | 0.4s              |
| [Source change](https://github.com/fxmkdev/lapuertahostels/actions/runs/50544722967) | 17s   | 30s       | 8s               | 0.5s              |

Queue and execution use the definitions above. Depot acquisition is the interval
between Fly's `Building image` and `Building image with Depot` messages. The
version-only probe queued behind the real CMS build. These measurements
establish that caching works with Depot in this integration.

### Controlled real CMS builds

The
[initial PR image build](https://github.com/fxmkdev/lapuertahostels/actions/runs/50544042460/job/155958599620)
compiled the actual CMS after a validated-image cache miss. The
[forced version-only rebuild](https://github.com/fxmkdev/lapuertahostels/actions/runs/50544831946)
and
[forced source-only rebuild](https://github.com/fxmkdev/lapuertahostels/actions/runs/50544964582)
then used the same merge tree, `c6dffa4a6beb49bec05ea03f70db14b48426b557`,
toolchain, linux/amd64 platform, and app-scoped Depot cache. All three resolved
the same Node base digest,
`5f34ae846dc28d3666d2929d94301a3cf79ca946c36f467525ee869dfb171e33`. The
version-only run changed only the requested version and diagnostic tags. The
source-only run kept that version and appended a comment to the Payload
configuration in its disposable checkout, forcing the CMS build to execute.
Neither rebuild could reuse a finished registry image.

| Measurement                     | Initial   | Version only | Source only |
| ------------------------------- | --------- | ------------ | ----------- |
| Job queue                       | 46s       | 19s          | 7s          |
| Job execution                   | 3m 35s    | 48s          | 2m 34s      |
| Build/push/alias step           | 3m 18s    | 25s          | 2m 14s      |
| Depot acquisition               | 2.2s      | 2.3s         | 0.6s        |
| Frozen dependency install       | 43.7s     | `CACHED`     | `CACHED`    |
| CMS build command               | 38.8s     | `CACHED`     | 28.3s       |
| Turbopack compilation           | 19.1s     | `CACHED`     | 7.3s        |
| Production dependency packaging | 37.5s     | `CACHED`     | 35.2s       |
| Runtime dependency copy         | 19.8s     | `CACHED`     | 24.0s       |
| Standalone server copy          | 1.8s      | 1.0s         | 2.7s        |
| Export layers                   | 20.5s     | 1.1s         | 16.9s       |
| Push layers                     | 12.1s     | 6.2s         | 10.5s       |
| Compressed registry layer bytes | 293061427 | 293061430    | 293061524   |

Version-only job execution was 2m 47s shorter (about 78%); source-only execution
was 1m 01s shorter (about 28%). Source-only compilation re-executed using the
persisted Next cache, while dependency installation stayed cached. Production
dependency packaging re-executed and downloaded zero packages. The initial CMS
build also avoided the old automatic second install. These are individual
controlled observations; a comment-only source change does not predict every
application change. Queue delay and Depot acquisition are separate measurements,
and no queue-time improvement is attributed to the code.

All three images contain approximately 293 MB of compressed registry layers. The
runtime copy list is unchanged; different exporter/compression behavior means
the earlier native-builder size report is not a controlled size comparison with
this series. The pnpm and Next caches remain outside the runtime image. All
three builds explicitly used Depot and completed without a builder-release
warning. No historical Depot failure reproduced with the current image.

The diagnostic workflows used unique tags and did not promote or deploy their
images. Runtime validation remains in the normal required workflow: application
E2E, mobile checks, snapshot integration, media/Sharp maintenance, runtime
permissions, and migrations. Builder recreation or cache eviction can still
cause cold builds.

The implementation's
[normal Build workflow](https://github.com/fxmkdev/lapuertahostels/actions/runs/50544042460)
passed both image builds, all required checks, both preview deployments, and
cleanup. It includes 162 CI helper tests, 52 mobile checks, 28 snapshot tests,
and 40 application E2E cases with the same one conditional skip. Locally, all 19
image-helper tests passed, including cancellation and explicit Depot-selection
assertions. Changed files passed the pinned Prettier check and
`git diff --check`; the disposable workflows passed actionlint with its existing
unsupported `concurrency.queue` syntax excluded.

### Historical failure interpretation

The
[failed CMS Depot job](https://github.com/fxmkdev/lapuertahostels/actions/runs/46155727261/job/141012099407)
stopped during Turbopack compilation with `failed to receive status` and
`Unavailable ... EOF`. The preceding `error releasing builder` warning also
appeared in a
[successful CMS Depot job](https://github.com/fxmkdev/lapuertahostels/actions/runs/46155782505/job/141012266993),
so it does not independently identify the failure cause. Two other inspected
jobs were canceled after compilation, before producing an image. The available
logs do not establish a specific OOM, network, or storage cause. They do not
demonstrate a Depot caching incompatibility. No cache reset, worker resize,
provider fallback, or CLI upgrade was used for this restoration.
