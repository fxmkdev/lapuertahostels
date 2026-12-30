import { test } from "node:test";
import { withIntegrationFixture } from "./integration-fixture.mjs";
import { editorialOperations } from "./integration-editorial.mjs";

test(
  "real MongoDB editorial translations are atomic and global restores enforce history limits",
  {
    skip:
      !process.env.SNAPSHOT_TEST_MONGODB_URI ||
      !process.env.SNAPSHOT_TEST_S3_ENDPOINT,
    timeout: 120000,
  },
  async () => withIntegrationFixture(editorialOperations),
);
