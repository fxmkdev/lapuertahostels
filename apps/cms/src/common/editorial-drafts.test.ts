// @vitest-environment node
import { expect, test } from "vitest";
import type { Config, PayloadRequest } from "payload";
import {
  editorialDraftsPlugin,
  isDraftSave,
  readEditorialContent,
} from "./editorial-drafts";

test.each([
  [null, false],
  [{ collection: "api-keys", role: "frontend" }, false],
  [{ collection: "api-keys", role: "cicd" }, false],
  [{ collection: "users", role: "editor" }, true],
  [{ collection: "users", role: "admin" }, true],
  [{ collection: "api-keys", role: "e2e-tests" }, true],
])("draft access for %j", async (user, allowed) => {
  expect(
    await readEditorialContent({ req: { user } as PayloadRequest }),
  ).toEqual(allowed ? true : { _status: { equals: "published" } });
});

test("enables only editorial entities and uses native active-locale publishing", async () => {
  const config = await editorialDraftsPlugin({
    localization: { locales: ["en", "es"], defaultLocale: "en" },
    collections: [
      "pages",
      "brands",
      "banners",
      "media",
      "redirects",
      "locale-configs",
      "users",
      "api-keys",
    ].map((slug) => ({ slug, fields: [] })),
    globals: ["common", "footer", "settings"].map((slug) => ({
      slug,
      fields: [],
    })),
  } as unknown as Config);
  expect(
    config.localization && config.localization.defaultLocalePublishOption,
  ).toBe("active");
  expect(
    config
      .collections!.filter((item) => item.versions)
      .map((item) => item.slug),
  ).toEqual(["pages", "brands", "banners"]);
  expect(
    config.globals!.filter((item) => item.versions).map((item) => item.slug),
  ).toEqual(["common", "footer"]);
  for (const collection of config.collections!.filter(
    (item) => item.versions,
  )) {
    expect(collection.versions).toEqual({
      maxPerDoc: 100,
      drafts: { autosave: { interval: 800 } },
    });
  }
  for (const global of config.globals!.filter((item) => item.versions)) {
    expect(global.versions).toEqual({
      max: 100,
      drafts: { autosave: { interval: 800 } },
    });
  }
  const pages = config.collections![0];
  const req = { context: {} } as PayloadRequest;
  const hook = pages.hooks!.beforeOperation![0];
  const readArgs = { draft: true };
  await hook({
    args: readArgs,
    operation: "read",
    overrideAccess: false,
    req,
  } as unknown as Parameters<typeof hook>[0]);
  expect(readArgs.draft).toBe(false);
  for (const [args, draft] of [
    [{ draft: true, data: { _status: "draft" } }, true],
    [{ draft: true, data: { _status: "published" } }, false],
    [{ draft: false, data: { _status: "draft" } }, false],
  ] as const) {
    await hook({ args, operation: "update", req } as unknown as Parameters<
      typeof hook
    >[0]);
    expect(isDraftSave(req, "pages")).toBe(draft);
  }
});
