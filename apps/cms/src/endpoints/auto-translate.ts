import type {} from "@payloadcms/db-mongodb";
import type { SerializedEditorState } from "@payloadcms/richtext-lexical/lexical";
import type { SourceLanguageCode, TargetLanguageCode } from "deepl-node";
import type { Endpoint, TypedLocale } from "payload";

import { convertHTMLToLexical } from "@payloadcms/richtext-lexical";
import { convertLexicalToHTML } from "@payloadcms/richtext-lexical/html";
import { JSDOM } from "jsdom";
import { addLocalesToRequestFromData } from "payload";

import { canManageContent } from "../common/access-control";
import { getEditorConfig } from "../common/editor";
import { translate } from "../common/translation";
import { getValueByPath } from "../common/utils";
import {
  readTranslationDocument,
  saveTranslations,
} from "./translation-document";
import {
  getTranslationTarget,
  isResponse,
  parseTargetLocaleCodes,
} from "./translation-request";

export const autoTranslateEndpoint: Endpoint = {
  handler: async (req) => {
    if (!req.user) {
      return new Response(null, { status: 401, statusText: "Unauthorized" });
    }

    if (!canManageContent({ req })) {
      return new Response(null, { status: 403, statusText: "Forbidden" });
    }

    if (!req.json) {
      throw new Error("No JSON body");
    }

    const target = getTranslationTarget(req);
    if (isResponse(target)) {
      return target;
    }

    const originalDoc = await readTranslationDocument(req, target);
    if (!originalDoc) {
      throw new Error("Document not found");
    }

    addLocalesToRequestFromData(req);

    if (!req.locale || req.locale === "all") {
      return new Response("Concrete locale required (cannot be 'all')", {
        status: 400,
        statusText: "Bad Request",
      });
    }

    const textInAllLocales = getValueByPath(originalDoc, target.fieldPath) as
      | null
      | Record<string, SerializedEditorState | string>
      | undefined;

    const originalText = textInAllLocales && textInAllLocales[req.locale];

    if (!originalText) {
      console.log("Text not available in current locale");
      return new Response(null, { status: 204 });
    }

    const configuredLocales = await req.payload.find({
      collection: "locale-configs",
      pagination: false,
      req,
    });

    const availableTranslationLocales = configuredLocales.docs
      .map((l) => l.id)
      .filter((l) => l !== req.locale);

    const targetLocaleCodes = parseTargetLocaleCodes({
      availableTranslationLocales,
      body: await req.json(),
    });
    if (isResponse(targetLocaleCodes)) {
      return targetLocaleCodes;
    }

    console.log(`Translation locales: ${availableTranslationLocales}`);
    console.log(`Target locales: ${targetLocaleCodes}`);

    const isRichText = typeof originalText !== "string";
    const editorConfig = isRichText
      ? await getEditorConfig(req.payload.config)
      : undefined;

    const sourceLanguageCode = getDeepLSourceLanguageCode(req.locale);
    const promises = await Promise.allSettled(
      targetLocaleCodes.map(async (tl) => {
        try {
          const resultText = (
            await translate(
              isRichText
                ? convertLexicalToHTML({ data: originalText })
                : originalText,
              sourceLanguageCode,
              getDeepLTargetLanguageCode(tl),
              isRichText,
            )
          ).text;

          const value = isRichText
            ? convertHTMLToLexical({
                editorConfig: editorConfig!,
                html: resultText,
                JSDOM,
              })
            : resultText;
          return { locale: tl, value };
        } catch (e) {
          console.error(`Failed to translate to ${tl}: ${e}`);
          throw e;
        }
      }),
    );

    if (promises.some((p) => p.status === "rejected")) {
      throw new Error("Some texts failed to translate");
    }

    const translations = promises.flatMap((result) =>
      result.status === "fulfilled" ? [result.value] : [],
    );
    await saveTranslations(req, target, originalDoc, translations);

    console.log("Text translated successfully");

    return new Response(null, { status: 204 });

    function getDeepLSourceLanguageCode(sourceLocaleCode: TypedLocale) {
      const sourceLocale = configuredLocales.docs.find(
        (l) => l.id === sourceLocaleCode,
      );
      if (!sourceLocale) {
        throw new Error(
          `Source locale ${sourceLocaleCode} not found in configured locales`,
        );
      }

      if (!sourceLocale.deeplSourceLanguage) {
        throw new Error(
          `Source locale ${sourceLocaleCode} does not have a DeepL source language configured`,
        );
      }

      return sourceLocale.deeplSourceLanguage as SourceLanguageCode;
    }

    function getDeepLTargetLanguageCode(targetLocaleCode: TypedLocale) {
      const targetLocale = configuredLocales.docs.find(
        (l) => l.id === targetLocaleCode,
      );
      if (!targetLocale) {
        throw new Error(
          `Target locale ${targetLocaleCode} not found in configured locales`,
        );
      }

      if (!targetLocale.deeplTargetLanguage) {
        throw new Error(
          `Source locale ${targetLocaleCode} does not have a DeepL target language configured`,
        );
      }

      return targetLocale.deeplTargetLanguage as TargetLanguageCode;
    }
  },
  method: "post",
  path: "/auto-translate",
};
