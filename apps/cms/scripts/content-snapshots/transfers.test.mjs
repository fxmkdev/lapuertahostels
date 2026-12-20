import assert from "node:assert/strict";
import { test } from "node:test";
import { setTimeout as delay } from "node:timers/promises";
import { mapTransfers } from "./transfers.mjs";
import { publishMedia, restoreMedia } from "./media.mjs";

test("small transfers are bounded, large files run alone, and order is stable", async () => {
  const input = [
    ...Array.from({ length: 6 }, (_, i) => ({ size: 1, id: i })),
    { size: 5 * 1024 * 1024, id: 6 },
    { size: 1, id: 7 },
  ];
  let active = 0,
    peak = 0;
  const output = await mapTransfers(input, async (item) => {
    active++;
    peak = Math.max(peak, active);
    if (item.size > 4 * 1024 * 1024) assert.equal(active, 1);
    await delay(2);
    active--;
    return item.id;
  });
  assert.equal(peak, 4);
  assert.deepEqual(
    output,
    input.map((item) => item.id),
  );
});
test("failed batches wait for in-flight work before cleanup", async () => {
  let finished = false;
  await assert.rejects(
    mapTransfers([{ size: 1 }, { size: 1 }], async (_, i) => {
      if (!i) throw Error("failed");
      await delay(5);
      finished = true;
    }),
    /failed/,
  );
  assert.equal(finished, true);
});
test("snapshot publication rejects missing derivatives before transferring files", async () => {
  const media = {
    list: async () => [{ Key: "photo.jpg" }],
    download: () => assert.fail("must not transfer"),
  };
  const db = {
    collection: () => ({
      find: () => [
        {
          filename: "photo.jpg",
          imageVariants: { variants: [{ key: "optimized/missing.webp" }] },
        },
      ],
    }),
  };
  await assert.rejects(
    publishMedia(media, {}, { id: "test" }, db, "unused"),
    /Missing snapshot derivative/,
  );
});

test("legacy snapshot orphans are never made public and stale target derivatives are retained", async () => {
  const media = {
    list: async () => [{ Key: "optimized/old.webp" }, { Key: "obsolete.png" }],
    upload: () => assert.fail("unreferenced artifact was uploaded"),
    remove: async (keys) => assert.deepEqual(keys, ["obsolete.png"]),
  };
  await restoreMedia(
    media,
    {},
    { artifacts: [{ kind: "media", mediaKey: "optimized/private.webp" }] },
    "unused",
    { collection: () => ({ find: () => [] }) },
  );
});
