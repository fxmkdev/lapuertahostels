import { expect, test } from "vitest";
import { beforeChangeTraverseFields, buildConfig } from "payload";
import type { GroupField, JsonObject, PayloadRequest } from "payload";
import { mongooseAdapter } from "@payloadcms/db-mongodb";
import { lexicalEditor } from "@payloadcms/richtext-lexical";
import { footer } from "./config";

test.each([
  {},
  { newsletter: { show: false } },
  {
    newsletter: {
      show: true,
      title: "Newsletter",
      description: "News from La Puerta",
      emailPlaceholder: "Email",
      buttonLabel: "Subscribe",
    },
  },
])(
  "Payload can validate a Footer update with newsletter state %j",
  async (input) => {
    const config = await buildConfig({
      secret: "footer-test",
      db: mongooseAdapter({ url: "mongodb://127.0.0.1/footer-tests" }),
      editor: lexicalEditor(),
      localization: { locales: ["en", "es"], defaultLocale: "en" },
      collections: [{ slug: "pages", fields: [] }],
      globals: [footer()],
    });
    const global = config.globals.find(({ slug }) => slug === "footer")!;
    const newsletter = global.fields.find(
      (field) => "name" in field && field.name === "newsletter",
    ) as GroupField;
    const data: JsonObject = structuredClone(input);
    const errors: Parameters<typeof beforeChangeTraverseFields>[0]["errors"] =
      [];
    const req = {
      locale: "en",
      payload: { config },
      context: {},
      t: (key: string) => key,
      i18n: { language: "en", t: (key: string) => key },
    } as unknown as PayloadRequest;
    await beforeChangeTraverseFields({
      collection: null,
      context: {},
      data,
      doc: {},
      docWithLocales: {},
      errors,
      fieldLabelPath: "",
      fields: [newsletter],
      global,
      mergeLocaleActions: [],
      operation: "update",
      overrideAccess: true,
      parentIndexPath: "",
      parentPath: "",
      parentSchemaPath: "",
      req,
      siblingData: data,
      siblingDoc: {},
      siblingDocWithLocales: {},
      skipValidation: false,
    });
    expect(errors).toEqual([]);
    if (input.newsletter?.show) {
      expect(data.newsletter).toMatchObject(input.newsletter);
    }
  },
);

test("newsletter fields follow their sibling show flag", () => {
  const newsletter = footer().fields.find(
    (field) => "name" in field && field.name === "newsletter",
  ) as GroupField;
  for (const field of newsletter.fields) {
    const condition = field.admin?.condition;
    if (!condition) continue;
    const options: Parameters<typeof condition>[2] = {
      blockData: {},
      operation: "update",
      path: [],
      user: null,
    };
    expect(condition({}, { show: true }, options)).toBe(true);
    expect(condition({}, { show: false }, options)).toBe(false);
    expect(condition({}, {}, options)).toBe(false);
  }
});
