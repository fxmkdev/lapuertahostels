// @vitest-environment node
import { beforeEach, expect, test, vi } from "vitest";
import type { PayloadRequest } from "payload";
import { autoTranslateEndpoint } from "./auto-translate";

const {
  translate,
  readTranslationDocument,
  saveTranslations,
  convertHTMLToLexical,
} = vi.hoisted(() => ({
  translate: vi.fn(),
  readTranslationDocument: vi.fn(),
  saveTranslations: vi.fn(),
  convertHTMLToLexical: vi.fn(),
}));
vi.mock("../common/translation", () => ({ translate }));
vi.mock("./translation-document", () => ({
  readTranslationDocument,
  saveTranslations,
}));
vi.mock("../common/editor", () => ({
  getEditorConfig: vi.fn().mockResolvedValue({}),
}));
vi.mock("@payloadcms/richtext-lexical", () => ({ convertHTMLToLexical }));
vi.mock("@payloadcms/richtext-lexical/html", () => ({
  convertLexicalToHTML: () => "<p>Source</p>",
}));
vi.mock("payload", () => ({ addLocalesToRequestFromData: () => {} }));
beforeEach(() => vi.clearAllMocks());

function request() {
  return {
    user: { collection: "users", role: "editor" },
    locale: "en",
    searchParams: new URLSearchParams({
      collection: "pages",
      id: "page",
      fieldPath: "title",
    }),
    json: async () => ({ targetLocaleCodes: ["es", "de"] }),
    payload: {
      config: {
        collections: [
          {
            slug: "pages",
            fields: [
              {
                name: "title",
                type: "text",
                admin: {
                  components: {
                    Label: "/src/components/rsc#TranslationsFieldLabel",
                  },
                },
              },
            ],
          },
        ],
      },
      find: async () => ({
        docs: [
          { id: "en", deeplSourceLanguage: "en" },
          { id: "es", deeplTargetLanguage: "es" },
          { id: "de", deeplTargetLanguage: "de" },
        ],
      }),
    },
  } as unknown as PayloadRequest;
}

test("provider failures do not write any selected translations", async () => {
  readTranslationDocument.mockResolvedValue({ title: { en: "Latest draft" } });
  translate
    .mockResolvedValueOnce({ text: "Uno" })
    .mockRejectedValueOnce(new Error("Provider unavailable"));
  await expect(autoTranslateEndpoint.handler(request())).rejects.toThrow(
    "Some texts failed",
  );
  expect(saveTranslations).not.toHaveBeenCalled();
});

test("translates the latest draft source and persists only selected results", async () => {
  const document = {
    title: { en: "Latest draft", es: "Existing" },
    updatedAt: "version",
  };
  readTranslationDocument.mockResolvedValue(document);
  translate
    .mockResolvedValueOnce({ text: "Uno" })
    .mockResolvedValueOnce({ text: "Zwei" });
  const response = await autoTranslateEndpoint.handler(request());
  expect(response.status).toBe(204);
  expect(translate).toHaveBeenNthCalledWith(
    1,
    "Latest draft",
    "en",
    "es",
    false,
  );
  expect(saveTranslations).toHaveBeenCalledWith(
    expect.anything(),
    expect.objectContaining({ collection: "pages", id: "page" }),
    document,
    [
      { locale: "es", value: "Uno" },
      { locale: "de", value: "Zwei" },
    ],
  );
  expect(document.title.es).toBe("Existing");
});

test("converts translated rich text back to Lexical before saving", async () => {
  const lexical = { root: { children: [] } };
  readTranslationDocument.mockResolvedValue({ title: { en: lexical } });
  translate.mockResolvedValue({ text: "<p>Translated</p>" });
  convertHTMLToLexical.mockReturnValue(lexical);
  await autoTranslateEndpoint.handler(request());
  expect(translate).toHaveBeenCalledWith("<p>Source</p>", "en", "es", true);
  expect(saveTranslations.mock.calls[0][3][0].value).toEqual(lexical);
});
