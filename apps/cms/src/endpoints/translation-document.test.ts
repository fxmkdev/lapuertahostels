// @vitest-environment node
import { expect, test, vi } from "vitest";
import type { PayloadRequest } from "payload";
import {
  readTranslationDocument,
  saveTranslations,
  translatedFieldData,
} from "./translation-document";

function harness(updatedAt = "original") {
  const original = {
    id: "page",
    updatedAt: "original",
    content: [
      { id: "row", heading: { en: "Source", es: "Anterior" }, other: "keep" },
    ],
  };
  const update = vi.fn(async ({ req }: { req: PayloadRequest }) => {
    expect(await req.transactionID).toBe("transaction");
    return {};
  });
  const commitTransaction = vi.fn();
  const rollbackTransaction = vi.fn();
  const findByID = vi.fn(async ({ locale }) => ({
    ...original,
    updatedAt,
    content:
      locale === "all"
        ? original.content
        : [{ id: "row", heading: "Anterior", other: "keep" }],
  }));
  const req = {
    context: {},
    query: {},
    user: { id: "editor", role: "editor", collection: "users" },
    payload: {
      collections: {
        pages: { config: { versions: { drafts: { autosave: true } } } },
      },
      db: {
        beginTransaction: vi.fn().mockResolvedValue("transaction"),
        commitTransaction,
        rollbackTransaction,
      },
      findByID,
      update,
    },
  } as unknown as PayloadRequest;
  return {
    req,
    original,
    update,
    findByID,
    commitTransaction,
    rollbackTransaction,
  };
}
const target = {
  collection: "pages" as const,
  id: "page",
  fieldPath: "content.0.heading",
};

test("translation reads the latest draft in all locales without fallback or populated relationships", async () => {
  const { req, findByID } = harness();
  await readTranslationDocument(req, target);
  expect(findByID).toHaveBeenCalledWith(
    expect.objectContaining({
      draft: true,
      locale: "all",
      fallbackLocale: false,
      depth: 0,
      overrideAccess: false,
    }),
  );
});

test("updates selected locales as drafts in a single transaction and preserves nested fields/row IDs", async () => {
  const { req, original, update, commitTransaction, rollbackTransaction } =
    harness();
  await saveTranslations(req, target, original, [
    { locale: "es", value: "Traducido" },
    { locale: "de", value: "Übersetzt" },
  ]);
  expect(update).toHaveBeenCalledTimes(2);
  expect(update.mock.calls[0][0]).toMatchObject({
    collection: "pages",
    id: "page",
    draft: true,
    locale: "es",
    overrideAccess: false,
    overrideLock: false,
    data: {
      _status: "draft",
      content: [{ id: "row", heading: "Traducido", other: "keep" }],
    },
  });
  expect(commitTransaction).toHaveBeenCalledWith("transaction");
  expect(rollbackTransaction).not.toHaveBeenCalled();
  expect(original.content[0].heading.es).toBe("Anterior");
});

test("rejects concurrent document edits without writing translations", async () => {
  const { req, original, update, rollbackTransaction } = harness("newer");
  await expect(
    saveTranslations(req, target, original, [{ locale: "es", value: "Stale" }]),
  ).rejects.toMatchObject({ status: 409 });
  expect(update).not.toHaveBeenCalled();
  expect(rollbackTransaction).toHaveBeenCalledWith("transaction");
});

test("rejects same-timestamp changes to unrelated content before applying results", async () => {
  const { req, original, findByID, update } = harness();
  findByID.mockResolvedValueOnce({
    ...original,
    content: [{ ...original.content[0], other: "Changed during translation" }],
  });
  await expect(
    saveTranslations(req, target, original, [{ locale: "es", value: "Stale" }]),
  ).rejects.toMatchObject({ status: 409 });
  expect(update).not.toHaveBeenCalled();
});

test("rolls back all selected-language writes if a later write fails", async () => {
  const { req, original, update, commitTransaction, rollbackTransaction } =
    harness();
  update
    .mockResolvedValueOnce({})
    .mockRejectedValueOnce(new Error("Write failed"));
  await expect(
    saveTranslations(req, target, original, [
      { locale: "es", value: "Uno" },
      { locale: "de", value: "Zwei" },
    ]),
  ).rejects.toThrow("Write failed");
  expect(commitTransaction).not.toHaveBeenCalled();
  expect(rollbackTransaction).toHaveBeenCalledWith("transaction");
});

test("rejects fields removed or moved while translation was running", () => {
  expect(() =>
    translatedFieldData({ content: [] }, "content.0.heading", "Text"),
  ).toThrow("no longer exists");
});
