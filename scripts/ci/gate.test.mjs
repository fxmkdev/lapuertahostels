import { test } from "node:test";
import assert from "node:assert/strict";
import {
  cmsChecks,
  frontendChecks,
  validate,
  validatePrerequisites,
  validateMobilePrerequisites,
} from "./gate.mjs";
function fixture(frontend = false, cms = false, e2e = false) {
  const needs = Object.fromEntries(
    [
      "prepare",
      "verify-cms-types",
      "frontend-build-push",
      "cms-build-push",
      "ci-tests",
    ].map((name) => [name, { result: "success", outputs: {} }]),
  );
  for (const [app, required, names] of [
    ["frontend", frontend, frontendChecks],
    ["cms", cms, cmsChecks],
  ]) {
    needs[`${app}-build-push`].outputs = {
      checks: String(required),
      built: "false",
    };
    for (const name of names)
      needs[name] = { result: required ? "success" : "skipped" };
  }
  needs.prepare.outputs = {
    current: "true",
    frontend_changed: String(frontend),
    cms_changed: String(cms),
    e2e_changed: String(e2e),
    types_changed: String(cms),
    force: "false",
  };
  needs["verify-cms-types"].result = cms ? "success" : "skipped";
  needs["e2e-tests"] = {
    result: frontend || cms || e2e ? "success" : "skipped",
  };
  needs["mobile-checks"] = { result: "success" };
  needs["snapshot-integration"] = { result: "success" };
  return needs;
}
test("docs-only intentional skips pass and do not deploy", () =>
  assert.equal(validate(fixture()), false));
for (const [frontend, cms, e2e] of [
  [true, false, false],
  [false, true, false],
  [true, true, false],
  [false, false, true],
]) {
  test(`required jobs pass: frontend=${frontend}, cms=${cms}, e2e=${e2e}`, () =>
    assert.equal(validate(fixture(frontend, cms, e2e)), true));
}
test("required checks cannot be skipped, failed, cancelled, or missing", () => {
  for (const name of [
    "frontend-checks",
    "frontend-publish-chromatic",
    "cms-checks",
  ]) {
    for (const state of ["skipped", "failure", "cancelled", undefined]) {
      const needs = fixture(true, true);
      if (state) needs[name].result = state;
      else delete needs[name];
      assert.throws(() => validate(needs), new RegExp(name));
    }
  }
});
test("a cache miss requires validation even for unchanged inputs", () => {
  const needs = fixture(false, true);
  needs.prepare.outputs.cms_changed = "false";
  needs.prepare.outputs.types_changed = "false";
  needs["verify-cms-types"].result = "skipped";
  needs["cms-build-push"].outputs.built = "true";
  assert.equal(validate(needs), true);
  needs["cms-checks"].result = "skipped";
  assert.throws(() => validate(needs), /cms-checks/);
});
test("forced builds require checks for both apps", () => {
  const needs = fixture(true, true);
  needs.prepare.outputs.force = "true";
  assert.equal(validate(needs), true);
  for (const app of ["frontend", "cms"]) {
    needs.prepare.outputs[app + "_changed"] = "false";
    const image = needs[app + "-build-push"];
    image.outputs.checks = "false";
    assert.throws(() => validate(needs), /Missing required/);
    image.outputs.checks = "true";
  }
});
test("core jobs cannot be skipped", () => {
  const needs = fixture();
  needs.prepare.result = "skipped";
  assert.throws(() => validate(needs), /prepare/);
});
test("stale image admission blocks E2E and promotion even with successful image jobs", () => {
  const needs = fixture(true, true);
  needs.prepare.outputs.current = "false";
  assert.throws(() => validatePrerequisites(needs), /not admitted/);
  assert.throws(() => validate(needs), /not admitted/);
});
for (const app of ["frontend", "cms"]) {
  test(`superseded ${app} image preparation blocks E2E and promotion`, () => {
    const needs = fixture(true, true);
    needs[`${app}-build-push`] = { result: "cancelled", outputs: {} };
    assert.throws(() => validatePrerequisites(needs), /Required job/);
    assert.throws(() => validate(needs), /Required job/);
  });
}
test("unexpected failures and cancellations block the gate", () => {
  for (const result of ["failure", "cancelled"]) {
    const needs = fixture();
    needs["cms-checks"].result = result;
    assert.throws(() => validate(needs), /cms-checks/);
  }
});
test("E2E cannot be skipped when required", () => {
  const needs = fixture(false, false, true);
  needs["e2e-tests"].result = "skipped";
  assert.throws(() => validate(needs), /e2e-tests/);
});
test("missing image policy outputs fail closed", () => {
  const needs = fixture();
  delete needs["frontend-build-push"].outputs.checks;
  assert.throws(() => validate(needs), /policy outputs/);
});
test("changed or freshly built apps cannot suppress checks", () => {
  const needs = fixture();
  needs.prepare.outputs.frontend_changed = "true";
  assert.throws(() => validate(needs), /required frontend checks/);
  needs.prepare.outputs.frontend_changed = "false";
  needs["frontend-build-push"].outputs.built = "true";
  assert.throws(() => validate(needs), /required frontend checks/);
});

test("stale generated types block E2E prerequisites and deployment", () => {
  const needs = fixture(false, true);
  needs["verify-cms-types"].result = "failure";
  assert.throws(() => validatePrerequisites(needs), /verify-cms-types/);
  assert.throws(() => validate(needs), /verify-cms-types/);
});
test("verification cannot unexpectedly skip when type inputs changed", () => {
  const needs = fixture(false, true);
  needs["verify-cms-types"].result = "skipped";
  assert.throws(() => validatePrerequisites(needs), /verify-cms-types/);
});
test("missing or failed core prerequisites fail the existing required E2E check", () => {
  for (const job of [
    "ci-tests",
    "prepare",
    "frontend-build-push",
    "cms-build-push",
  ]) {
    const needs = fixture();
    needs[job].result = "skipped";
    assert.throws(() => validatePrerequisites(needs), /Required job/);
  }
});
test("missing change flags cannot silently skip validation", () => {
  const needs = fixture();
  delete needs.prepare.outputs.types_changed;
  assert.throws(() => validate(needs), /Missing change flag/);
});

for (const name of ["mobile-checks", "snapshot-integration"]) {
  test(`${name} is required even for docs-only changes and unexpected image rebuilds`, () => {
    for (const result of ["failure", "cancelled", "skipped", undefined]) {
      for (const rebuilt of [false, true]) {
        const needs = fixture(rebuilt);
        needs["frontend-build-push"].outputs.built = String(rebuilt);
        needs.prepare.outputs.frontend_changed = "false";
        needs[name] = { result };
        assert.throws(() => validate(needs), new RegExp(name));
      }
    }
    const needs = fixture();
    delete needs[name];
    assert.throws(() => validate(needs), new RegExp(name));
  });
}
test("mobile prerequisites require detection and CI without waiting on images", () => {
  const needs = fixture();
  const mobile = {
    "ci-tests": needs["ci-tests"],
    prepare: needs.prepare,
  };
  assert.doesNotThrow(() => validateMobilePrerequisites(mobile));
  for (const name of Object.keys(mobile)) {
    for (const result of ["failure", "skipped", "cancelled", undefined]) {
      assert.throws(
        () => validateMobilePrerequisites({ ...mobile, [name]: { result } }),
        /Required job/,
      );
    }
  }
  delete mobile.prepare.outputs.force;
  assert.throws(
    () => validateMobilePrerequisites(mobile),
    /Missing change flag/,
  );
});
test("snapshot prerequisites require CMS but do not depend on frontend image preparation", () => {
  const needs = fixture(false, true);
  delete needs["frontend-build-push"];
  assert.doesNotThrow(() => validatePrerequisites(needs, ["cms"]));
  for (const name of [
    "cms-build-push",
    "ci-tests",
    "verify-cms-types",
    "prepare",
  ]) {
    for (const result of ["failure", "skipped", "cancelled", undefined]) {
      assert.throws(
        () => validatePrerequisites({ ...needs, [name]: { result } }, ["cms"]),
        /Required job/,
      );
    }
  }
  needs.prepare.outputs.types_changed = "false";
  needs["verify-cms-types"].result = "skipped";
  assert.doesNotThrow(() => validatePrerequisites(needs, ["cms"]));
  needs.prepare.outputs.current = "false";
  assert.throws(() => validatePrerequisites(needs, ["cms"]), /not admitted/);
});
