import type { Access, PayloadRequest, Plugin, Where } from "payload";
import { Forbidden } from "payload";

import { canManageContent } from "./access-control";

export const editorialCollections = new Set(["pages", "brands", "banners"]);
export const editorialGlobals = new Set(["common", "footer"]);
export const publishedOnly: Where = { _status: { equals: "published" } };

export const readEditorialContent: Access = ({ req }) =>
  canManageContent({ req }) ? true : publishedOnly;

export function isDraftSave(req: PayloadRequest, slug: string) {
  return req.context?.[`editorialDraft:${slug}`] === true;
}

/** Record Payload's operation flag: unpublishing is a write to the live document. */
function trackDraft(
  req: PayloadRequest,
  slug: string,
  args: { draft?: boolean; data?: Record<string, unknown> },
) {
  req.context[`editorialDraft:${slug}`] =
    args.draft === true && args.data?._status !== "published";
}

export const editorialDraftsPlugin: Plugin = (config) => {
  if (config.localization) {
    config.localization.defaultLocalePublishOption = "active";
  }
  for (const collection of config.collections ?? []) {
    if (!editorialCollections.has(collection.slug)) continue;
    collection.versions = {
      maxPerDoc: 100,
      drafts: { autosave: { interval: 800 } },
    };
    collection.access = {
      ...collection.access,
      read: readEditorialContent,
      readVersions: canManageContent,
    };
    collection.hooks = {
      ...collection.hooks,
      beforeOperation: [
        ({ args, operation, overrideAccess, req }) => {
          if (
            operation === "read" &&
            !overrideAccess &&
            !canManageContent({ req })
          ) {
            if ("data" in args && args.data) throw new Forbidden(req.t);
            // Public callers cannot opt into the versions query with draft=true.
            args.draft = false;
          }
          if (
            operation === "create" ||
            operation === "update" ||
            operation === "restoreVersion"
          ) {
            trackDraft(req, collection.slug, args);
          }
          return args;
        },
        ...(collection.hooks?.beforeOperation ?? []),
      ],
    };
  }
  for (const global of config.globals ?? []) {
    if (!editorialGlobals.has(global.slug)) continue;
    global.versions = {
      max: 100,
      drafts: { autosave: { interval: 800 } },
    };
    global.access = {
      ...global.access,
      read: readEditorialContent,
      readVersions: canManageContent,
    };
    global.hooks = {
      ...global.hooks,
      beforeOperation: [
        ({ args, operation, req }) => {
          if (operation === "read" && args.data && !canManageContent({ req }))
            throw new Forbidden(req.t);
          if (operation === "update" || operation === "restoreVersion")
            trackDraft(req, global.slug, args);
          return args;
        },
        ...(global.hooks?.beforeOperation ?? []),
      ],
    };
  }
  return config;
};
