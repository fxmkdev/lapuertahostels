// @vitest-environment node
import { expect, test, vi } from "vitest";
import type { Db } from "mongodb";
import { classify, newSummary, reconcile, validateTarget } from "./cleanup";
import { createMediaStore } from "./storage";
import { listObjects } from "./copy";
import { generatedKey, inventory } from "./derivative-inventory";
const now = Date.parse("2026-12-19T07:23:00.000Z");
const cutoff = now - 14 * 86400000;
const key = `optimized/v1/${"f".repeat(64)}/50-50/natural-400x300.webp`;
function verifiedTags(Value: string | undefined) {
  return [
    { Key: "retired-at", Value },
    { Key: "media-private-since", Value },
  ];
}
const old = {
  isPublic: false,
  tags: verifiedTags(new Date(cutoff).toISOString()),
};
const live = { isPublic: true, tags: [] };
const refs = (...keys: string[]) => ({
  records: 1,
  variants: new Set(keys),
  originals: new Set(["original.jpg"]),
});
const item = { key, bytes: 1024 };
const options = {
  apply: true,
  retire: true,
  remove: true,
  limit: 100,
  override: false,
};
const mockStore = () => ({
  state: vi.fn(async () => old),
  remove: vi.fn(),
  restore: vi.fn(),
  retire: vi.fn(),
});
const batch = async (work: () => Promise<void>) => work();

test("only canonical, private, continuously retired objects can expire", () => {
  expect(classify(key, refs(), old, now - 1)).toBe("retained");
  expect(classify(key, refs(), old, now)).toBe("would-delete");
  expect(classify(key, refs(), { ...old, isPublic: true }, now)).toBe(
    "would-retire",
  );
  for (const Value of [
    "bad",
    "2020",
    new Date(now + 1).toISOString(),
    undefined,
  ])
    expect(
      classify(
        key,
        refs(),
        { isPublic: false, tags: verifiedTags(Value) },
        now,
      ),
    ).toBe("would-retire");
  expect(classify(key, refs(key), old, now)).toBe("would-restore");
  const protectedKeys = refs(key);
  protectedKeys.originals.add(key);
  expect(classify(key, protectedKeys, old, now)).toBe("skipped");
  for (const unknown of [
    "optimized/foo.webp",
    "original.jpg",
    key.replace("50-50", "50-101"),
    key.replace("natural", "unknown"),
    key + "/../other",
    key.replace("/v1/", "/v2/"),
  ])
    expect(generatedKey(unknown)).toBe(false);
});
test("legacy, partial and mismatched clocks cannot authorize deletion", async () => {
  for (const tags of [
    [old.tags[0]],
    [old.tags[1]],
    [old.tags[0], { ...old.tags[1], Value: new Date(now).toISOString() }],
  ]) {
    const state = { isPublic: false, tags };
    expect(classify(key, refs(), state, now)).toBe("would-retire");
    expect(classify(key, refs(key), { isPublic: true, tags }, now)).toBe(
      "would-restore",
    );
    const store = mockStore();
    store.state.mockResolvedValue(state);
    await reconcile(
      [item],
      async () => refs(),
      store,
      batch,
      { ...options, retire: false },
      newSummary(),
      vi.fn(),
      () => now,
    );
    expect(store.remove).not.toHaveBeenCalled();
    expect(store.retire).not.toHaveBeenCalled();
  }
});

test("dry run has no side effects, including lock acquisition", async () => {
  const store = mockStore(),
    guard = vi.fn(),
    summary = newSummary();
  await reconcile(
    [item],
    async () => refs(),
    store,
    guard,
    { ...options, apply: false },
    summary,
    vi.fn(),
    () => now,
  );
  expect(summary.wouldDelete).toBe(1);
  expect(guard).not.toHaveBeenCalled();
  expect(store.remove).not.toHaveBeenCalled();
});
test("changing references or retirement state while waiting never deletes a reused object", async () => {
  for (const change of ["references", "tag"]) {
    const store = mockStore();
    const read = vi
      .fn()
      .mockResolvedValueOnce(refs())
      .mockResolvedValue(change === "references" ? refs(key) : refs());
    if (change === "tag")
      store.state.mockResolvedValueOnce(old).mockResolvedValue(live);
    await reconcile(
      [item],
      read,
      store,
      batch,
      options,
      newSummary(),
      vi.fn(),
      () => now,
    );
    expect(read).toHaveBeenCalledTimes(2);
    expect(store.remove).not.toHaveBeenCalled();
    expect(store.retire).not.toHaveBeenCalled();
  }
});
test("blocked applies report all projected actions without counting completed mutations", async () => {
  const removeKey = key.replace("400x", "200x");
  const restoreKey = key.replace("400x", "800x");
  const store = mockStore();
  store.state.mockResolvedValueOnce(live);
  const summary = newSummary();
  const guard = vi.fn();
  await expect(
    reconcile(
      [item, { ...item, key: removeKey }, { ...item, key: restoreKey }],
      async () => refs(restoreKey),
      store,
      guard,
      { ...options, limit: 20 },
      summary,
      vi.fn(),
      () => now,
    ),
  ).rejects.toThrow("threshold");
  expect(summary).toMatchObject({
    overLimit: 1,
    wouldRetire: 1,
    wouldDelete: 1,
    wouldRestore: 1,
    retired: 0,
    deleted: 0,
    restored: 0,
    retiredBytes: 0,
    deletedBytes: 0,
  });
  expect(guard).not.toHaveBeenCalled();
});

test("threshold is checked before any writes and deletion can be independently disabled", async () => {
  const store = mockStore();
  const run = (changes: Partial<typeof options>) =>
    reconcile(
      [item],
      async () => refs(),
      store,
      batch,
      { ...options, limit: 20, ...changes },
      newSummary(),
      vi.fn(),
      () => now,
    );
  await expect(run({})).rejects.toThrow("threshold");
  await run({ remove: false });
  expect(store.remove).not.toHaveBeenCalled();
  await run({ override: true });
  expect(store.remove).toHaveBeenCalledExactlyOnceWith(key);
});
test("deletes in guarded groups of eight and waits for all outstanding operations on failure", async () => {
  const store = mockStore();
  const items = Array.from({ length: 17 }, (_, i) => ({
    ...item,
    key: key.replace("400x", `${i + 1}x`),
  }));
  const guard = vi.fn(async (work: () => Promise<void>, _keys: string[]) =>
    work(),
  );
  await reconcile(
    items,
    async () => refs(),
    store,
    guard,
    options,
    newSummary(),
    vi.fn(),
    () => now,
  );
  expect(guard).toHaveBeenCalledTimes(3);
  expect(guard.mock.calls.map(([, keys]) => keys.length)).toEqual([8, 8, 1]);
  expect(guard.mock.calls.flatMap(([, keys]) => keys).sort()).toEqual(
    items.map(({ key }) => key).sort(),
  );
  let completed = false;
  const failures = newSummary();
  store.remove
    .mockRejectedValueOnce(new Error("interrupted"))
    .mockRejectedValueOnce(new Error("second failure"))
    .mockImplementationOnce(async () => {
      await new Promise((r) => setTimeout(r, 10));
      completed = true;
    });
  await expect(
    reconcile(
      items,
      async () => refs(),
      store,
      batch,
      options,
      failures,
      vi.fn(),
      () => now,
    ),
  ).rejects.toThrow("interrupted");
  expect(failures.failed).toBe(2);
  expect(failures.deleted).toBe(6);
  expect(completed).toBe(true);
});
test("empty or invalid Mongo inventories and incomplete storage listings fail closed", async () => {
  const db = (docs: object[]) =>
    ({
      collection: () => ({
        find: () => ({ sort: () => ({ batchSize: () => docs }) }),
      }),
    }) as unknown as Db;
  await expect(inventory(db([]))).rejects.toThrow("Empty");
  await expect(
    inventory(db([{ filename: "x", imageVariants: { variants: [] } }])),
  ).rejects.toThrow("manifest");
  const result = await inventory(
    db([
      {
        filename: "photo.png",
        prefix: "optimized/legacy",
        sizes: { thumbnail: { filename: "tn.png" } },
      },
    ]),
  );
  expect([...result.originals]).toEqual([
    "optimized/legacy/photo.png",
    "optimized/legacy/tn.png",
  ]);
  const listing = listObjects(
    { send: async () => ({ IsTruncated: true }) } as never,
    "bucket",
  );
  await expect(listing.next()).rejects.toThrow("Incomplete");
});
test("environment checks reject accidental production and E2E cross-targeting", () => {
  const env = {
    DEPLOYMENT_ENVIRONMENT: "staging",
    MEDIA_STORAGE_BUCKET: "lapuertahostels-media-staging",
    MEDIA_CLEANUP_DATABASE: "stage",
    FLY_APP_NAME: "staging",
    MEDIA_CLEANUP_APP: "staging",
    MEDIA_COORDINATION_VERSION: "1",
    MEDIA_OBJECT_ACLS_ENABLED: "true",
    MEDIA_STORAGE_ENDPOINT: "https://t3.storage.dev",
  };
  validateTarget(env, "stage");
  for (const field of Object.keys(env))
    expect(() => validateTarget({ ...env, [field]: "e2e" }, "stage")).toThrow();
  expect(() => validateTarget(env, "other")).toThrow();
});
test("ACL verification precedes retirement and unrelated tags survive retirement and reactivation", async () => {
  const store = createMediaStore({
    region: "auto",
    endpoint: "https://example.invalid",
    bucket: "test",
    accessKeyId: "x",
    secretAccessKey: "x",
    publicBaseUrl: "https://example.invalid",
  });
  const owner = {
    Owner: { ID: "a" },
    Grants: [
      {
        Grantee: { Type: "CanonicalUser", ID: "a" },
        Permission: "FULL_CONTROL",
      },
      {
        Grantee: { Type: "Group", URI: "https://groups.tigris.dev/org/admins" },
        Permission: "FULL_CONTROL",
      },
    ],
  };
  const other = { Key: "retain-me", Value: "true" };
  const send = vi
    .fn()
    .mockResolvedValueOnce({})
    .mockResolvedValueOnce(owner)
    .mockResolvedValueOnce({});
  store.client.send = send;
  await store.retire(key, [other]);
  expect(send.mock.calls[0][0].input.ACL).toBe("private");
  expect(send.mock.calls[2][0].input.Tagging.TagSet).toEqual([
    other,
    { Key: "retired-at", Value: expect.any(String) },
    {
      Key: "media-private-since",
      Value: send.mock.calls[2][0].input.Tagging.TagSet[1].Value,
    },
  ]);
  send
    .mockResolvedValueOnce({})
    .mockResolvedValueOnce({})
    .mockResolvedValueOnce({
      ...owner,
      Grants: [
        ...owner.Grants,
        {
          Grantee: {
            Type: "Group",
            URI: "http://acs.amazonaws.com/groups/global/AllUsers",
          },
          Permission: "READ",
        },
      ],
    });
  await store.restore(key, [other, ...old.tags]);
  expect(send.mock.calls[3][0].input.Tagging.TagSet).toEqual([other]);
  expect(send.mock.calls[4][0].input.ACL).toBe("public-read");
  send.mockResolvedValueOnce({}).mockResolvedValueOnce({ Grants: [] });
  await expect(store.retire(key, [])).rejects.toThrow("permissions");
  expect(send).toHaveBeenCalledTimes(8);
  for (const [URI, Permission] of [
    ["https://groups.tigris.dev/org/admins", "READ"],
    ["https://groups.tigris.dev/org/unknown", "FULL_CONTROL"],
    ["http://acs.amazonaws.com/groups/global/AllUsers", "FULL_CONTROL"],
  ]) {
    send.mockResolvedValueOnce({ TagSet: [] }).mockResolvedValueOnce({
      ...owner,
      Grants: [
        ...owner.Grants,
        { Grantee: { Type: "Group", URI }, Permission },
      ],
    });
    await expect(store.state(key)).rejects.toThrow(
      "Unexpected object permissions",
    );
  }
  store.client.destroy();
});

test("retire, retry, reuse and retire again start a fresh 14-day clock", async () => {
  const store = mockStore();
  let state = live as typeof old;
  let clock = now;
  store.state.mockImplementation(async () => state);
  store.retire.mockImplementation(async () => {
    state = {
      isPublic: false,
      tags: verifiedTags(new Date(clock).toISOString()),
    };
  });
  store.restore.mockImplementation(async () => {
    state = live;
  });
  const run = (referenced = false) =>
    reconcile(
      [item],
      async () => (referenced ? refs(key) : refs()),
      store,
      batch,
      options,
      newSummary(),
      vi.fn(),
      () => clock,
    );
  await run();
  await run();
  expect(store.retire).toHaveBeenCalledTimes(1);
  clock += 13 * 86400000;
  await run(true);
  expect(store.restore).toHaveBeenCalledTimes(1);
  await run();
  clock += 86400000;
  await run();
  expect(store.remove).not.toHaveBeenCalled();
  clock += 13 * 86400000;
  await run();
  expect(store.remove).toHaveBeenCalledOnce();
});

test("a writer committing across listing pages cannot invalidate the scan or lose its reused derivative", async () => {
  const store = mockStore();
  let current = refs();
  async function* listing() {
    yield item;
    // The writer uploaded a second key behind the cursor, then committed both.
    current = refs(key, key.replace("400x", "200x"));
  }
  const summary = newSummary();
  await reconcile(
    listing(),
    async () => current,
    store,
    batch,
    options,
    summary,
    vi.fn(),
    () => now,
  );
  expect(summary.skipped).toBe(1);
  expect(store.remove).not.toHaveBeenCalled();
  await expect(
    reconcile(
      [item],
      async () => current,
      store,
      batch,
      options,
      newSummary(),
      vi.fn(),
      () => now,
    ),
  ).rejects.toThrow("Incomplete derivative inventory");
});
