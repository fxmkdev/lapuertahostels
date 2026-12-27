import type { PayloadRequest } from "payload";

import { beforeEach, expect, it, vi } from "vitest";

import { translationStatusEndpoint } from "./endpoint";

const fields = [
  { name: "title", type: "text", localized: true, required: true },
];
let req: PayloadRequest;
let body: Record<string, unknown>;

beforeEach(() => {
  body = {
    collection: "pages",
    id: "page",
    locale: "en",
    currentData: { title: "Unsaved title" },
  };
  req = {
    user: { collection: "users", role: "editor" },
    i18n: { language: "en" },
    json: vi.fn(async () => body),
    payload: {
      config: {
        collections: [{ slug: "pages", fields }],
        globals: [{ slug: "footer", fields }],
      },
      find: vi.fn(async () => ({
        docs: [
          { locale: "en", displayLabel: "English" },
          { locale: "es", displayLabel: "Español" },
        ],
      })),
      findByID: vi.fn(async () => ({ title: { en: "Saved title" } })),
      findGlobal: vi.fn(async () => ({ title: { en: "Footer" } })),
    },
  } as unknown as PayloadRequest;
});

it("reports live and saved content with fallback disabled and access checks enabled", async () => {
  const response = await translationStatusEndpoint.handler(req);
  expect(response.status).toBe(200);
  const result = await response.json();
  expect(result.locales[0].missing).toEqual([]);
  expect(result.locales[1].missing).toMatchObject([{ path: "title" }]);
  expect(req.payload.findByID).toHaveBeenCalledWith(
    expect.objectContaining({
      locale: "all",
      fallbackLocale: false,
      depth: 0,
      overrideAccess: false,
      req,
    }),
  );
  expect(response.headers.get("Cache-Control")).toBe("no-store");
});

it("supports globals and unsaved collection documents", async () => {
  body = { global: "footer", locale: "en", currentData: { title: "Live" } };
  expect((await translationStatusEndpoint.handler(req)).status).toBe(200);
  expect(req.payload.findGlobal).toHaveBeenCalled();
  body = { collection: "pages", locale: "en", currentData: {} };
  const result = await (await translationStatusEndpoint.handler(req)).json();
  expect(result.locales[1].available).toBe(false);
  expect(req.payload.findByID).not.toHaveBeenCalled();
});

it.each([null, { collection: "api-keys", role: "frontend" }])(
  "rejects unauthorized callers before reading content",
  async (user) => {
    req.user = user as PayloadRequest["user"];
    expect((await translationStatusEndpoint.handler(req)).status).toBe(
      user ? 403 : 401,
    );
    expect(req.payload.findByID).not.toHaveBeenCalled();
  },
);

it.each([
  {},
  { collection: "users" },
  { global: "missing" },
  { global: "footer", collection: "pages" },
  { collection: "pages", locale: "xx" },
  { collection: "pages", currentData: null },
])("rejects invalid request %j", async (override) => {
  body = { ...body, ...override };
  if (Object.keys(override).length === 0) body = {};
  expect((await translationStatusEndpoint.handler(req)).status).toBe(400);
  expect(req.payload.findByID).not.toHaveBeenCalled();
});
