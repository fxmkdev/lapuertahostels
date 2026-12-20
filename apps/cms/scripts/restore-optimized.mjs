import { resolve, relative } from "node:path";

// The bulk restore excludes optimized/*, which can also contain prefixed
// originals and legacy thumbnails. Restore only files the database references.
export async function restoreOptimizedFiles(db, dir, copy) {
  const keys = new Set();
  for await (const doc of db.collection("media").find({})) {
    if (doc.imageVariants != null) {
      for (const { key } of doc.imageVariants.variants) keys.add(key);
    }
    const prefix = (doc._objectKey ?? doc.prefix ?? "").replace(
      /^\/+|\/+$/g,
      "",
    );
    for (const file of [doc, ...Object.values(doc.sizes ?? {})]) {
      if (!file?.filename) continue;
      const name = prefix ? `${prefix}/${file.filename}` : file.filename;
      if (name.startsWith("optimized/")) keys.add(name);
    }
  }
  for (const key of keys) {
    const file = resolve(dir, key);
    if (!key.startsWith("optimized/") || relative(dir, file) !== key)
      throw new Error("Invalid restore key");
    await copy(file, key);
  }
}
