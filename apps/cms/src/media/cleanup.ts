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
  const verified = state.tags.find(
    (t) => t.Key === "media-private-since",
  )?.Value;
  if (refs.variants.has(key))
    return !state.isPublic || value !== undefined || verified !== undefined
      ? "would-restore"
      : "referenced";
  const date = new Date(value ?? "");
  if (
    state.isPublic ||
    verified !== value ||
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

type Store = Pick<MediaStore, "state" | "retire" | "restore" | "remove">;
type Candidate = Item & {
  action: "would-delete" | "would-restore" | "would-retire";
};
type Batch = (work: () => Promise<void>, keys: string[]) => Promise<void>;
const batchSize = 8;
function recorder(summary: Summary, now: () => number) {
  return function record(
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
  };
}

function checkThreshold(
  candidates: Candidate[],
  eligible: number,
  options: Options,
  summary: Summary,
) {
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
}

async function plan(
  items: Item[],
  refs: Inventory,
  store: Store,
  options: Options,
  summary: Summary,
  report: (entry: object) => Promise<void>,
  now: () => number,
) {
  summary.records = refs.records;
  summary.references = new Set([...refs.originals, ...refs.variants]).size;
  summary.objects = items.length;
  const present = new Set(items.map((i) => i.key));
  if (present.size !== items.length)
    throw new Error("Duplicate storage listing entry");
  for (const key of [...refs.variants, ...refs.originals])
    if (key.startsWith("optimized/") && !present.has(key))
      throw new Error("Incomplete derivative inventory");

  const record = recorder(summary, now);
  const candidates: Candidate[] = [];
  let eligible = 0;
  for (let i = 0; i < items.length; i += batchSize) {
    const entries = await settled(
      items.slice(i, i + batchSize),
      async (item) => {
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
      },
    );
    for (const entry of entries) if (entry) await report(entry);
  }

  checkThreshold(candidates, eligible, options, summary);
  return candidates;
}

async function applyCandidate(
  item: Candidate,
  current: Inventory,
  store: Store,
  record: ReturnType<typeof recorder>,
  now: () => number,
) {
  const { key, action } = item;
  const state = await store.state(key);
  if (classify(key, current, state, now()) !== action)
    return record(item, "skipped");
  switch (action) {
    case "would-delete":
      await store.remove(key);
      return record(item, "deleted");
    case "would-restore":
      await store.restore(key, state.tags);
      return record(item, "restored");
    case "would-retire":
      await store.retire(key, state.tags);
      return record(item, "retired");
  }
}

export async function reconcile(
  items: Item[],
  read: () => Promise<Inventory>,
  store: Store,
  batch: Batch,
  options: Options,
  summary: Summary,
  report: (entry: object) => Promise<void>,
  now = Date.now,
) {
  const candidates = await plan(
    items,
    await read(),
    store,
    options,
    summary,
    report,
    now,
  );
  const record = recorder(summary, now);
  for (let i = 0; i < candidates.length; i += batchSize) {
    const group = candidates.slice(i, i + batchSize);
    const entries: object[] = [];
    await batch(
      async () => {
        const current = await read();
        await settled(group, async (item) => {
          try {
            const result = await applyCandidate(
              item,
              current,
              store,
              record,
              now,
            );
            if (result) entries.push(result);
          } catch (error) {
            summary.failed++;
            throw error;
          }
        });
      },
      group.map(({ key }) => key),
    );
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
  async function scan(batch: Batch) {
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
