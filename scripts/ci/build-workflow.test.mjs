import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";

const build = readFileSync(
  new URL("../../.github/workflows/build.yml", import.meta.url),
  "utf8",
);
const setup = readFileSync(
  new URL("../../.github/actions/setup/action.yml", import.meta.url),
  "utf8",
);
function job(name) {
  const match = new RegExp(
    `^  ${name}:\\n([\\s\\S]*?)(?=^  [\\w-]+:|$(?![\\s\\S]))`,
    "m",
  ).exec(build);
  assert(match, `Missing job ${name}`);
  return match[1];
}
test("mobile checks start without image preparation or registry access", () => {
  const mobile = job("mobile-checks");
  assert.match(mobile, /needs: \[ci-tests, prepare\]/);
  assert.match(mobile, /if:.*!cancelled\(\)/);
  assert.match(mobile, /gate.mjs mobile-prerequisites/);
  assert.match(
    mobile,
    /--filter e2e --filter frontend install --frozen-lockfile/,
  );
  assert.match(mobile, /playwright test --config playwright.touch.config.ts/);
  assert.doesNotMatch(mobile, /build-push|flyctl|secrets\./);
});
test("snapshot integration consumes only the immutable CMS image and always cleans up", () => {
  const snapshot = job("snapshot-integration");
  assert.match(snapshot, /cms-build-push/);
  assert.doesNotMatch(
    snapshot,
    /frontend-build-push|FRONTEND_IMAGE|pnpm.*install/,
  );
  assert.match(snapshot, /gate.mjs snapshot-prerequisites/);
  assert.match(
    snapshot,
    /SNAPSHOT_TEST_IMAGE: \$\{\{ needs.cms-build-push.outputs.digest \}\}/,
  );
  assert.match(
    snapshot,
    /node --test apps\/cms\/scripts\/content-snapshots\/\*.test.mjs/,
  );
  assert.match(snapshot, /Verify CMS runtime and media maintenance/);
  assert.match(snapshot, /media benchmark dry-run/);
  assert.match(snapshot, /MEDIA_MIGRATION_REPORT=\/tmp\/media-benchmark.json/);
  assert.match(snapshot, /Stop snapshot test services\s+if: always\(\)/);
});
test("application E2E retains prerequisites, digests, coverage and typechecking", () => {
  const e2e = job("e2e-tests");
  assert.match(e2e, /name: Build \/ End-to-End Tests/);
  assert.match(e2e, /gate.mjs prerequisites/);
  for (const app of ["frontend", "cms"]) {
    assert.match(
      e2e,
      new RegExp(`needs\\.${app}-build-push\\.outputs\\.digest`),
    );
  }
  assert.match(e2e, /pnpm --filter e2e install --frozen-lockfile/);
  assert.match(e2e, /pnpm --filter e2e typecheck/);
  assert.match(e2e, /run: pnpm playwright test\n/);
  assert.doesNotMatch(
    e2e,
    /content-snapshots|playwright.touch|--filter frontend/,
  );
  assert.match(e2e, /name: playwright-report-application/);
  assert.match(job("mobile-checks"), /name: playwright-report-mobile/);
});
test("E2E forwards the object ACL flag only to its CMS", () => {
  assert.match(
    job("e2e-tests"),
    /MEDIA_OBJECT_ACLS_ENABLED:\s+\$\{\{ vars\.E2E_TESTS_MEDIA_OBJECT_ACLS_ENABLED \}\}/,
  );
  const compose = readFileSync(
    new URL("../../tests/e2e/docker-compose.yml", import.meta.url),
    "utf8",
  );
  const [frontend, cms] = compose.split("\n  cms:\n");
  assert.doesNotMatch(frontend, /MEDIA_OBJECT_ACLS_ENABLED/);
  assert(
    cms
      .split("\n  mongo:\n")[0]
      .includes(
        "MEDIA_OBJECT_ACLS_ENABLED: ${MEDIA_OBJECT_ACLS_ENABLED:-false}",
      ),
  );
});
test("result gate waits for all three suites before promoting validated images", () => {
  const result = job("ci-result");
  assert.match(result, /if: always\(\)/);
  for (const name of ["e2e-tests", "mobile-checks", "snapshot-integration"]) {
    assert.match(result, new RegExp(`- ${name}\\n`));
  }
  const gate = result.indexOf("node scripts/ci/gate.mjs");
  const promote = result.indexOf("node scripts/ci/images.mjs promote");
  assert(gate >= 0 && promote > gate);
  // Warm-cache runs also need to publish version tags for manual Deploy.
  const publication = result.slice(gate, promote);
  assert.match(publication, /docker\/login-action/);
  assert.doesNotMatch(publication, /if:|continue-on-error/);
});
test("pnpm caches isolate installation scopes and include toolchain and dependency inputs", () => {
  assert.match(setup, /installation-scope:[\s\S]*required: true/);
  assert.match(setup, /pnpm store path --silent/);
  assert.match(
    setup,
    /runner.os[\s\S]*runner.arch[\s\S]*env.NODE_VERSION[\s\S]*inputs.installation-scope/,
  );
  for (const path of [
    "pnpm-lock.yaml",
    "pnpm-workspace.yaml",
    "package.json",
    "patches/**",
  ]) {
    assert(setup.includes(`'${path}'`));
  }
  assert.doesNotMatch(setup, /restore-keys:|cache: "pnpm"/);
  for (const [name, scope] of [
    ["verify-cms-types", "cms"],
    ["cms-checks", "cms"],
    ["frontend-checks", "frontend"],
    ["mobile-checks", "mobile"],
    ["e2e-tests", "e2e"],
    ["create-release", "root"],
  ]) {
    assert.match(job(name), new RegExp(`installation-scope: ${scope}\\n`));
  }
});

test("prepare shares one checkout and admits images after detecting inputs", () => {
  const prepare = job("prepare");
  assert.equal(prepare.match(/actions\/checkout@/g)?.length, 1);
  assert.match(prepare, /fetch-depth: 0/);
  assert.match(
    prepare,
    /actions\/version[\s\S]*release: \$\{\{ github.event.inputs.release/,
  );
  assert.match(
    prepare,
    /NEW_RELEASE: \$\{\{ steps.version.outputs.is_new_release/,
  );
  assert.match(prepare, /FORCE_REBUILD: \$\{\{ inputs.force_rebuild/);
  assert.match(prepare, /inputs.mjs detect[\s\S]*admit-images.mjs/);
  for (const name of ["frontend-build-push", "cms-build-push"]) {
    const image = job(name);
    assert.match(
      image,
      /needs: prepare\s+if: needs.prepare.outputs.current == 'true'/,
    );
    assert.doesNotMatch(image, /verify-cms-types/);
  }
  assert.match(
    job("verify-cms-types"),
    /needs: prepare\s+if: needs.prepare.outputs.types_changed == 'true'/,
  );
  for (const name of ["e2e-tests", "snapshot-integration", "ci-result"])
    assert.match(job(name), /verify-cms-types/);
});

test("each app installs once and runs all checks when requested by its image", () => {
  for (const app of ["frontend", "cms"]) {
    const checks = job(app + "-checks");
    assert(
      checks.includes("needs." + app + "-build-push.outputs.checks == 'true'"),
    );
    assert.equal(checks.match(/install --frozen-lockfile/g)?.length, 1);
    for (const command of [
      "lint --max-warnings=0",
      "check-format",
      "typecheck",
      "test",
    ])
      assert(checks.includes("pnpm --filter " + app + " " + command + "\n"));
    assert.doesNotMatch(checks, /continue-on-error/);
    assert(job("ci-result").includes("- " + app + "-checks\n"));
  }
  assert.match(job("cms-checks"), /generate:importmap[\s\S]*cms typecheck/);
  assert.match(job("ci-result"), /- frontend-publish-chromatic/);
});

test("deployments require the result gate and leave cleanup to the dedicated workflow", () => {
  assert.match(job("ci-result"), /name: "Build \/ Result"/);
  for (const name of ["deploy", "deploy-preview"])
    assert.match(job(name), /needs.ci-result.result == 'success'/);
  assert.doesNotMatch(build, /clean-preview/);
});

test("manual Deploy retains the shared version outputs without Build admission", () => {
  const workflow = readFileSync(
    new URL("../../.github/workflows/version.yml", import.meta.url),
    "utf8",
  );
  const action = readFileSync(
    new URL("../../.github/actions/version/action.yml", import.meta.url),
    "utf8",
  );
  assert.match(
    workflow,
    /fetch-depth: 0[\s\S]*uses: \.\/\.github\/actions\/version/,
  );
  assert.doesNotMatch(workflow, /admit-images|inputs.mjs/);
  for (const key of [
    "version",
    "version_with_sha",
    "is_release",
    "is_new_release",
    "release_version",
    "prerelease_tag",
    "sha",
  ]) {
    assert(workflow.includes("jobs.version.outputs." + key + " }}"));
    assert(workflow.includes("steps.get-version.outputs." + key + " }}"));
    assert(action.includes("steps.calculate.outputs." + key + " }}"));
  }
});
