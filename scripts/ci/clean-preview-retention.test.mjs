import { test } from "node:test";
import assert from "node:assert/strict";
import { cleanup, previewApps, retentionCandidates } from "./clean-preview.mjs";
import { app, now, prefixes } from "./test-helpers/preview.mjs";

test("matches only literal configured preview prefixes", () => {
  const apps = previewApps(
    [
      app("site-preview-abc"),
      app("cms-preview-def"),
      app("site-production"),
      app("cms-staging"),
      app("other-site-preview-abc"),
      app("site-previewish-abc"),
      app("unrelated"),
    ],
    prefixes,
    now,
  );
  assert.deepEqual(
    apps.map(({ id }) => id),
    ["site-preview-abc", "cms-preview-def"],
  );
  assert.equal(
    previewApps([app("siteXpreview-abc")], ["site.preview", "cms"], now).length,
    0,
  );
});

test("requires both nonempty prefixes, an organization, and valid Fly data", async () => {
  assert.throws(() => previewApps([], ["", "cms"], now), /prefixes/);
  assert.throws(() => previewApps({}, prefixes, now), /invalid app list/);
  assert.throws(
    () =>
      previewApps(
        [{ ID: "site-preview-a", CurrentRelease: { CreatedAt: "bad" } }],
        prefixes,
        now,
      ),
    /timestamp/,
  );
  await assert.rejects(cleanup({ env: {} }), /FLY_ORG/);
  await assert.rejects(cleanup({ env: { FLY_ORG: "org" } }), /prefixes/);
});

test("retains the exact 30-day boundary and selects only known older releases", () => {
  const candidates = retentionCandidates(
    previewApps(
      [
        app("site-preview-new", 0),
        app("site-preview-boundary", 30),
        app("cms-preview-old", 30.001),
        app("cms-preview-missing", null),
      ],
      prefixes,
      now,
    ),
  );
  assert.deepEqual(
    [...candidates],
    [["cms-preview-old", ["last release over 30 days ago"]]],
  );
});

test("retains more than six recent apps across frontend and CMS", () => {
  const raw = Array.from({ length: 16 }, (_, i) =>
    app(`${i % 2 ? "cms" : "site"}-preview-${i}`, i),
  );
  const candidates = retentionCandidates(previewApps(raw, prefixes, now));
  assert.equal(candidates.size, 0);
});

test("missing timestamps do not cause other recent apps to be deleted", () => {
  const apps = previewApps(
    [
      app("site-preview-null", null),
      ...Array.from({ length: 6 }, (_, i) => app(`cms-preview-${i}`, 1)),
    ],
    prefixes,
    now,
  );
  assert.equal(retentionCandidates(apps).size, 0);
});
