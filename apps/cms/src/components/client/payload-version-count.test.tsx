import type { DocumentInfoProps } from "@payloadcms/ui";
import {
  DocumentInfoProvider,
  useDocumentInfo,
} from "@payloadcms/ui/providers/DocumentInfo";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, expect, test, vi } from "vitest";

const state = vi.hoisted(() => ({
  global: false,
  max: 100,
  i18n: { language: "en", fallbackLanguage: "en", translations: {} },
}));

vi.mock("@payloadcms/ui/providers/Auth", () => ({
  useAuth: () => ({ permissions: {} }),
}));
vi.mock("@payloadcms/ui/providers/Config", () => ({
  useConfig: () => ({
    config: {
      admin: { dateFormat: "dd/MM/yyyy" },
      collections: [],
      routes: { api: "/api" },
    },
    getEntityConfig: ({
      collectionSlug,
      globalSlug,
    }: {
      collectionSlug?: string;
      globalSlug?: string;
    }) =>
      collectionSlug && !state.global
        ? {
            slug: "pages",
            fields: [],
            admin: { useAsTitle: "title" },
            versions: { maxPerDoc: state.max },
          }
        : globalSlug && state.global
          ? { slug: "common", label: "Common", versions: { max: state.max } }
          : null,
  }),
}));
vi.mock("@payloadcms/ui/providers/Locale", () => ({
  useLocale: () => ({ code: "en" }),
  useLocaleLoading: () => ({ localeIsLoading: false }),
}));
vi.mock("@payloadcms/ui/providers/Preferences", () => ({
  usePreferences: () => ({ getPreference: vi.fn(), setPreference: vi.fn() }),
}));
vi.mock("@payloadcms/ui/providers/Translation", () => ({
  useTranslation: () => ({ i18n: state.i18n }),
}));

afterEach(cleanup);

function TranslationVersions() {
  const { incrementVersionCount, versionCount } = useDocumentInfo();
  return (
    <button
      onClick={() => {
        for (let index = 0; index < 3; index++) incrementVersionCount();
      }}
    >
      {versionCount}
    </button>
  );
}

for (const global of [false, true]) {
  for (const [initial, max, expected] of [
    [1, 100, 4],
    [99, 100, 100],
    [1, 0, 4],
  ]) {
    test(`native ${global ? "global" : "collection"} version count reflects batched translation writes (${initial}, limit ${max})`, () => {
      state.global = global;
      state.max = max;
      const props: DocumentInfoProps = {
        currentEditor: {
          id: "editor",
          collection: "users",
          email: "editor@example.com",
          role: "editor",
          createdAt: "2026-12-22T12:00:00Z",
          updatedAt: "2026-12-22T12:00:00Z",
        },
        hasPublishedDoc: true,
        isLocked: false,
        ...(global
          ? { globalSlug: "common" }
          : { collectionSlug: "pages", id: "page" }),
        initialData: { title: "Source draft" },
        initialState: {},
        lastUpdateTime: 0,
        mostRecentVersionIsAutosaved: false,
        unpublishedVersionCount: 1,
        versionCount: initial,
      };
      render(
        <DocumentInfoProvider {...props}>
          <TranslationVersions />
        </DocumentInfoProvider>,
      );
      fireEvent.click(screen.getByRole("button"));
      expect(screen.getByRole("button").textContent).toBe(String(expected));
    });
  }
}
