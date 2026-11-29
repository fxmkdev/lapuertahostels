import type { ReactNode } from "react";
import type {
  FieldDestination,
  TranslationStatus,
} from "../../translation-status/types";

import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
} from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

import { TranslationStatusPanel } from "./translation-status";

const form = vi.hoisted(() => ({
  fields: { title: { value: "Title" } },
  id: "page" as string | undefined,
  lastUpdateTime: 1,
  locale: "en",
  search: new URLSearchParams(),
  navigate: vi.fn(async () => {}),
}));

vi.mock("./translation-status-navigation", () => ({
  navigateToTranslationField: form.navigate,
}));
vi.mock("next/navigation", () => ({ useSearchParams: () => form.search }));
vi.mock("@payloadcms/ui", () => ({
  useDocumentInfo: () => ({
    id: form.id,
    collectionSlug: "pages",
    lastUpdateTime: form.lastUpdateTime,
  }),
  useConfig: () => ({ config: { routes: { api: "/cms-api" } } }),
  useForm: () => ({ formRef: { current: document.body } }),
  useFormFields: (selector: (state: unknown[]) => unknown) =>
    selector([form.fields]),
  useLocale: () => ({ code: form.locale }),
  useTranslation: () => ({
    t: (key: string, args?: { count?: number }) =>
      args?.count ? `${args.count} missing` : key.split(":").at(-1),
  }),
  Button: ({
    children,
    el,
    to,
    onClick,
    disabled,
  }: {
    children: ReactNode;
    el?: string;
    to?: string;
    onClick?: () => void;
    disabled?: boolean;
  }) =>
    el === "link" ? (
      <a href={to}>{children}</a>
    ) : (
      <button type="button" disabled={disabled} onClick={onClick}>
        {children}
      </button>
    ),
}));

const missing: FieldDestination = {
  path: "content.0.text",
  label: "Content › Text 1 › Text",
  steps: [],
};
const result: TranslationStatus = {
  locales: [
    { code: "en", label: "English", available: true, missing: [] },
    { code: "es", label: "Español", available: true, missing: [missing] },
  ],
};
const response = (value: TranslationStatus = result) =>
  ({ ok: true, json: async () => value }) as Response;

async function tick() {
  await act(async () => {
    await vi.advanceTimersByTimeAsync(400);
  });
}

beforeEach(() => {
  vi.useFakeTimers();
  form.fields = { title: { value: "Title" } };
  form.id = "page";
  form.locale = "en";
  form.search = new URLSearchParams();
  form.lastUpdateTime = 1;
  form.navigate.mockClear();
  vi.stubGlobal(
    "fetch",
    vi.fn(async () => response()),
  );
});

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

it("shows every language, including an unpublished one, and preserves query parameters on field links", async () => {
  form.search = new URLSearchParams("preview=true");
  render(<TranslationStatusPanel />);
  expect(screen.getByText("loading")).toBeTruthy();
  await tick();
  expect(
    screen.getByRole("button", { name: "English: ✓ complete" }),
  ).toBeTruthy();
  fireEvent.click(screen.getByRole("button", { name: "Español: 1 missing" }));
  const url = new URL(
    (screen.getByRole("link", { name: missing.label }) as HTMLAnchorElement)
      .href,
  );
  expect(Object.fromEntries(url.searchParams)).toEqual({
    locale: "es",
    preview: "true",
    translationField: missing.path,
  });
  expect(vi.mocked(fetch).mock.calls[0][0]).toBe("/cms-api/translation-status");
});

it("debounces edits and posts the current unsaved form values", async () => {
  const { rerender } = render(<TranslationStatusPanel />);
  await act(async () => {
    await vi.advanceTimersByTimeAsync(200);
  });
  form.fields = { title: { value: "Unsaved" } };
  rerender(<TranslationStatusPanel />);
  await tick();
  expect(fetch).toHaveBeenCalledTimes(1);
  const request = JSON.parse(String(vi.mocked(fetch).mock.calls[0][1]?.body));
  expect(request.currentData.title).toBe("Unsaved");
  expect(vi.mocked(fetch).mock.calls[0][1]?.credentials).toBe("include");
});

it("aborts pending requests and ignores stale responses", async () => {
  let resolveOld!: (value: Response) => void;
  vi.mocked(fetch).mockImplementationOnce(
    () =>
      new Promise((resolve) => {
        resolveOld = resolve;
      }),
  );
  const { rerender } = render(<TranslationStatusPanel />);
  await tick();
  const signal = vi.mocked(fetch).mock.calls[0][1]?.signal;
  form.fields = { title: { value: "Changed" } };
  rerender(<TranslationStatusPanel />);
  await tick();
  await act(async () => resolveOld(response({ locales: [] })));
  expect(signal?.aborted).toBe(true);
  expect(
    screen.getByRole("button", { name: "English: ✓ complete" }),
  ).toBeTruthy();
});

it("offers retry after network failure", async () => {
  vi.mocked(fetch).mockRejectedValueOnce(new Error("Offline"));
  render(<TranslationStatusPanel />);
  await tick();
  expect(screen.getByText("failed")).toBeTruthy();
  fireEvent.click(screen.getByRole("button", { name: "retry" }));
  await tick();
  expect(
    screen.getByRole("button", { name: "English: ✓ complete" }),
  ).toBeTruthy();
});

it("refreshes after a save and successful automatic translation", async () => {
  const { rerender, unmount } = render(<TranslationStatusPanel />);
  await tick();
  form.lastUpdateTime++;
  rerender(<TranslationStatusPanel />);
  await tick();
  act(() => {
    window.dispatchEvent(new Event("cms-translations-updated"));
  });
  await tick();
  expect(fetch).toHaveBeenCalledTimes(3);
  const signal = vi.mocked(fetch).mock.calls[2][1]?.signal;
  unmount();
  expect(signal?.aborted).toBe(true);
});

it("opens a missing field in the active language", async () => {
  vi.mocked(fetch).mockResolvedValue(
    response({ locales: [{ ...result.locales[0], missing: [missing] }] }),
  );
  render(<TranslationStatusPanel />);
  await tick();
  fireEvent.click(screen.getByRole("button", { name: missing.label }));
  expect(form.navigate).toHaveBeenCalledWith(
    document.body,
    missing,
    expect.any(AbortSignal),
  );
});

it("shows Save to check for other languages on a new document", async () => {
  form.id = undefined;
  vi.mocked(fetch).mockResolvedValue(
    response({
      locales: [
        result.locales[0],
        { ...result.locales[1], available: false, missing: [] },
      ],
    }),
  );
  render(<TranslationStatusPanel />);
  await tick();
  expect(
    screen.getByRole("button", { name: "Español: saveFirst" }),
  ).toBeTruthy();
});
