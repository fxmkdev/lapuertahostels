import assert from "node:assert/strict";
import { preflight, publish, restore } from "./snapshot.mjs";
import { storage } from "./storage.mjs";

export async function assertMigrationHistory(
  db,
  source,
  pendingMigrations = [],
) {
  assert.deepEqual(
    await db
      .collection("payload-migrations")
      .find(
        pendingMigrations.length ? { name: { $nin: pendingMigrations } } : {},
      )
      .sort({ _id: 1 })
      .toArray(),
    await source
      .collection("payload-migrations")
      .find()
      .sort({ _id: 1 })
      .toArray(),
  );
}

export async function incompatiblePublication(context) {
  const { env, source, reader, id } = context;
  const before = await reader.list("");
  const { insertedId } = await source
    .collection("payload-migrations")
    .insertOne({
      name: "20200101_000000_unknown",
      batch: 4,
    });
  let exported = false;
  try {
    await assert.rejects(
      publish(env, async () => {
        exported = true;
        throw new Error("Unexpected export");
      }),
      /Production migrations are incompatible.*20200101_000000_unknown/,
    );
    assert.equal(exported, false);
    assert.deepEqual(await reader.list(""), before);
    assert.equal((await reader.json("latest.json")).id, id);
  } finally {
    await source
      .collection("payload-migrations")
      .deleteOne({ _id: insertedId });
  }
}

async function targetState({ target, targetEnv }) {
  const media = storage(targetEnv, "MEDIA_STORAGE");
  try {
    const names = (await target.listCollections().toArray())
      .map(({ name }) => name)
      .sort();
    const collections = await Promise.all(
      names.map(async (name) => [
        name,
        await target.collection(name).find().sort({ _id: 1 }).toArray(),
      ]),
    );
    return { collections, media: await media.list("") };
  } finally {
    media.close();
  }
}

export async function incompatibleMigration(context) {
  const { targetEnv, reader, id, manifest } = context;
  const before = await targetState(context);
  let restored = false;
  try {
    for (const name of ["20200101_000000_unknown", "20990101_000000_future"]) {
      await reader.putJson(`snapshots/${id}/manifest.json`, {
        ...manifest,
        migrations: [...manifest.migrations, name],
      });
      await assert.rejects(preflight(targetEnv, id), /incompatible/);
      assert.deepEqual(await targetState(context), before);
      await assert.rejects(
        restore(targetEnv, id, async () => {
          restored = true;
          throw new Error("Unexpected restore");
        }),
        /incompatible/,
      );
      assert.equal(restored, false);
      assert.deepEqual(await targetState(context), before);
    }
  } finally {
    await reader.putJson(`snapshots/${id}/manifest.json`, manifest);
  }
  await assert.rejects(restore(targetEnv, "missing-snapshot"));
  assert.deepEqual(await targetState(context), before);
}
