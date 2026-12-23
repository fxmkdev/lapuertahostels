import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { createServer } from "node:http";
import { GetObjectCommand, PutObjectCommand } from "@aws-sdk/client-s3";
import { publish, restore, mongoTool } from "./snapshot.mjs";
import { coordination } from "../media-coordination.mjs";
import { assertMigrationHistory } from "./integration-history.mjs";

async function assertMediaCategories(db, context) {
  assert.deepEqual(
    await db.collection("mediacategories").find().sort({ _id: 1 }).toArray(),
    await context.source
      .collection("mediacategories")
      .find()
      .sort({ _id: 1 })
      .toArray(),
  );
  const media = await db.collection("media").findOne({ filename: "photo.png" });
  assert(media.category.equals(context.categories[0]._id));
  assert.deepEqual(
    await db.collection("mediacategories").findOne({ _id: media.category }),
    context.categories[0],
  );
}

export async function archiveExcludesAuth(context) {
  const { token, sourceName, baseUri, client, reader, manifest } = context;

  const dir = await mkdtemp(join(tmpdir(), "inspect-snapshot-test-"));
  const inspection = `snapshot_inspect_${token}`;
  try {
    const archive = join(dir, "archive.gz");
    await reader.download(
      manifest.artifacts.find(({ kind }) => kind === "database").key,
      archive,
    );
    await mongoTool("mongorestore", [
      "--uri",
      `${baseUri.replace(/\/$/, "")}/${inspection}?directConnection=true`,
      "--gzip",
      `--archive=${archive}`,
      `--nsInclude=${sourceName}.*`,
      `--nsFrom=${sourceName}.*`,
      `--nsTo=${inspection}.*`,
    ]);
    const names = (await client.db(inspection).listCollections().toArray())
      .map(({ name }) => name)
      .sort();
    assert.deepEqual(names, [...manifest.collections].sort());
    await assertMediaCategories(client.db(inspection), context);
    await assertMigrationHistory(client.db(inspection), context.source);
  } finally {
    await client.db(inspection).dropDatabase();
    await rm(dir, { recursive: true, force: true });
  }
}

export async function exportFailure(context) {
  const { env, reader, id } = context;

  await assert.rejects(
    publish(env, async () => {
      throw new Error("simulated export failure");
    }),
  );
  assert.equal((await reader.json("latest.json")).id, id);
}

export async function collectionChange(context) {
  const { env, source, reader, id } = context;

  const before = (await reader.list("snapshots/")).length;
  try {
    await assert.rejects(
      publish(env, async (command, args) => {
        await mongoTool(command, args);
        await source
          .collection("new-auth-collection")
          .insertOne({ credential: "must-never-export" });
      }),
      /collections changed/,
    );
    assert.equal((await reader.list("snapshots/")).length, before);
    assert.equal((await reader.json("latest.json")).id, id);
  } finally {
    await source.collection("new-auth-collection").drop();
  }
}

export async function missingMedia(context) {
  const { env, reader, id } = context;

  await assert.rejects(
    publish({ ...env, MEDIA_STORAGE_BUCKET: "does-not-exist" }),
  );
  assert.equal((await reader.json("latest.json")).id, id);
}

export async function corruptArtifact(context) {
  const { snapshotBucket, s3, targetEnv, target, id, manifest } = context;

  const artifact = manifest.artifacts.find(({ kind }) => kind === "media");
  const original = await s3.send(
    new GetObjectCommand({ Bucket: snapshotBucket, Key: artifact.key }),
  );
  const bytes = await original.Body.transformToByteArray();
  try {
    await s3.send(
      new PutObjectCommand({
        Bucket: snapshotBucket,
        Key: artifact.key,
        Body: "tampered",
      }),
    );
    await assert.rejects(restore(targetEnv, id), /Checksum mismatch/);
    assert.equal((await target.collection("pages").findOne()).title, "stale");
  } finally {
    await s3.send(
      new PutObjectCommand({
        Bucket: snapshotBucket,
        Key: artifact.key,
        Body: bytes,
      }),
    );
  }
}

export async function rejectProduction(context) {
  const { targetEnv, id } = context;

  await assert.rejects(
    restore({ ...targetEnv, FLY_APP_NAME: "production" }, id),
  );
}

async function assertCredentials(context) {
  for (const name of Object.keys(context.credentials)) {
    assert.deepEqual(
      await context.target.collection(name).find().toArray(),
      context.expectedCredentials[name],
    );
  }
}
async function assertRestoredContent(context) {
  const { source, target, page } = context;
  assert.deepEqual(
    await target.collection("pages").findOne({ _id: page._id }),
    await source.collection("pages").findOne({ _id: page._id }),
  );
  assert.equal(
    (await target.collection("_pages_versions").findOne()).parent.toHexString(),
    page._id.toHexString(),
  );
  assert.equal(await target.collection("brands").countDocuments(), 0);
  assert.equal(
    await target.collection("payload-locked-documents").countDocuments(),
    0,
  );
  await assertMigrationHistory(target, source);
  assert(
    (await target.collection("pages").indexes()).some(
      ({ key }) => key["title.en"] === 1,
    ),
  );
}
async function assertRestoredMedia(context) {
  const { s3, targetBucket } = context;
  const image = await s3.send(
    new GetObjectCommand({ Bucket: targetBucket, Key: "photo.png" }),
  );
  assert.equal(await image.Body.transformToString(), "image-bytes");
  assert.equal(image.ContentType, "image/png");
  assert.equal(image.Metadata.original, "true");
  const derivative = await s3.send(
    new GetObjectCommand({ Bucket: targetBucket, Key: "optimized/test.webp" }),
  );
  assert.equal(await derivative.Body.transformToString(), "optimized-bytes");
  assert.equal(derivative.ContentType, "image/webp");
  assert.equal(derivative.CacheControl, "public, max-age=86400, immutable");
  assert.equal(derivative.Metadata.sha256, "preserved-metadata");
  const stale = await s3.send(
    new GetObjectCommand({ Bucket: targetBucket, Key: "optimized/stale.webp" }),
  );
  assert.equal(await stale.Body.transformToString(), "retained");
  await assert.rejects(
    s3.send(new GetObjectCommand({ Bucket: targetBucket, Key: "stale.png" })),
  );
}
export async function restoreRecovery(context) {
  const { targetEnv, id } = context;
  await assert.rejects(
    restore(targetEnv, id, async (command, args) => {
      if (!args.includes("--dryRun"))
        throw new Error("simulated interrupted restore");
      return mongoTool(command, args);
    }),
  );
  await assertCredentials(context);
  assert.equal(
    await context.target.collection("mediacategories").countDocuments(),
    0,
  );
  assert.equal(await context.target.collection("media").countDocuments(), 0);
  await restore(targetEnv, id);
  await assertRestoredContent(context);
  await assertRestoredMedia(context);
  await assertMediaCategories(context.target, context);
  await assertCredentials(context);
}
export async function applyPendingMigration(context) {
  const {
    targetEnv,
    target,
    id,
    pendingMigration,
    editorialMigration,
    page,
    legacyPage,
    legacyFooter,
  } = context;
  const notifications = [];
  const server = createServer((request, response) => {
    void (async () => {
      notifications.push({
        authorization: request.headers.authorization,
        status: (
          await target.collection("pages").findOne({ _id: legacyPage._id })
        )?._status,
        migrations: await target
          .collection("payload-migrations")
          .countDocuments({ name: editorialMigration }),
      });
      response.writeHead(204).end();
    })().catch((error) => {
      notifications.push({ error });
      response.writeHead(500).end();
    });
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const options = {
    cwd: fileURLToPath(new URL("../../../../", import.meta.url)),
    env: {
      ...process.env,
      ...targetEnv,
      SNAPSHOT_ID: id,
      PAYLOAD_SECRET: "local-snapshot-test-secret",
      MEDIA_PUBLIC_BASE_URL:
        targetEnv.MEDIA_STORAGE_ENDPOINT + "/" + targetEnv.MEDIA_STORAGE_BUCKET,
      RESEND_API_KEY: "re_local_snapshot_test",
      NODE_ENV: "production",
      PNPM_CONFIG_ENGINE_STRICT: "false",
      PNPM_CONFIG_VERIFY_DEPS_BEFORE_RUN: "false",
      FRONTEND_CACHE_INVALIDATION_URL: `http://127.0.0.1:${server.address().port}/invalidate`,
      CMS_CACHE_INVALIDATION_SECRET: "snapshot-migration-secret",
    },
    timeout: 90000,
    maxBuffer: 4 * 1024 * 1024,
  };
  try {
    await promisify(execFile)(
      process.execPath,
      [fileURLToPath(new URL("./cli.mjs", import.meta.url)), "release"],
      options,
    );
    // A second CLI migration run must not create history or invalidate again.
    await promisify(execFile)(
      "pnpm",
      ["--filter", "@lapuertahostels/cms", "payload", "migrate"],
      options,
    );
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
  assert.deepEqual(notifications, [
    {
      authorization: "Bearer snapshot-migration-secret",
      status: "published",
      migrations: 1,
    },
  ]);
  assert.equal(
    (await target.collection("pages").findOne({ _id: page._id })).content[0]
      .rooms[0].cta.show,
    true,
  );
  assert.deepEqual(
    await target.collection("pages").findOne({ _id: legacyPage._id }),
    { ...legacyPage, _status: "published" },
  );
  assert.deepEqual(
    await target.collection("globals").findOne({ _id: legacyFooter._id }),
    { ...legacyFooter, _status: "published" },
  );
  const pageHistory = await target
    .collection("_pages_versions")
    .find({ parent: legacyPage._id })
    .toArray();
  assert.equal(pageHistory.length, 1);
  assert.equal(pageHistory[0].version._status, "published");
  assert.deepEqual(pageHistory[0].version.title, legacyPage.title);
  assert.equal(
    await target
      .collection("_footer_versions")
      .countDocuments({ "version._status": "published" }),
    1,
  );
  assert.equal(
    await target
      .collection("payload-migrations")
      .countDocuments({ name: pendingMigration }),
    1,
  );
  await assertMigrationHistory(target, context.source, [
    pendingMigration,
    editorialMigration,
  ]);
  await assertMediaCategories(target, context);
  await assertCredentials(context);
}

export async function concurrentMediaCapture(context) {
  const gate = coordination(context.source, context.sourceBucket);
  let attempts = 0;
  const id = await publish(context.env, async (command, args) => {
    await mongoTool(command, args);
    if (++attempts === 1) await gate.run("writer", async () => {});
  });
  assert.equal(attempts, 2);
  assert.equal((await context.reader.json("latest.json")).id, id);
}
