import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { test } from "node:test";
import { availableMigrations } from "./artifacts.mjs";
import { assertMigrationsCompatible, validateManifest } from "./policy.mjs";
import { retiredMigrations } from "./retired-migrations.mjs";

function manifest(migrations) {
  return {
    formatVersion: 1,
    id: "history",
    sourceDatabase: "source",
    createdAt: "2026-11-28T00:00:00.000Z",
    collections: ["pages", "payload-migrations"],
    migrations,
    artifacts: [
      {
        kind: "database",
        key: "snapshots/history/database.archive.gz",
        size: 1,
        sha256: "a".repeat(64),
      },
    ],
  };
}

test("retired catalog contains only the reviewed historical registrations", () => {
  assert.deepEqual([...retiredMigrations].sort(), [
    "20241118_165700_migration",
    "20241118_173327_migration",
    "20241119_204317_migration",
    "20241207_173838_migrate_media_alt_to_texts",
    "20241229_110109_rename_pages_collection",
    "20250412_113904_inline_banner_texts",
    "20250412_233818_inline_all_texts",
    "20250412_233818_inline_page_title",
    "20250420_151225_recreate_pages_indexes",
    "20250420_170045_pathname_localized",
    "20250421_184948_fix_localized_text_fields",
    "20250424_201434_inline_links",
  ]);
  assert.equal(new Set(retiredMigrations).size, retiredMigrations.length);
});

test("retired history stays separate from runnable migration files and registry", async () => {
  const shipped = await availableMigrations();
  const registry = await readFile(
    new URL("../../src/migrations/index.ts", import.meta.url),
    "utf8",
  );
  for (const name of retiredMigrations) {
    assert(!shipped.includes(name));
    assert(!registry.includes(`"${name}"`));
  }
  assert.doesNotThrow(() => assertMigrationsCompatible(shipped, shipped));
});

test("publisher and manifest policy accept retired, shipped and duplicate history unchanged", () => {
  const migrations = Object.freeze([
    ...retiredMigrations,
    "shipped",
    retiredMigrations[0],
    "shipped",
  ]);
  const value = manifest(migrations);
  const before = structuredClone(value);
  assert.doesNotThrow(() =>
    assertMigrationsCompatible(migrations, ["shipped"], "Production"),
  );
  assert.equal(validateManifest(value, value.id, ["shipped"]), value);
  assert.deepEqual(value, before);
  assert.doesNotThrow(() => assertMigrationsCompatible([], []));
});

test("uncataloged names are rejected regardless of age and identify the operation and name", async () => {
  const shipped = await availableMigrations();
  for (const name of [
    "20200101_000000_unknown",
    "20250412_233818_inline_typo",
    "20990101_000000_future",
    shipped[0],
  ]) {
    // A shipped migration missing from an older target must still be rejected.
    const migrations = [...retiredMigrations, name, name];
    for (const context of ["Production", "Snapshot"]) {
      assert.throws(
        () => assertMigrationsCompatible(migrations, [], context),
        (error) =>
          error.message.startsWith(`${context} migrations are incompatible`) &&
          error.message.includes(name),
      );
    }
    const value = manifest(migrations);
    assert.throws(() => validateManifest(value, value.id, []), /incompatible/);
  }
});

test("malformed applied-name lists fail both compatibility entry points", () => {
  for (const migrations of [
    undefined,
    null,
    "shipped",
    {},
    [null],
    [42],
    [{}],
    new Array(1),
  ]) {
    assert.throws(
      () => assertMigrationsCompatible(migrations, ["shipped"], "Production"),
      /Production migrations must be an array of names/,
    );
    const value = manifest(migrations);
    assert.throws(
      () => validateManifest(value, value.id, ["shipped"]),
      /Snapshot migrations must be an array of names/,
    );
  }
});
