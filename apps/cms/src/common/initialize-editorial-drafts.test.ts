// @vitest-environment node
import { beforeEach, expect, test, vi } from "vitest";
import type { Payload, PayloadRequest } from "payload";
import { initializeEditorialDrafts } from "./initialize-editorial-drafts";

const { saveVersion } = vi.hoisted(() => ({ saveVersion: vi.fn() }));
vi.mock("payload", () => ({ saveVersion }));
beforeEach(() => vi.clearAllMocks());

test("preserves localized legacy data and timestamps; retries do not duplicate history or republish drafts", async () => {
  const legacy = {
    id: "old",
    pathname: { en: "/old", es: "/anterior" },
    updatedAt: "2025-01-01",
    createdAt: "2024-01-01",
  };
  const pending = { id: "new", _status: "draft" };
  const footer = { id: "footer", copyright: { en: "Old", es: "Anterior" } };
  const history = new Set(["new"]);
  saveVersion.mockImplementation(async (args) =>
    history.add(args.id ?? args.global.slug),
  );
  const updateOne = vi.fn();
  const updateGlobal = vi.fn();
  const payload = {
    collections: Object.fromEntries(
      ["pages", "brands", "banners"].map((slug) => [
        slug,
        { config: { slug } },
      ]),
    ),
    globals: { config: [{ slug: "common" }, { slug: "footer" }] },
    db: {
      find: vi.fn(async ({ collection }) => ({
        docs: collection === "pages" ? [legacy, pending] : [],
      })),
      findGlobal: vi.fn(async ({ slug }) =>
        slug === "footer" ? footer : null,
      ),
      countVersions: vi.fn(async ({ where }) => ({
        totalDocs: history.has(where.parent.equals) ? 1 : 0,
      })),
      countGlobalVersions: vi.fn(async ({ global }) => ({
        totalDocs: history.has(global) ? 1 : 0,
      })),
      updateOne,
      updateGlobal,
    },
  } as unknown as Payload;
  const req = { payload } as PayloadRequest;
  expect(await initializeEditorialDrafts(payload, req)).toBe(2);
  expect(updateOne).toHaveBeenCalledWith({
    collection: "pages",
    id: "old",
    data: { _status: "published", updatedAt: "2025-01-01" },
    req,
  });
  expect(legacy).toMatchObject({
    pathname: { en: "/old", es: "/anterior" },
    updatedAt: "2025-01-01",
    createdAt: "2024-01-01",
  });
  expect(pending._status).toBe("draft");
  expect(saveVersion).toHaveBeenCalledTimes(2);
  expect(await initializeEditorialDrafts(payload, req)).toBe(0);
  expect(saveVersion).toHaveBeenCalledTimes(2);
  expect(updateGlobal).toHaveBeenCalledTimes(1);
});

test("propagates history initialization failures", async () => {
  saveVersion.mockRejectedValueOnce(new Error("Version initialization failed"));
  const payload = {
    collections: { pages: { config: { slug: "pages" } } },
    db: {
      find: vi
        .fn()
        .mockResolvedValue({ docs: [{ id: "old", _status: "published" }] }),
      countVersions: vi.fn().mockResolvedValue({ totalDocs: 0 }),
    },
  } as unknown as Payload;
  await expect(
    initializeEditorialDrafts(payload, {} as PayloadRequest),
  ).rejects.toThrow("Version initialization failed");
});
