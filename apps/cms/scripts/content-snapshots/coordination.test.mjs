import assert from "node:assert/strict";
import { test } from "node:test";
import { randomUUID } from "node:crypto";
import { setTimeout as wait } from "node:timers/promises";
import { MongoClient } from "mongodb";
import {
  coordination,
  bindMediaTarget,
  checkMediaTarget,
} from "../media-coordination.mjs";

const uri = process.env.SNAPSHOT_TEST_MONGODB_URI;
test(
  "atomic admission, priority, stale owners and job exclusion across Mongo clients",
  { skip: !uri, timeout: 15000 },
  async () => {
    assert(/^mongodb:\/\/(127\.0\.0\.1|localhost):\d+\/?$/.test(uri));
    const a = new MongoClient(uri, { directConnection: true }),
      b = new MongoClient(uri, { directConnection: true });
    const db = a.db("cleanup_" + randomUUID().replaceAll("-", ""));
    try {
      const target = {
        MEDIA_COORDINATION_VERSION: "1",
        DEPLOYMENT_ENVIRONMENT: "staging",
        MEDIA_STORAGE_BUCKET: "media",
      };
      await assert.rejects(checkMediaTarget(db, target));
      await bindMediaTarget(db, target);
      await checkMediaTarget(db, target);
      await assert.rejects(
        bindMediaTarget(db, { ...target, DEPLOYMENT_ENVIRONMENT: "preview" }),
      );
      await assert.rejects(
        checkMediaTarget(db, { ...target, MEDIA_STORAGE_BUCKET: "wrong" }),
      );
      const collection = db.collection("media-maintenance");
      const worker = coordination(db, "media"),
        editor = coordination(b.db(db.databaseName), "media");
      const owner = await worker.claim("cleanup");
      await assert.rejects(editor.claim("cleanup"));
      await assert.rejects(editor.claim("backfill"));
      await assert.rejects(editor.claim("restore"));
      await assert.rejects(
        owner.batch(async () => {}, Array(9).fill("key")),
        /Oversized/,
      );
      const events = [];
      let pending;
      await owner.batch(async () => {
        pending = editor.claim("writer").then((writer) => {
          events.push("writer");
          return writer;
        });
        while (!(await collection.findOne({ writers: { $exists: true } })))
          await wait(5);
        assert.deepEqual(events, []);
      });
      const next = owner.batch(async () => events.push("cleanup"));
      const active = await pending;
      const parallel = await editor.claim("writer");
      await active.release();
      assert.equal(await worker.revision(), undefined);
      await parallel.release();
      await next;
      assert.deepEqual(events, ["writer", "cleanup"]);
      assert.equal(await worker.revision(), 2);
      assert.equal(
        (await collection.findOne({ _id: "media" })).job.batch,
        undefined,
      );
      await owner.release();
      const restore = await editor.claim("restore");
      await assert.rejects(worker.claim("writer"));
      await assert.rejects(owner.release());
      await collection.updateOne(
        { _id: "media" },
        { $set: { "job.heartbeat": new Date(0) } },
      );
      await assert.rejects(worker.claim("cleanup"));
      await restore.release();
      await assert.rejects(worker.claim("cleanup"));
      await assert.rejects(editor.claim("writer"));
      await editor.run("restore", async () => {});

      await worker.run("publish", async () => {
        await assert.rejects(editor.claim("cleanup"));
      });
    } finally {
      await db.dropDatabase();
      await a.close();
      await b.close();
    }
  },
);
test(
  "an ambiguous delete fences new writers and competing cleanup until reconciliation",
  { skip: !uri },
  async () => {
    assert(/^mongodb:\/\/(127\.0\.0\.1|localhost):\d+\/?$/.test(uri));
    const client = new MongoClient(uri, { directConnection: true });
    const db = client.db("cleanup_" + randomUUID().replaceAll("-", ""));
    try {
      const { AmbiguousMutation } = await import("../media-coordination.mjs");
      const gate = coordination(db, "bucket");
      await assert.rejects(
        gate.run("cleanup", (owner) =>
          owner.batch(async () => {
            throw new AmbiguousMutation("timeout");
          }, ["optimized/a", "optimized/b"]),
        ),
      );
      assert.deepEqual(
        (await db.collection("media-maintenance").findOne({})).job.batch.keys,
        ["optimized/a", "optimized/b"],
      );
      await assert.rejects(gate.claim("cleanup"));
    } finally {
      await db.dropDatabase();
      await client.close();
    }
  },
);
