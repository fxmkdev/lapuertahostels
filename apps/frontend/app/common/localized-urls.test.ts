import { afterEach, assert, beforeEach, expect, test, vi } from "vitest";
import {
  getSettings,
  loadData,
  tryGetLocalizedPathname,
  tryGetPage,
  tryGetRedirect,
} from "~/cms-data.server";
import { loader as sitemap } from "~/routes/sitemap[.]xml";
import { loader as loadPage } from "~/routes/$";
import { page } from "./cms-data.builders";
import { handlePathname } from "./routing.server";

vi.mock("./auth", () => ({ isAuthenticated: vi.fn() }));
vi.mock("~/i18next.server", () => ({ getRequestLocale: vi.fn() }));
vi.mock("~/language-suggestion.server", () => ({
  getLanguageSuggestion: vi.fn(),
}));
vi.mock("~/cms-data.server", () => ({
  getSettings: vi.fn(),
  loadData: vi.fn(),
  tryGetLocalizedPathname: vi.fn(),
  tryGetPage: vi.fn(),
  tryGetRedirect: vi.fn(),
}));

function args(path: string) {
  const url = new URL(path, "https://example.org");
  return { request: new Request(url), url } as Parameters<typeof sitemap>[0];
}

beforeEach(() => {
  vi.stubEnv("CANONICAL_HOSTNAME", "example.org");
  vi.mocked(getSettings).mockResolvedValue({
    id: "settings",
    publishedLocales: {
      publishedLocales: [{ id: "en" }, { id: "es" }, { id: "de" }],
      fallbackLocale: { id: "en" },
    },
  } as Awaited<ReturnType<typeof getSettings>>);
});

afterEach(() => {
  vi.resetAllMocks();
  vi.unstubAllEnvs();
});

test("sitemap includes translated paths and locale roots, skipping missing translations", async () => {
  const updatedAt = "2026-11-28T12:00:00Z";
  vi.mocked(loadData).mockResolvedValue({
    docs: [
      { pathname: { en: "/", es: "/" }, updatedAt },
      { pathname: { en: "/rooms", es: "/habitaciones", de: null }, updatedAt },
      { pathname: { en: "" }, updatedAt },
    ],
  });
  const response = await sitemap(args("/sitemap.xml"));
  const xml = new DOMParser().parseFromString(
    await response.text(),
    "application/xml",
  );
  expect(
    Array.from(xml.querySelectorAll("loc"), (node) => node.textContent),
  ).toEqual([
    "https://example.org/en",
    "https://example.org/en/rooms",
    "https://example.org/es",
    "https://example.org/es/habitaciones",
  ]);
});

test("alternate URLs use exact translations and link x-default to the translated fallback", async () => {
  vi.mocked(tryGetPage).mockResolvedValue(page("/rooms"));
  vi.mocked(tryGetLocalizedPathname).mockImplementation(
    async (_, __, locale, fallback) => {
      expect(fallback).toBe("none");
      return { en: "/rooms", es: "/habitaciones" }[locale] ?? null;
    },
  );
  const data = await loadPage(args("/en/rooms"));
  assert("content" in data, "Expected public page loader data");
  expect(data.alternateUrls).toEqual([
    { hrefLang: "en", href: "https://example.org/en/rooms" },
    { hrefLang: "es", href: "https://example.org/es/habitaciones" },
    { hrefLang: "x-default", href: "https://example.org/en/rooms" },
  ]);
});

test("missing fallback translation omits x-default and keeps the page available", async () => {
  vi.mocked(tryGetPage).mockResolvedValue(page("/"));
  vi.mocked(tryGetLocalizedPathname).mockImplementation(
    async (_, __, locale) => (locale === "es" ? "/" : null),
  );
  const data = await loadPage(args("/es"));
  assert("content" in data, "Expected public page loader data");
  expect(data.alternateUrls).toEqual([
    { hrefLang: "es", href: "https://example.org/es" },
  ]);
});

test.each([
  ["/apartments/wj-tower", 404, null],
  ["/apartments/wj-tower/", 404, null],
  ["/zimmer", 301, "/de/zimmer?ref=old#rooms"],
])("redirect to %s returns %i", async (target, status, location) => {
  const pathname = "/apartments/wj-tower";
  vi.mocked(tryGetPage).mockResolvedValue(null);
  vi.mocked(tryGetRedirect).mockResolvedValue({
    id: "redirect",
    fromPathname: pathname,
    createdAt: "",
    updatedAt: "",
    to: { page: page(target), queryString: "ref=old", fragment: "rooms" },
  });
  const result = await handlePathname(
    args("/de" + pathname).request,
    pathname,
    "de",
  ).catch((error: unknown) => error);
  expect(result).toBeInstanceOf(Response);
  expect((result as Response).status).toBe(status);
  expect((result as Response).headers.get("Location")).toBe(location);
});
