import assert from "node:assert/strict";
import type { CollectionBeforeChangeHook, JsonObject, Payload } from "payload";
import { createLocalReq } from "payload";
import {
  readTranslationDocument,
  saveTranslations,
} from "../src/endpoints/translation-document";

type Draft = JsonObject & {
  title: Record<string, string>;
  content: {
    id: string;
    heading: Record<string, string>;
    text: Record<string, unknown>;
  }[];
};
type Fixture = Awaited<ReturnType<typeof translationFixture>>;
const richText = (text: string) => ({
  root: {
    type: "root",
    version: 1,
    format: "" as const,
    direction: null,
    indent: 0,
    children: [
      {
        type: "paragraph",
        version: 1,
        format: "" as const,
        direction: null,
        indent: 0,
        children: [
          {
            type: "text",
            version: 1,
            text,
            format: 0,
            mode: "normal",
            detail: 0,
            style: "",
          },
        ],
      },
    ],
  },
});

const translations = [
  { locale: "es" as const, value: "Spanish translation" },
  { locale: "de" as const, value: "German translation" },
];

export async function integrationRequest(payload: Payload) {
  return createLocalReq(
    {
      locale: "en",
      user: {
        id: "65cf00000000000000000001",
        collection: "users",
        role: "editor",
        email: "editorial-integration@example.com",
        createdAt: "2025-01-01",
        updatedAt: "2025-01-01",
      },
    },
    payload,
  );
}
async function translationFixture(payload: Payload) {
  const page = await payload.create({
    collection: "pages",
    draft: true,
    overrideAccess: false,
    req: await integrationRequest(payload),
    data: {
      _status: "draft",
      title: "Source title",
      content: [
        {
          blockType: "Story",
          heading: "Source heading",
          text: richText("Source body"),
        },
        {
          blockType: "Story",
          heading: "Unrelated block",
          text: richText("Unrelated body"),
        },
      ],
    },
  });
  const target = {
    collection: "pages" as const,
    id: page.id,
    fieldPath: "content.0.heading",
  };
  const read = async () =>
    (await readTranslationDocument(
      await integrationRequest(payload),
      target,
    )) as Draft;
  return { payload, target, read };
}
async function withHook(
  payload: Payload,
  hook: CollectionBeforeChangeHook,
  run: () => Promise<void>,
) {
  const hooks = payload.collections.pages.config.hooks;
  const previous = hooks.beforeChange;
  hooks.beforeChange = [...(previous ?? []), hook];
  try {
    await run();
  } finally {
    hooks.beforeChange = previous;
  }
}
async function selectedLocales({ payload, target, read }: Fixture) {
  const source = await read();
  await saveTranslations(
    await integrationRequest(payload),
    target,
    source,
    translations,
  );
  const translated = await read();
  assert.equal(translated.content[0].heading.en, "Source heading");
  assert.equal(translated.content[0].heading.es, "Spanish translation");
  assert.equal(translated.content[0].heading.de, "German translation");
  assert.equal(translated.content[0].id, source.content[0].id);
  assert.deepEqual(translated.content.slice(1), source.content.slice(1));
  assert.deepEqual(translated.title, source.title);
}
async function nestedRichText({ payload, target, read }: Fixture) {
  const original = await read();
  const translated = richText("Translated body");
  await saveTranslations(
    await integrationRequest(payload),
    { ...target, fieldPath: "content.0.text" },
    original,
    [{ locale: "es", value: translated }],
  );
  const latest = await read();
  assert.deepEqual(latest.content[0].text.en, original.content[0].text.en);
  assert.deepEqual(latest.content[0].text.es, translated);
  assert.deepEqual(latest.content[0].heading, original.content[0].heading);
  assert.deepEqual(latest.content.slice(1), original.content.slice(1));
  assert.equal(latest.content[0].id, original.content[0].id);
}
async function staleRevision({ payload, target, read }: Fixture) {
  const original = await read();
  await payload.update({
    collection: "pages",
    id: target.id,
    draft: true,
    locale: "en",
    data: { title: "New source revision" },
    req: await integrationRequest(payload),
  });
  await assert.rejects(
    saveTranslations(
      await integrationRequest(payload),
      target,
      original,
      translations,
    ),
    (error: unknown) => (error as { status?: number }).status === 409,
  );
}
async function rollback({ payload, target, read }: Fixture) {
  await withHook(
    payload,
    ({ data, req }) => {
      if (req.context.failTranslation && req.locale === "de")
        throw new Error("Forced translation rollback");
      return data;
    },
    async () => {
      const original = await read();
      const req = await integrationRequest(payload);
      req.context.failTranslation = true;
      await assert.rejects(
        saveTranslations(
          req,
          target,
          original,
          translations.map((item) => ({ ...item, value: "Must roll back" })),
        ),
        /Forced translation rollback/,
      );
      assert.deepEqual(
        await read(),
        original,
        "later locale failure must roll back earlier native writes",
      );
    },
  );
}
async function writeConflict({ payload, target, read }: Fixture) {
  const paused = Promise.withResolvers<void>();
  const ready = Promise.withResolvers<void>();
  await withHook(
    payload,
    async ({ data, req }) => {
      if (req.context.pauseTranslation && req.locale === "es") {
        ready.resolve();
        await paused.promise;
      }
      return data;
    },
    async () => {
      const original = await read();
      const req = await integrationRequest(payload);
      req.context.pauseTranslation = true;
      const result = saveTranslations(
        req,
        target,
        original,
        translations.map((item) => ({ ...item, value: "Stale write" })),
      ).then(
        () => null,
        (error: unknown) => error,
      );
      const timeout = setTimeout(
        () =>
          ready.reject(new Error("Translation did not reach its write hook")),
        10000,
      );
      try {
        await ready.promise;
        await payload.update({
          collection: "pages",
          id: target.id,
          draft: true,
          locale: "en",
          data: { title: "Concurrent source" },
          req: await integrationRequest(payload),
        });
      } finally {
        clearTimeout(timeout);
        paused.resolve();
      }
      assert.equal(
        ((await result) as { status?: number })?.status,
        409,
        "MongoDB write conflicts must become revision conflicts",
      );
      const latest = await read();
      assert.equal(latest.title.en, "Concurrent source");
      assert.deepEqual(
        latest.content,
        original.content,
        "stale translations must not overwrite any locale or row",
      );
    },
  );
}
/** Real adapter/transactions; only the provider's completed strings are supplied. */
export async function checkTranslationTransactions(payload: Payload) {
  const fixture = await translationFixture(payload);
  await selectedLocales(fixture);
  await nestedRichText(fixture);
  await staleRevision(fixture);
  await rollback(fixture);
  await writeConflict(fixture);
}
