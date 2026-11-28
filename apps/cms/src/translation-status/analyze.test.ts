import type { Field, PayloadRequest } from "payload";

import { describe, expect, it } from "vitest";

import { analyzeTranslations, hasContent, projectLocale } from "./analyze";

const req = {
  user: { role: "editor" },
  i18n: { language: "en" },
} as PayloadRequest;
const locales = [
  { code: "en", label: "English" },
  { code: "es", label: "Español" },
];
const fields: Field[] = [
  { type: "text", name: "title", localized: true, required: true },
  { type: "text", name: "unused", localized: true },
  {
    type: "tabs",
    tabs: [
      {
        label: "Content",
        fields: [
          {
            type: "blocks",
            name: "content",
            blocks: [
              {
                slug: "Text",
                labels: { singular: "Text block", plural: "Text blocks" },
                fields: [
                  {
                    type: "text",
                    name: "caption",
                    label: "Caption",
                    localized: true,
                  },
                  {
                    type: "richText",
                    name: "body",
                    label: "Body",
                    localized: true,
                    required: true,
                  },
                  {
                    type: "group",
                    name: "cta",
                    fields: [
                      { type: "checkbox", name: "show" },
                      {
                        type: "text",
                        name: "label",
                        localized: true,
                        required: true,
                        admin: { condition: (_, siblings) => siblings.show },
                      },
                    ],
                  },
                ],
              },
            ],
          },
        ],
      },
      {
        name: "seo",
        label: "SEO",
        fields: [{ type: "textarea", name: "description", localized: true }],
      },
    ],
  },
  {
    type: "text",
    name: "hidden",
    localized: true,
    required: true,
    admin: { hidden: true },
  },
];
const rich = (text: string) => ({
  root: {
    type: "root",
    children: [{ type: "paragraph", children: [{ type: "text", text }] }],
  },
});
const savedData = {
  title: { en: "Title" },
  content: [
    {
      id: "a",
      blockType: "Text",
      caption: { en: "A", es: "" },
      body: { en: rich("A"), es: rich(" ") },
      cta: { show: false },
    },
    {
      id: "b",
      blockType: "Text",
      caption: { en: "", es: "B" },
      body: { en: rich("B"), es: rich("B") },
      cta: { show: false },
    },
  ],
  seo: { description: { en: "Description" } },
};

describe("translation completeness", () => {
  it("projects every tab and field without falling back to English", () => {
    const result = projectLocale(fields, savedData, "es");
    expect(result.title).toBeUndefined();
    expect(result.seo).toEqual({ description: undefined });
    expect((result.content as Record<string, unknown>[])[0].caption).toBe("");
    expect(projectLocale(fields, savedData, "en").title).toBe("Title");
  });

  it("checks required and used optional fields, ignoring hidden and inactive fields", () => {
    const result = analyzeTranslations({
      fields,
      locales,
      savedData,
      currentData: projectLocale(fields, savedData, "en"),
      currentLocale: "en",
      req,
    });
    expect(result.locales[0].missing.map((field) => field.path)).toEqual([
      "content.1.caption",
    ]);
    expect(result.locales[1].missing.map((field) => field.path)).toEqual([
      "title",
      "content.0.caption",
      "content.0.body",
      "seo.description",
    ]);
    expect(result.locales[1].missing[1]).toMatchObject({
      label: "Content › Text block 1 › Caption",
      steps: [
        { kind: "tab", label: "Content" },
        { kind: "row", path: "content", index: 0 },
      ],
    });
  });

  it("compares row IDs after unsaved reordering and ignores new rows in saved languages", () => {
    const currentData = projectLocale(fields, savedData, "en");
    const rows = currentData.content as Record<string, unknown>[];
    currentData.content = [
      rows[1],
      rows[0],
      { id: "new", blockType: "Text", body: rich("New") },
    ];
    const result = analyzeTranslations({
      fields,
      locales,
      savedData,
      currentData,
      currentLocale: "en",
      req,
    });
    expect(result.locales[0].missing.map((field) => field.path)).toEqual([
      "content.0.caption",
    ]);
    expect(result.locales[1].missing.map((field) => field.path)).toEqual([
      "title",
      "content.0.caption",
      "content.0.body",
      "seo.description",
    ]);
  });

  it("checks live values and visibility without overwriting other languages", () => {
    const currentData = projectLocale(fields, savedData, "es");
    currentData.title = "Título";
    const rows = currentData.content as Record<string, unknown>[];
    rows[0].cta = { show: true, label: "" };
    const result = analyzeTranslations({
      fields,
      locales,
      savedData,
      currentData,
      currentLocale: "es",
      req,
    });
    expect(result.locales[1].missing.map((field) => field.path)).toContain(
      "content.0.cta.label",
    );
    expect(result.locales[1].missing.map((field) => field.path)).not.toContain(
      "title",
    );
    expect(result.locales[0].missing.map((field) => field.path)).not.toContain(
      "content.0.cta.label",
    );
    expect(savedData.title).toEqual({ en: "Title" });
  });

  it("checks only the active language until a new document is saved", () => {
    const result = analyzeTranslations({
      fields,
      locales,
      currentData: {},
      currentLocale: "en",
      req,
    });
    expect(result.locales[0]).toMatchObject({
      available: true,
      missing: [{ path: "title" }],
    });
    expect(result.locales[1]).toMatchObject({ available: false, missing: [] });
  });

  it.each([null, undefined, " \n", {}, rich(""), rich("\u00a0")])(
    "treats %j as empty",
    (value) => expect(hasContent(value)).toBe(false),
  );
  it.each(["Text", rich("Text")])("recognizes text content", (value) =>
    expect(hasContent(value)).toBe(true),
  );
});
