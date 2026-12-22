import type { CollectionSlug, Endpoint, GlobalSlug } from "payload";

import { z } from "zod";

import { canManageContent } from "../common/access-control";
import { analyzeTranslations, isRecord } from "./analyze";

const requestSchema = z
  .object({
    collection: z.string().optional(),
    global: z.string().optional(),
    id: z.union([z.string().min(1), z.number()]).optional(),
    locale: z.string(),
    currentData: z.record(z.string(), z.unknown()),
  })
  .refine((body) => Boolean(body.collection) !== Boolean(body.global));

export const translationStatusCollections = [
  "pages",
  "brands",
  "banners",
  "media",
];
export const translationStatusGlobals = ["footer", "common", "settings"];

export const translationStatusEndpoint: Endpoint = {
  path: "/translation-status",
  method: "post",
  handler: async (req) => {
    if (!req.user) return new Response(null, { status: 401 });
    if (!canManageContent({ req })) return new Response(null, { status: 403 });

    const parsed = requestSchema.safeParse(
      await req.json?.().catch(() => null),
    );
    if (!parsed.success)
      return new Response("Invalid translation status request", {
        status: 400,
      });
    const body = parsed.data;
    const config =
      body.collection && translationStatusCollections.includes(body.collection)
        ? req.payload.config.collections.find(
            (config) => config.slug === body.collection,
          )
        : body.global && translationStatusGlobals.includes(body.global)
          ? req.payload.config.globals.find(
              (config) => config.slug === body.global,
            )
          : undefined;
    if (!config)
      return new Response("Invalid translation status target", { status: 400 });

    const configured = await req.payload.find({
      collection: "locale-configs",
      pagination: false,
      depth: 0,
      overrideAccess: false,
      req,
    });
    const locales = configured.docs.map((locale) => ({
      code: locale.locale,
      label: locale.displayLabel,
    }));
    if (!locales.some((locale) => locale.code === body.locale))
      return new Response("Invalid locale", { status: 400 });

    const readOptions = {
      locale: "all" as const,
      fallbackLocale: false as const,
      depth: 0,
      overrideAccess: false,
      req,
    };
    const savedData = body.collection
      ? body.id === undefined
        ? undefined
        : await req.payload.findByID({
            ...readOptions,
            collection: body.collection as CollectionSlug,
            id: body.id,
          })
      : await req.payload.findGlobal({
          ...readOptions,
          slug: body.global as GlobalSlug,
        });

    return Response.json(
      analyzeTranslations({
        fields: config.fields,
        savedData: isRecord(savedData) ? savedData : undefined,
        currentData: body.currentData,
        currentLocale: body.locale,
        locales,
        req,
      }),
      { headers: { "Cache-Control": "no-store" } },
    );
  },
};
