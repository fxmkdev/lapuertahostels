import { act, cleanup, renderHook } from "@testing-library/react";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { useTranslationDocument } from "./use-translation-document";

const native = vi.hoisted(() => ({
  drafts: true,
  submit: vi.fn(),
  reset: vi.fn(),
  setModified: vi.fn(),
  setProcessing: vi.fn(),
  setData: vi.fn(),
  setLastUpdateTime: vi.fn(),
  setMostRecentVersionIsAutosaved: vi.fn(),
  setUnpublishedVersionCount: vi.fn(),
  incrementVersionCount: vi.fn(),
}));
vi.mock("@payloadcms/ui", () => ({
  useConfig: () => ({ config: { routes: { api: "/api" } } }),
  useLocale: () => ({ code: "en" }),
  useDocumentInfo: () => ({
    ...native,
    collectionSlug: "pages",
    id: "page",
    docConfig: {
      versions: native.drafts ? { drafts: { autosave: true } } : false,
    },
  }),
  useDocumentForm: () => native,
}));

beforeEach(() => {
  vi.clearAllMocks();
  native.drafts = true;
  native.submit.mockResolvedValue({ res: { ok: true } });
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

test("a source flush resets native autosave coalescing and records an unpublished version", async () => {
  const { result } = renderHook(useTranslationDocument);
  await act(async () => expect(await result.current.flushDraft()).toBe(true));
  expect(native.submit).toHaveBeenCalledWith(
    expect.objectContaining({
      action:
        "/api/pages/page?locale=en&depth=0&fallback-locale=none&draft=true",
      method: "PATCH",
      overrides: { _status: "draft" },
      skipValidation: true,
    }),
  );
  expect(native.setModified).toHaveBeenCalledWith(false);
  expect(native.setMostRecentVersionIsAutosaved).toHaveBeenCalledWith(false);
  expect(native.setUnpublishedVersionCount.mock.calls[0][0](2)).toBe(3);
});

test("a failed source flush leaves the editor's saved/version state unchanged", async () => {
  native.submit.mockResolvedValue({ res: { ok: false } });
  const { result } = renderHook(useTranslationDocument);
  await act(async () => expect(await result.current.flushDraft()).toBe(false));
  expect(native.setModified).not.toHaveBeenCalled();
  expect(native.setMostRecentVersionIsAutosaved).not.toHaveBeenCalled();
  expect(native.setUnpublishedVersionCount).not.toHaveBeenCalled();
});

test("targets outside the draft migration retain their manual save workflow", async () => {
  native.drafts = false;
  const { result } = renderHook(useTranslationDocument);
  await act(async () => expect(await result.current.flushDraft()).toBe(true));
  expect(native.submit).not.toHaveBeenCalled();
});

test.each([0, 3])(
  "refreshes saved data and accounts for %i translated versions",
  async (count) => {
    const document = {
      id: "page",
      title: "Saved source",
      updatedAt: "2026-12-22T12:00:00Z",
    };
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(Response.json(document)));
    const { result } = renderHook(useTranslationDocument);
    await act(async () => result.current.refreshDocument(count));
    expect(native.reset).toHaveBeenCalledWith(document);
    expect(native.setData).toHaveBeenCalledWith(document);
    expect(native.setLastUpdateTime).toHaveBeenCalledWith(
      Date.parse(document.updatedAt),
    );
    expect(native.incrementVersionCount).toHaveBeenCalledTimes(count);
    if (count) {
      expect(native.setUnpublishedVersionCount.mock.calls[0][0](2)).toBe(
        2 + count,
      );
    } else {
      expect(native.setUnpublishedVersionCount).not.toHaveBeenCalled();
    }
  },
);
