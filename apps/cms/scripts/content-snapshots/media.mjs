import assert from "node:assert/strict";
import { rm } from "node:fs/promises";
import { join } from "node:path";
import { downloadArtifact } from "./artifacts.mjs";
import { mapTransfers } from "./transfers.mjs";
function mediaFilenames(value, result = new Set(), prefix = "") {
  if (Array.isArray(value))
    value.forEach((item) => mediaFilenames(item, result, prefix));
  else if (value && typeof value === "object") {
    prefix = (value._objectKey ?? value.prefix ?? prefix).replace(
      /^\/+|\/+$/g,
      "",
    );
    if (typeof value.filename === "string")
      result.add(prefix ? `${prefix}/${value.filename}` : value.filename);
    Object.values(value).forEach((item) =>
      mediaFilenames(item, result, prefix),
    );
  }
  return result;
}

export async function publishMedia(media, store, manifest, db, dir) {
  const objects = await media.list("");
  const keys = new Set(objects.map(({ Key }) => Key));
  for (const doc of await db.collection("media").find({}).toArray()) {
    for (const filename of mediaFilenames(doc))
      assert(keys.has(filename), `Missing production media: ${filename}`);
    for (const variant of doc.imageVariants?.variants ?? [])
      assert(
        keys.has(variant.key),
        `Missing production derivative: ${variant.key}`,
      );
  }
  return mapTransfers(objects, async (object, index) => {
    const file = join(dir, `media-${index}`);
    try {
      const info = await media.download(object.Key, file);
      const key = `snapshots/${manifest.id}/media/${index}`;
      await store.upload(key, file, info);
      return { kind: "media", key, mediaKey: object.Key, ...info };
    } finally {
      await rm(file, { force: true });
    }
  });
}

export async function restoreMedia(media, store, manifest, dir) {
  const objects = manifest.artifacts.filter(({ kind }) => kind === "media");
  await mapTransfers(objects, async (artifact, index) => {
    const file = join(dir, `media-${index}`);
    try {
      await downloadArtifact(store, artifact, file);
      await media.upload(artifact.mediaKey, file, artifact);
    } finally {
      await rm(file, { force: true });
    }
  });
  const keep = new Set(objects.map(({ mediaKey }) => mediaKey));
  await media.remove(
    (await media.list(""))
      .map(({ Key }) => Key)
      .filter((key) => !keep.has(key)),
  );
}
