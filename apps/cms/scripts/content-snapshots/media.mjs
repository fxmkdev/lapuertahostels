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

async function referencedMedia(db, keys) {
  const used = new Set();
  const derivatives = new Set();
  for await (const doc of db.collection("media").find({})) {
    for (const filename of mediaFilenames(doc)) {
      assert(keys.has(filename), "Missing original media");
      used.add(filename);
    }
    if (doc.imageVariants != null) {
      assert(
        Array.isArray(doc.imageVariants.variants) &&
          doc.imageVariants.variants.length,
        "Invalid snapshot media manifest",
      );
      for (const variant of doc.imageVariants.variants) {
        assert(
          typeof variant.key === "string" &&
            variant.key.startsWith("optimized/") &&
            keys.has(variant.key),
          "Missing snapshot derivative",
        );
        used.add(variant.key);
        derivatives.add(variant.key);
      }
    }
  }
  return {
    include: (key) => !key.startsWith("optimized/") || used.has(key),
    derivatives,
  };
}

export async function publishMedia(media, store, manifest, db, dir) {
  const listed = await media.list("");
  const { include } = await referencedMedia(
    db,
    new Set(listed.map(({ Key }) => Key)),
  );
  const objects = listed.filter(({ Key }) => include(Key));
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

export async function restoreMedia(media, store, manifest, dir, db) {
  const listed = manifest.artifacts.filter(({ kind }) => kind === "media");
  const { include, derivatives } = await referencedMedia(
    db,
    new Set(listed.map(({ mediaKey }) => mediaKey)),
  );
  const objects = listed.filter(({ mediaKey }) => include(mediaKey));
  await mapTransfers(objects, async (artifact, index) => {
    const file = join(dir, `media-${index}`);
    try {
      await downloadArtifact(store, artifact, file);
      await media.upload(
        artifact.mediaKey,
        file,
        derivatives.has(artifact.mediaKey)
          ? {
              ...artifact,
              cacheControl: "public, max-age=86400, immutable",
              publicDerivative: true,
            }
          : artifact,
      );
    } finally {
      await rm(file, { force: true });
    }
  });
  const keep = new Set(objects.map(({ mediaKey }) => mediaKey));
  await media.remove(
    (await media.list(""))
      .map(({ Key }) => Key)
      .filter((key) => !key.startsWith("optimized/") && !keep.has(key)),
  );
}
