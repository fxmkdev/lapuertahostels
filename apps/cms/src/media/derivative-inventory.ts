import type { Db } from "mongodb";
import { readImageManifest } from "@lapuertahostels/payload-types";
import { getOriginalObjectKey } from "../collections/media/migrate-display-dimensions";
import { listObjects } from "./copy";
import type { MediaStore } from "./storage";

// Only recipes actually emitted by optimizeImage are eligible for mutation.
export function generatedKey(key: string) {
  const match =
    /^optimized\/v1\/[a-f0-9]{64}\/(\d+(?:\.\d+)?)-(\d+(?:\.\d+)?)\/(?:(?:natural|square|landscape|portrait|column|preview)-[1-9]\d*x[1-9]\d*\.webp|(?:opengraph|twitter)-[1-9]\d*x[1-9]\d*\.jpg)$/.exec(
      key,
    );
  return !!match && Number(match[1]) <= 100 && Number(match[2]) <= 100;
}

export async function inventory(db: Db) {
  const originals = new Set<string>(),
    variants = new Set<string>();
  let records = 0;
  const cursor = db
    .collection("media")
    .find(
      {},
      {
        projection: {
          filename: 1,
          _objectKey: 1,
          prefix: 1,
          sizes: 1,
          imageVariants: 1,
        },
        readPreference: "primary",
        readConcern: { level: "majority" },
      },
    )
    .sort({ _id: 1 })
    .batchSize(100);
  for await (const doc of cursor) {
    records++;
    const original = {
      id: String(doc._id),
      filename: doc.filename,
      _objectKey: doc._objectKey ?? doc.prefix,
    };
    originals.add(getOriginalObjectKey(original));
    for (const size of Object.values(doc.sizes ?? {}) as {
      filename?: string;
    }[])
      if (size?.filename)
        originals.add(
          getOriginalObjectKey({ ...original, filename: size.filename }),
        );
    if (doc.imageVariants == null) continue;
    const manifest = readImageManifest(doc.imageVariants);
    if (!manifest) throw new Error("Invalid media manifest");
    for (const variant of manifest.variants) variants.add(variant.key);
  }
  if (!records) throw new Error("Empty media inventory");
  return { originals, variants, records };
}
export type Inventory = Awaited<ReturnType<typeof inventory>>;

export async function* derivatives(store: MediaStore) {
  for await (const obj of listObjects(
    store.client,
    store.bucket,
    "optimized/",
  )) {
    if (!obj.Key || obj.Size == null)
      throw new Error("Incomplete object listing");
    yield { key: obj.Key, bytes: obj.Size };
  }
}
