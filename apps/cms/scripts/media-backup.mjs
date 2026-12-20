import { rm, mkdir, writeFile } from "node:fs/promises";
import { existsSync } from "node:fs";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { resolve, relative } from "node:path";
import { fileURLToPath } from "node:url";
import { MongoClient } from "mongodb";
import { coordination } from "./media-coordination.mjs";

const root = fileURLToPath(new URL("../../../", import.meta.url));
const env = process.env;
const operation = process.argv[2];
if (operation !== "backup" && operation !== "restore")
  throw new Error("Expected backup or restore");
const prefix = operation.toUpperCase();
const client = new MongoClient(env[prefix + "_DATABASE_URI"]);
const incomplete = resolve(root, ".backup/.incomplete");
async function run(command, args, options = {}) {
  const child = spawn(command, args, {
    cwd: root,
    stdio: "inherit",
    ...options,
  });
  const [status] = await once(child, "exit");
  if (status !== 0)
    throw new Error("Backup or restore step failed: " + command);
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

async function backup(gate) {
  const revision = await gate.revision();
  if (revision == null)
    throw new Error("Media writes in progress, retry backup");
  const directory = resolve(root, ".backup");
  if (existsSync(directory)) {
    if (!existsSync(incomplete))
      await run("tar", ["-czf", ".previous-backup.tar.gz", ".backup"]);
    await rm(directory, { recursive: true });
  }
  await mkdir(directory);
  await writeFile(incomplete, "");
  await run("mongodump", [
    "--excludeCollection",
    "media-maintenance",
    "--uri",
    env.BACKUP_DATABASE_URI,
    "--db",
    env.BACKUP_DATABASE_NAME,
    "--out",
    ".backup",
  ]);
  await aws([
    "sync",
    "s3://" + env.MEDIA_STORAGE_BUCKET,
    "./.media-backup",
    "--delete",
  ]);
  if ((await gate.revision()) !== revision)
    throw new Error("Media changed during capture, repeat backup");
  await rm(incomplete);
}

async function restore(db) {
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
  await restoreDerivatives(db);
}

async function restoreDerivatives(db) {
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
}

try {
  const db = client.db(env[prefix + "_DATABASE_NAME"]);
  if (operation === "restore" && existsSync(incomplete))
    throw new Error("Cannot restore an incomplete backup");
  const binding = await db
    .collection("media-maintenance")
    .findOne({ _id: "deployment" });
  if (binding && binding.bucket !== env.MEDIA_STORAGE_BUCKET)
    throw new Error("Database and bucket do not match");
  const gate = coordination(db, env.MEDIA_STORAGE_BUCKET);
  await gate.run(operation, () =>
    operation === "backup" ? backup(gate) : restore(db),
  );
} finally {
  await client.close();
}
