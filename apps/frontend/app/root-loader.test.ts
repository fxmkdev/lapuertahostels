import type { Brand, Page } from "@lapuertahostels/payload-types";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { brand as makeBrand } from "./common/cms-data.builders";
import { loader } from "./root";
import { meta } from "./routes/$";

const cms = vi.hoisted(() => ({
  page: null as Page | null,
  brands: [] as Brand[],
}));
vi.mock("./global.css?url", () => ({ default: "/test.css" }));
vi.mock("./cms-data.server", () => ({
  tryGetPage: async () => cms.page,
  getBrands: async () => cms.brands,
  getCommon: async () => ({}),
  getFooter: async () => ({}),
  getSettings: async () => ({ publishedLocales: { publishedLocales: [] } }),
}));
vi.mock("./i18next.server", () => ({
  i18nextMiddleware: vi.fn(),
  getLocale: () => "en",
  getHeaderLocale: () => "en",
}));
vi.mock("./common/auth", () => ({ isAuthenticated: async () => false }));

beforeEach(() => {
  vi.stubEnv("PAYLOAD_CMS_BASE_URL", "https://cms.test");
  vi.stubEnv("MEDIA_PUBLIC_BASE_URL", "https://media.test");
  cms.brands = [makeBrand({ id: "azul", name: "Published Azul" })];
  cms.page = null;
});
afterEach(() => vi.unstubAllEnvs());

function load(search = "") {
  const url = new URL(`https://site.test/en/about${search}`);
  return loader({ request: new Request(url), url } as Parameters<
    typeof loader
  >[0]);
}
function page(brand: Page["brand"]): Page {
  return {
    id: "page",
    brand,
    pathname: "/about",
    createdAt: "2026-01-01",
    updatedAt: "2026-01-01",
  };
}

test("resolves a published brand even when Payload returns its relationship ID", async () => {
  cms.page = page("azul");
  expect((await load()).data.brand.name).toBe("Published Azul");
});

test.each(["hidden", makeBrand({ id: "hidden" })])(
  "a page whose brand is no longer published returns 404 (%j)",
  async (brand) => {
    cms.page = page(brand);
    await expect(load()).rejects.toMatchObject({ status: 404 });
  },
);

test("missing-page chrome uses a remaining published brand when Puerta is unpublished", async () => {
  expect((await load()).data.brand.id).toBe("azul");
});

test("an editorial preview shell can bootstrap while its public brand is unavailable", async () => {
  cms.page = page("hidden");
  const result = await load("?preview=pages/page");
  expect(result.data.brand.id).toBe("azul");
  expect(result.data.isContentPreview).toBe(true);
  expect(new Headers(result.init?.headers).get("Cache-Control")).toContain(
    "no-store",
  );
});

test.each(["pages/page", "brands/hidden"])(
  "%s can bootstrap without any published brands",
  async (path) => {
    cms.brands = [];
    cms.page = page("hidden");
    const result = await load(`?preview=${path}`);
    expect(result.data.isContentPreview).toBe(true);
    expect(result.data.environment.preview).toBe(path);
    expect(result.data.allBrands).toEqual([]);
    expect(result.data.brand.name).toBe("");
    expect(result.data.brand.logo).toBe("");
    const headers = new Headers(result.init?.headers);
    expect(headers.get("Cache-Control")).toContain("no-store");
    expect(headers.get("X-Robots-Tag")).toContain("noindex");
  },
);

test("an entirely unpublished site returns 404 instead of a server error", async () => {
  cms.brands = [];
  await expect(load()).rejects.toMatchObject({ status: 404 });
});

test("page metadata uses the current published brand when Puerta is unavailable", async () => {
  cms.page = page(cms.brands[0]);
  const root = (await load()).data;
  const result = meta({
    params: {},
    location: {
      pathname: "/en/about",
      search: "",
      hash: "",
      state: null,
      key: "test",
    },
    loaderData: {
      origin: "https://site.test",
      pageUrl: "/about",
      dataPath: "pages/page",
      publishedLocaleCodes: ["en"],
      fallbackLocaleCode: "en",
      languageSuggestion: undefined,
      content: cms.page,
      alternateUrls: [],
      canonicalUrl: "https://site.test/en/about",
    },
    matches: [
      {
        id: "root",
        pathname: "/en/about",
        params: {},
        loaderData: root,
        meta: [],
      },
    ],
  });
  expect(result).toContainEqual({
    name: "og:site_name",
    content: "Published Azul",
  });
});
