import { cmsChecks, frontendChecks } from "../gate.mjs";

export function fixture(frontend = false, cms = false, e2e = false) {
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
