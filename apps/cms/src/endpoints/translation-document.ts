import type { JsonObject, Payload, PayloadRequest, TypedLocale } from "payload";
import { isDeepStrictEqual } from "node:util";
import {
  APIError,
  commitTransaction,
  initTransaction,
  killTransaction,
} from "payload";
import { hasDraftsEnabled } from "payload/shared";

import { createIsolatedLocalRequest } from "../collections/brands/root-path";
import type { TranslationTarget } from "./translation-request";

export function translationUsesDrafts(
  req: PayloadRequest,
  target: TranslationTarget,
) {
  const config = target.collection
    ? req.payload.collections[target.collection].config
    : req.payload.globals.config.find(
        (global) => global.slug === target.global,
      )!;
  return hasDraftsEnabled(config);
}

export async function readTranslationDocument(
  req: PayloadRequest,
  target: TranslationTarget,
  locale: TypedLocale | "all" = "all",
) {
  const options = {
    depth: 0,
    draft: translationUsesDrafts(req, target),
    fallbackLocale: false as const,
    locale,
    overrideAccess: false,
    req: createIsolatedLocalRequest(req),
  };
  return (target.collection
    ? await req.payload.findByID({
        ...options,
        collection: target.collection,
        id: target.id!,
      })
    : await req.payload.findGlobal({
        ...options,
        slug: target.global!,
      })) as unknown as JsonObject;
}

/** Payload merges locales; supply only the changed top-level field, preserving row IDs. */
export function translatedFieldData(
  document: JsonObject,
  fieldPath: string,
  value: unknown,
) {
  const segments = fieldPath.split(".");
  const data = structuredClone(document);
  let parent: Record<string, unknown> = data;
  for (const segment of segments.slice(0, -1)) {
    const child = parent[segment];
    if (!child || typeof child !== "object") {
      throw new APIError(
        "The translated field no longer exists. Reload and retry.",
        409,
      );
    }
    parent = child as Record<string, unknown>;
  }
  parent[segments.at(-1)!] = value;
  return { [segments[0]]: data[segments[0]] };
}

export async function saveTranslations(
  req: PayloadRequest,
  target: TranslationTarget,
  original: JsonObject,
  translations: { locale: TypedLocale; value: unknown }[],
) {
  const transactionReq = createIsolatedLocalRequest(req);
  const ownsTransaction = await initTransaction(transactionReq);
  if (!(await transactionReq.transactionID)) {
    throw new APIError(
      "Translation requires database transactions. Please retry later.",
      503,
    );
  }
  try {
    const latest = await readTranslationDocument(transactionReq, target);
    if (!isDeepStrictEqual(latest, original)) {
      throw new APIError(
        "Content changed while translating. Reload translations and retry.",
        409,
      );
    }
    const draft = translationUsesDrafts(req, target);
    // Sequential writes share the same transaction and always merge with its latest draft.
    for (const { locale, value } of translations) {
      const current = await readTranslationDocument(
        transactionReq,
        target,
        locale,
      );
      const data = {
        ...translatedFieldData(current, target.fieldPath, value),
        ...(draft ? { _status: "draft" as const } : {}),
      };
      const options = {
        data,
        draft,
        locale,
        overrideAccess: false,
        overrideLock: false,
        req: createIsolatedLocalRequest(transactionReq),
      };
      if (target.collection) {
        await req.payload.update({
          ...options,
          collection: target.collection,
          id: target.id!,
        });
      } else {
        await req.payload.updateGlobal({
          ...options,
          data: data as Parameters<Payload["updateGlobal"]>[0]["data"],
          slug: target.global!,
        });
      }
    }
    if (ownsTransaction) await commitTransaction(transactionReq);
  } catch (error) {
    if (ownsTransaction) await killTransaction(transactionReq);
    if (
      error &&
      typeof error === "object" &&
      "code" in error &&
      error.code === 112
    ) {
      throw new APIError(
        "Content changed while translating. Reload translations and retry.",
        409,
      );
    }
    throw error;
  }
}
