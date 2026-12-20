import { spawn } from "node:child_process";
import { once } from "node:events";
import { resolve, relative } from "node:path";
import { fileURLToPath } from "node:url";
import { MongoClient } from "mongodb";
import { coordination } from "./media-coordination.mjs";

const root = fileURLToPath(new URL("../../../", import.meta.url));
const env = process.env;
const client = new MongoClient(env.RESTORE_DATABASE_URI);
async function run(command, args, options = {}) {
  const child = spawn(command, args, {
    cwd: root,
    stdio: "inherit",
    ...options,
  });
  const [status] = await once(child, "exit");
  if (status !== 0) throw new Error("Restore step failed: " + command);
}
const awsEnv = {
  ...env,
  AWS_ACCESS_KEY_ID: env.MEDIA_STORAGE_ACCESS_KEY_ID,
  AWS_SECRET_ACCESS_KEY: env.MEDIA_STORAGE_SECRET_ACCESS_KEY,
};
const aws = (args) =>
  run(
    "aws",
    [
      "--endpoint-url",
      env.MEDIA_STORAGE_ENDPOINT,
      "--region",
      env.MEDIA_STORAGE_REGION || "auto",
      "s3",
      ...args,
    ],
    { env: awsEnv },
  );
try {
  const db = client.db(env.RESTORE_DATABASE_NAME);
  await coordination(db, env.MEDIA_STORAGE_BUCKET).run("restore", async () => {
    const preserve = [
      "users",
      "api-keys",
      "payload-preferences",
      "media-maintenance",
    ];
    for (const { name } of await db
      .listCollections({}, { nameOnly: true })
      .toArray()) {
      if (!preserve.includes(name)) await db.collection(name).drop();
    }
    const source = env.BACKUP_DATABASE_NAME;
    await run("mongorestore", [
      "--uri",
      env.RESTORE_DATABASE_URI,
      "--nsInclude",
      source + ".*",
      "--nsFrom",
      source + ".*",
      "--nsTo",
      db.databaseName + ".*",
      ...preserve.flatMap((name) => ["--nsExclude", source + "." + name]),
      "--drop",
      "--stopOnError",
      ".backup",
    ]);
    await aws([
      "sync",
      "./.media-backup",
      "s3://" + env.MEDIA_STORAGE_BUCKET,
      "--exclude",
      "optimized/*",
      "--delete",
    ]);
    const keys = new Set();
    for await (const doc of db.collection("media").find({})) {
      if (doc.imageVariants != null) {
        for (const { key } of doc.imageVariants.variants) keys.add(key);
      }
      for (const file of [doc, ...Object.values(doc.sizes ?? {})]) {
        const name = [doc._objectKey ?? doc.prefix, file?.filename]
          .filter(Boolean)
          .join("/");
        if (file?.filename && name.startsWith("optimized/")) keys.add(name);
      }
    }
    const dir = resolve(root, ".media-backup");
    for (const key of keys) {
      const file = resolve(dir, key);
      if (!key.startsWith("optimized/") || relative(dir, file) !== key)
        throw new Error("Invalid restore key");
      await aws([
        "cp",
        file,
        `s3://${env.MEDIA_STORAGE_BUCKET}/${key}`,
        "--cache-control",
        "public, max-age=86400, immutable",
        ...(env.MEDIA_OBJECT_ACLS_ENABLED === "true"
          ? ["--acl", "public-read"]
          : []),
      ]);
    }
  });
} finally {
  await client.close();
}
