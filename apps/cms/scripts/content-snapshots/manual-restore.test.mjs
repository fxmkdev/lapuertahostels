import assert from "node:assert/strict";
import { test } from "node:test";
import { resolve } from "node:path";
import { restoreOptimizedFiles } from "../restore-optimized.mjs";

const directory = resolve(".media-backup");
const fixture = (media) => ({ collection: () => ({ find: () => [media] }) });
for (const field of ["_objectKey", "prefix"]) {
  for (const prefix of ["/optimized/legacy/", "optimized/legacy/"]) {
    test(`manual restore includes original and thumbnail under ${field}=${prefix}`, async () => {
      const db = fixture({
        [field]: prefix,
        filename: "original.jpg",
        sizes: { thumbnail: { filename: "thumb.jpg" } },
      });
      const copies = [];
      await restoreOptimizedFiles(db, directory, async (source, key) => {
        copies.push([source, key]);
      });
      assert.deepEqual(
        copies,
        ["original.jpg", "thumb.jpg"].map((name) => {
          const key = "optimized/legacy/" + name;
          return [resolve(directory, key), key];
        }),
      );
    });
  }
}
test("manual restore rejects a path escaping a normalized prefix", async () => {
  const db = fixture({
    _objectKey: "/optimized/legacy/",
    filename: "../../../outside.jpg",
  });
  await assert.rejects(
    restoreOptimizedFiles(db, directory, () => assert.fail("unsafe copy")),
    /Invalid restore key/,
  );
});
