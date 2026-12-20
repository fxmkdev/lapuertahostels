import type { Db } from "mongodb";
import { readImageManifest } from "@lapuertahostels/payload-types";
import { getOriginalObjectKey } from "../collections/media/migrate-display-dimensions";
import { canRemoveDerivative } from "./maintenance";
import { listObjects } from "./copy";
import type { MediaStore } from "./storage";
import {
  checkMediaTarget,
  coordination,
  AmbiguousMutation,
} from "../../scripts/media-coordination.mjs";

const targets = {
  production: "lapuertahostels-media",
  staging: "lapuertahostels-media-staging",
  preview: "lapuertahostels-media-preview",
};
export function validateTarget(
  env: Record<string, string | undefined>,
  database: string,
) {
  const target = env.DEPLOYMENT_ENVIRONMENT as keyof typeof targets;
  if (
    !Object.hasOwn(targets, target) ||
    env.MEDIA_STORAGE_BUCKET !== targets[target] ||
    !database ||
    database !== env.MEDIA_CLEANUP_DATABASE ||
    !env.FLY_APP_NAME ||
    env.FLY_APP_NAME !== env.MEDIA_CLEANUP_APP ||
    !["https://t3.storage.dev", "https://fly.storage.tigris.dev"].includes(
      env.MEDIA_STORAGE_ENDPOINT ?? "",
    ) ||
    env.MEDIA_COORDINATION_VERSION !== "1" ||
    env.MEDIA_OBJECT_ACLS_ENABLED !== "true"
  )
    throw new Error("Media cleanup target or protocol mismatch");
}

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
type Inventory = Awaited<ReturnType<typeof inventory>>;
type State = Awaited<ReturnType<MediaStore["state"]>>;
type Item = { key: string; bytes: number };
type Options = {
  apply: boolean;
  retire: boolean;
  remove: boolean;
  limit: number;
  override: boolean;
};
export function classify(
  key: string,
  refs: Inventory,
  state: State,
  now: number,
) {
  if (refs.originals.has(key) || !generatedKey(key)) return "skipped";
  const value = state.tags.find((t) => t.Key === "retired-at")?.Value;
  if (refs.variants.has(key))
    return !state.isPublic || value !== undefined
      ? "would-restore"
      : "referenced";
  const date = new Date(value ?? "");
  if (
    state.isPublic ||
    !Number.isFinite(date.getTime()) ||
    date.toISOString() !== value ||
    date.getTime() > now
  )
    return "would-retire";
  return canRemoveDerivative(key, date, refs.variants, now)
    ? "would-delete"
    : "retained";
}
type Action = ReturnType<typeof classify>;
export function newSummary() {
  return {
    records: 0,
    overLimit: 0,
    objects: 0,
    references: 0,
    requests: 0,
    retired: 0,
    restored: 0,
    deleted: 0,
    wouldRetire: 0,
    wouldRestore: 0,
    wouldDelete: 0,
    retained: 0,
    skipped: 0,
    failed: 0,
    retiredBytes: 0,
    deletedBytes: 0,
    oldestDays: 0,
    savingsUsdPerMonth: 0,
  };
}
type Summary = ReturnType<typeof newSummary>;

async function settled<T, R>(items: T[], task: (item: T) => Promise<R>) {
  const results = await Promise.allSettled(items.map(task));
  for (const result of results)
    if (
      result.status === "rejected" &&
      result.reason instanceof AmbiguousMutation
    )
      throw result.reason;
  return results.map((result) => {
    if (result.status === "rejected") throw result.reason;
    return result.value;
  });
}
export async function reconcile(
  items: Item[],
  read: () => Promise<Inventory>,
  store: Pick<MediaStore, "state" | "retire" | "restore" | "remove">,
  batch: (work: () => Promise<void>) => Promise<void>,
  options: Options,
  summary: Summary,
  report: (entry: object) => Promise<void>,
  now = Date.now,
) {
  const refs = await read();
  summary.records = refs.records;
  summary.references = new Set([...refs.originals, ...refs.variants]).size;
  summary.objects = items.length;
  const present = new Set(items.map((i) => i.key));
  if (present.size !== items.length)
    throw new Error("Duplicate storage listing entry");
  for (const key of [...refs.variants, ...refs.originals])
    if (key.startsWith("optimized/") && !present.has(key))
      throw new Error("Incomplete derivative inventory");

  const candidates: (Item & { action: Action })[] = [];
  let eligible = 0;
  function record(
    item: Item,
    action: Action | "retired" | "restored" | "deleted",
    state?: State,
  ) {
    if (action === "referenced") return;
    if (action === "would-retire") summary.wouldRetire++;
    else if (action === "would-delete") summary.wouldDelete++;
    else if (action === "would-restore") summary.wouldRestore++;
    else summary[action]++;
    if (action === "retired") summary.retiredBytes += item.bytes;
    if (action === "deleted") summary.deletedBytes += item.bytes;
    if (action === "retained" || action === "would-delete") {
      const date = state?.tags.find((tag) => tag.Key === "retired-at")?.Value;
      if (date)
        summary.oldestDays = Math.max(
          summary.oldestDays,
          Math.floor((now() - Date.parse(date)) / 86400000),
        );
    }
    return { key: item.key, bytes: item.bytes, status: action };
  }
  for (let i = 0; i < items.length; i += 8) {
    const entries = await settled(items.slice(i, i + 8), async (item) => {
      if (!generatedKey(item.key) || refs.originals.has(item.key))
        return record(item, "skipped");
      eligible++;
      const state = await store.state(item.key);
      const action = classify(item.key, refs, state, now());
      if (
        options.apply &&
        (action === "would-restore" ||
          (action === "would-retire" && options.retire) ||
          (action === "would-delete" && options.remove))
      ) {
        candidates.push({ ...item, action });
        return;
      }
      return record(item, action, state);
    });
    for (const entry of entries) if (entry) await report(entry);
  }
  const destructive = candidates.filter(
    (c) => c.action !== "would-restore",
  ).length;
  summary.overLimit = Number(
    destructive * 100 > eligible * options.limit ||
      (!options.apply &&
        (summary.wouldRetire + summary.wouldDelete) * 100 >
          eligible * options.limit),
  );
  if (
    !Number.isFinite(options.limit) ||
    options.limit <= 0 ||
    options.limit > 100 ||
    (!options.override && destructive * 100 > eligible * options.limit)
  )
    throw new Error("Media cleanup safety threshold exceeded");
  for (let i = 0; i < candidates.length; i += 8) {
    const entries: object[] = [];
    await batch(async () => {
      const current = await read();
      await settled(candidates.slice(i, i + 8), async (item) => {
        const { key, action } = item;
        const state = await store.state(key);
        let result: ReturnType<typeof record>;
        if (classify(key, current, state, now()) !== action)
          result = record(item, "skipped");
        else if (action === "would-delete") {
          await store.remove(key);
          result = record(item, "deleted");
        } else if (action === "would-restore") {
          await store.restore(key, state.tags);
          result = record(item, "restored");
        } else {
          await store.retire(key, state.tags);
          result = record(item, "retired");
        }
        if (result) entries.push(result);
      });
    });
    for (const entry of entries) await report(entry);
  }
}

export async function cleanup(
  db: Db,
  store: MediaStore,
  apply: boolean,
  report: (entry: object) => Promise<void>,
  summary: Summary,
) {
  const env = process.env;
  validateTarget(env, db.databaseName);
  await checkMediaTarget(db, env);
  const options = {
    apply,
    retire: env.MEDIA_CLEANUP_RETIRE === "true",
    remove: env.MEDIA_CLEANUP_DELETE === "true",
    limit: Number(env.MEDIA_CLEANUP_LIMIT ?? 20),
    override:
      env.MEDIA_CLEANUP_OVERRIDE === "true" &&
      env.MEDIA_CLEANUP_MANUAL === "true",
  };
  if (apply && !options.retire && !options.remove)
    throw new Error("No cleanup mutations enabled");
  store.client.middlewareStack.add(
    (next) => async (args) => {
      summary.requests++;
      return next(args);
    },
    { step: "initialize" },
  );
  async function scan(batch: (work: () => Promise<void>) => Promise<void>) {
    const items: Item[] = [];
    for await (const obj of listObjects(
      store.client,
      store.bucket,
      "optimized/",
    )) {
      if (!obj.Key || obj.Size == null)
        throw new Error("Incomplete object listing");
      items.push({ key: obj.Key, bytes: obj.Size });
    }
    await reconcile(
      items,
      () => inventory(db),
      store,
      batch,
      options,
      summary,
      report,
    );
  }
  if (!apply)
    return scan(async () => {
      throw new Error("Unexpected dry-run mutation");
    });
  await coordination(db, store.bucket).run(
    "cleanup",
    ({ batch }: { batch: Parameters<typeof scan>[0] }) => scan(batch),
  );
}
