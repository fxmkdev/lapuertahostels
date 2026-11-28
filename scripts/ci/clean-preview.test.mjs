import { test } from "node:test";
import assert from "node:assert/strict";
import {
  app,
  associationRoutes,
  env,
  pr,
  repoPath,
  runCleanup,
} from "./test-helpers/preview.mjs";

test("network failure skips PR cleanup while retaining age-based deletion", async () => {
  const routes = {
    [`${repoPath}/deployments`]: new Error("network unavailable"),
  };
  const { commands, warnings, result } = await runCleanup(
    [
      app("site-preview-new", 7),
      app("site-preview-undated", null),
      app("site-preview-old", 31),
    ],
    routes,
  );
  assert.deepEqual([...result.keys()], ["site-preview-old"]);
  assert.ok(warnings.length);
  assert.deepEqual(commands.at(-1).args, [
    "apps",
    "destroy",
    "--yes",
    "site-preview-old",
  ]);
});

test("combines PR and retention candidates, deleting each app exactly once with reasons", async () => {
  const id = "site-preview-closed";
  const oldClosed = "site-preview-old-closed";
  const raw = [
    app(id),
    app(oldClosed, 40),
    app("cms-preview-old", 31),
    app("cms-preview-recent", 7),
  ];
  const { commands, logs, result } = await runCleanup(
    raw,
    associationRoutes([id, oldClosed], [pr(42)]),
  );
  const deleted = commands
    .filter(({ args }) => args[1] === "destroy")
    .map(({ args }) => args.at(-1));
  assert.deepEqual(deleted, ["cms-preview-old", id, oldClosed]);
  assert.equal(new Set(deleted).size, result.size);
  assert.deepEqual(logs, [
    "Deleting cms-preview-old: last release over 30 days ago",
    `Deleting ${id}: closed PR #42`,
    `Deleting ${oldClosed}: last release over 30 days ago`,
    "Deleted 3 preview app(s)",
  ]);
});

test("open PR previews survive through 30 days and expire only beyond it", async () => {
  const ids = [
    "site-preview-new",
    "site-preview-week-old",
    "site-preview-boundary",
    "site-preview-expired",
  ];
  const { commands, warnings, result } = await runCleanup(
    ids.map((id, i) => app(id, [0, 7, 30, 30.001][i])),
    associationRoutes(ids, [pr(42, "open")]),
  );
  assert.deepEqual([...result], [[ids[3], ["last release over 30 days ago"]]]);
  assert.equal(commands.filter(({ args }) => args[1] === "destroy").length, 1);
  assert.deepEqual(warnings, []);
});

test("cleanup retains more than six recent previews belonging to an open PR", async () => {
  const ids = Array.from(
    { length: 16 },
    (_, i) => `${i % 2 ? "cms" : "site"}-preview-${i}`,
  );
  const routes = associationRoutes(ids, [pr(42, "open")]);
  routes[`${repoPath}/deployments`] = (url) =>
    ids.flatMap((id, i) =>
      id.startsWith(
        url.searchParams.get("environment") === "preview-frontend"
          ? "site-"
          : "cms-",
      )
        ? [{ id: i + 1, ref: "feature" }]
        : [],
    );
  const { commands, warnings, result } = await runCleanup(
    ids.map((id, i) => app(id, i)),
    routes,
  );
  assert.equal(result.size, 0);
  assert.equal(commands.length, 1);
  assert.deepEqual(warnings, []);
});

for (const [description, prs] of [
  ["closed", [pr(42)]],
  ["open", [pr(42, "open")]],
  ["reused with an open PR", [pr(41), pr(42, "open")]],
  ["unknown", []],
]) {
  test(`undated previews are deleted only with confirmed closure: ${description}`, async () => {
    const id = "site-preview-undated";
    const { commands, warnings, result } = await runCleanup(
      [app(id, null)],
      associationRoutes([id], prs),
    );
    const shouldDelete = description === "closed";
    assert.deepEqual(
      [...result],
      shouldDelete ? [[id, ["closed PR #42"]]] : [],
    );
    assert.equal(
      commands.filter(({ args }) => args[1] === "destroy").length,
      shouldDelete ? 1 : 0,
    );
    assert.deepEqual(warnings, []);
  });
}

test("no apps makes no GitHub or destroy requests", async () => {
  const { result, calls, commands } = await runCleanup([]);
  assert.equal(result.size, 0);
  assert.equal(calls.length, 0);
  assert.equal(commands.length, 1);
});

test("Fly discovery and deletion failures propagate", async () => {
  await assert.rejects(
    runCleanup(
      [],
      {},
      {
        run: () => {
          throw new Error("Fly discovery failed");
        },
      },
    ),
    /Fly discovery failed/,
  );
  await assert.rejects(
    runCleanup(
      [],
      {},
      {
        run: (_, args) => {
          if (args[1] === "list")
            return JSON.stringify([app("site-preview-old", 31)]);
          throw new Error("Fly destruction failed");
        },
      },
    ),
    /Fly destruction failed/,
  );
});

test("missing GitHub credentials or repository skips only PR-based cleanup", async () => {
  for (const overrides of [{ GITHUB_TOKEN: "" }, { GITHUB_REPOSITORY: "" }]) {
    const { result, warnings, calls } = await runCleanup(
      [app("site-preview-new", 7), app("site-preview-old", 31)],
      {},
      { env: { ...env, ...overrides } },
    );
    assert.deepEqual([...result.keys()], ["site-preview-old"]);
    assert.ok(warnings.length);
    assert.equal(calls.length, 0);
  }
});

test("retention-only cleanup does not require GitHub lookup", async () => {
  const { result, calls, commands } = await runCleanup([
    ...Array.from({ length: 8 }, (_, i) => app(`site-preview-${i}`, i + 31)),
  ]);
  assert.equal(result.size, 8);
  assert.equal(calls.length, 0);
  assert.equal(commands.filter(({ args }) => args[1] === "destroy").length, 8);
});
