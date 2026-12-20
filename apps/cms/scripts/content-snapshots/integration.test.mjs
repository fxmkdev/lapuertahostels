import { test } from "node:test";
import { withIntegrationFixture } from "./integration-fixture.mjs";
import * as cases from "./integration-cases.mjs";
import * as history from "./integration-history.mjs";

test(
  "real MongoDB/S3 export and restoration preserve environment credentials and recover from failures",
  {
    skip:
      !process.env.SNAPSHOT_TEST_MONGODB_URI ||
      !process.env.SNAPSHOT_TEST_S3_ENDPOINT,
    timeout: 180000,
  },
  async (t) => {
    await withIntegrationFixture(async (context) => {
      await t.test(
        "published archive includes linked media categories and excludes production auth",
        () => cases.archiveExcludesAuth(context),
      );
      await t.test("failed export leaves latest unchanged", () =>
        cases.exportFailure(context),
      );
      await t.test(
        "unknown applied history fails before export or upload",
        () => history.incompatiblePublication(context),
      );
      await t.test(
        "collections appearing during export fail before archive upload",
        () => cases.collectionChange(context),
      );
      await t.test(
        "missing media or upload failure leaves latest unchanged",
        () => cases.missingMedia(context),
      );
      await t.test("corrupt artifact fails before any target changes", () =>
        cases.corruptArtifact(context),
      );
      await t.test(
        "unknown history fails preflight and restore before target changes",
        () => history.incompatibleMigration(context),
      );
      await t.test("production targets are rejected", () =>
        cases.rejectProduction(context),
      );
      await t.test(
        "interrupted restore can be rerun with credentials and media categories preserved",
        () => cases.restoreRecovery(context),
      );
      await t.test(
        "release restores source history before applying real pending Payload migrations",
        () => cases.applyPendingMigration(context),
      );
      await t.test(
        "media writes during archive capture require a fresh export",
        () => cases.concurrentMediaCapture(context),
      );
    });
  },
);
