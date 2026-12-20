// One atomic admission document per database and bucket. Never use a TTL:
// an expired heartbeat cannot fence an outstanding object-store request.
import { randomUUID } from "node:crypto";
import { setTimeout as sleep } from "node:timers/promises";
import { MongoClient } from "mongodb";

// A timeout on a mutating request is not proof that Tigris cancelled it.
export class AmbiguousMutation extends Error {}

// Databases on separate clusters can have the same name. Only the CMS
// deployment may bind its database to a bucket, never a cleanup worker.
export async function bindMediaTarget(db, env) {
  if (!env.DEPLOYMENT_ENVIRONMENT || env.MEDIA_COORDINATION_VERSION !== "1")
    return;
  const target = {
    _id: "deployment",
    environment: env.DEPLOYMENT_ENVIRONMENT,
    bucket: env.MEDIA_STORAGE_BUCKET,
  };
  await db
    .collection("media-maintenance")
    .updateOne(
      target,
      { $setOnInsert: target },
      { upsert: true, writeConcern: { w: "majority" } },
    );
}
export async function checkMediaTarget(db, env) {
  const target = await db
    .collection("media-maintenance")
    .findOne({ _id: "deployment" }, { readPreference: "primary" });
  if (
    !target ||
    target.bucket !== env.MEDIA_STORAGE_BUCKET ||
    target.environment !== env.DEPLOYMENT_ENVIRONMENT
  )
    throw new Error("Missing or conflicting CMS deployment binding");
}
export function coordination(db, bucket) {
  if (!bucket) throw new Error("Missing media bucket");
  const collection = db.collection("media-maintenance", {
    writeConcern: { w: "majority" },
    readPreference: "primary",
  });
  const scope = { _id: bucket };
  const absent = { $exists: false };
  async function change(filter, update) {
    const result = await collection.updateOne({ ...scope, ...filter }, update);
    return result.matchedCount === 1;
  }
  async function waitUntil(test, timeout) {
    const deadline = Date.now() + timeout;
    do {
      if (await test()) return;
      await sleep(100);
    } while (Date.now() < deadline);
    throw new Error("Media coordination busy or interrupted");
  }
  async function claim(kind) {
    await collection.updateOne(
      scope,
      { $setOnInsert: { revision: 0 } },
      { upsert: true },
    );
    const id = randomUUID();
    const writer = kind === "writer";
    const path = writer ? `writers.${id}` : "job";
    const mine = { [path + ".id"]: id };
    const record = {
      id,
      kind,
      machine: process.env.FLY_MACHINE_ID ?? "local",
      pid: process.pid,
      heartbeat: new Date(),
    };
    const exclusive = kind === "restore" || kind === "copy";
    const admitted = await change(
      writer
        ? { "job.exclusive": absent, restoreIncomplete: absent }
        : {
            job: absent,
            ...(exclusive && { writers: absent }),
            ...(!["bind", "restore"].includes(kind) && {
              restoreIncomplete: absent,
            }),
          },
      {
        $set: {
          [path]: { ...record, ...(exclusive && { exclusive: true }) },
          ...(kind === "restore" && { restoreIncomplete: true }),
        },
        ...(writer && { $inc: { revision: 1 } }),
      },
    );
    if (!admitted) throw new Error("Media maintenance already in progress");
    let lost = false;
    let uncertain = false;
    const timer = setInterval(async () => {
      try {
        if (
          !(await change(mine, {
            $currentDate: { [path + ".heartbeat"]: true },
          }))
        )
          lost = true;
      } catch {
        lost = true;
      }
    }, 15000);
    timer.unref();
    async function release(completed = false) {
      clearInterval(timer);
      if (uncertain) return;
      // Remove the empty writer map in the same atomic update.
      const update = writer
        ? [
            { $unset: path },
            {
              $set: {
                writers: {
                  $cond: [{ $eq: ["$writers", {}] }, "$$REMOVE", "$writers"],
                },
              },
            },
          ]
        : {
            $unset: {
              job: "",
              ...(kind === "restore" && completed && { restoreIncomplete: "" }),
            },
          };
      if (!(await change(mine, update)))
        throw new Error("Lost media ownership");
    }
    if (writer) {
      try {
        // Register intent before waiting so cleanup cannot start another batch.
        await waitUntil(
          () => collection.findOne({ ...scope, ...mine, "job.batch": absent }),
          10000,
        );
      } catch (error) {
        await release();
        throw error;
      }
    }
    async function batch(work, keys = []) {
      if (keys.length > 8) throw new Error("Oversized cleanup batch");
      if (kind !== "cleanup" || lost) throw new Error("Invalid cleanup owner");
      await waitUntil(
        () =>
          change(
            { ...mine, writers: absent, "job.batch": absent },
            // Persist the possible mutation set before issuing any storage
            // requests. It survives a crash and never enters the public report.
            { $set: { "job.batch": { keys } } },
          ),
        120000,
      );
      try {
        return await work();
      } catch (error) {
        uncertain = error instanceof AmbiguousMutation;
        throw error;
      } finally {
        if (
          !uncertain &&
          !(await change(mine, { $unset: { "job.batch": "" } }))
        )
          throw new Error("Lost batch ownership");
      }
    }
    return { release, batch, stopHeartbeat: () => clearInterval(timer) };
  }
  async function run(kind, work) {
    const owner = await claim(kind);
    let completed = false;
    try {
      const result = await work(owner);
      completed = true;
      return result;
    } finally {
      await owner.release(completed);
    }
  }
  async function revision() {
    const row = await collection.findOne({ ...scope, writers: absent });
    return row?.revision;
  }
  return { claim, run, revision };
}

export async function withMediaJob(env, kind, work) {
  if (!env.DATABASE_URI) throw new Error("Missing maintenance database");
  const client = new MongoClient(env.DATABASE_URI);
  try {
    const db = client.db();
    return await coordination(db, env.MEDIA_STORAGE_BUCKET).run(kind, () =>
      work(db),
    );
  } finally {
    await client.close();
  }
}
