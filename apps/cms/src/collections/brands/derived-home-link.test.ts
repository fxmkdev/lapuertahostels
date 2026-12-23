// @vitest-environment node
import { beforeEach, expect, test, vi } from "vitest";
import type { PayloadRequest } from "payload";
import { updateDerivedHomeLink } from "./derived-home-link";
const { saveVersion } = vi.hoisted(() => ({ saveVersion: vi.fn() }));
vi.mock("payload", () => ({ saveVersion }));
beforeEach(() => vi.clearAllMocks());

test("synchronizes the published home link without publishing or losing a pending brand draft", async () => {
  const updateOne = vi.fn();
  const live = {
    id: "brand",
    _status: "published",
    name: { en: "Live" },
    homeLink: { queryString: "source=brand", fragment: "welcome" },
  };
  const pending = { ...live, _status: "draft", name: { en: "Unpublished" } };
  const req = {
    payload: {
      collections: { brands: { config: { slug: "brands" } } },
      db: {
        findOne: vi.fn().mockResolvedValue(live),
        findVersions: vi
          .fn()
          .mockResolvedValue({ docs: [{ version: pending }] }),
        updateOne,
      },
    },
  } as unknown as PayloadRequest;
  const homeLink = { ...live.homeLink, doc: "home", linkType: "internal" };
  await updateDerivedHomeLink(req, "brand", {
    doc: "home",
    linkType: "internal",
  });
  expect(updateOne).toHaveBeenCalledWith({
    collection: "brands",
    id: "brand",
    data: { homeLink },
    req,
  });
  expect(saveVersion.mock.calls[0][0].docWithLocales).toMatchObject({
    _status: "published",
    name: { en: "Live" },
    homeLink,
  });
  expect(saveVersion.mock.calls[1][0]).toMatchObject({
    draft: true,
    docWithLocales: { _status: "draft", name: { en: "Unpublished" }, homeLink },
  });
});

test("keeps version history unchanged when the published home link is already current", async () => {
  const updateOne = vi.fn();
  const findVersions = vi.fn();
  const req = {
    payload: {
      db: {
        findOne: vi.fn().mockResolvedValue({
          homeLink: { doc: "home", linkType: "internal", fragment: "welcome" },
        }),
        findVersions,
        updateOne,
      },
    },
  } as unknown as PayloadRequest;
  await updateDerivedHomeLink(req, "brand", { doc: "home" });
  expect(updateOne).not.toHaveBeenCalled();
  expect(findVersions).not.toHaveBeenCalled();
  expect(saveVersion).not.toHaveBeenCalled();
});
