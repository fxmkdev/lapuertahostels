import type {
  CollectionSlug,
  GlobalSlug,
  JsonObject,
  Payload,
  PayloadRequest,
} from "payload";
import { saveVersion } from "payload";
import { editorialCollections, editorialGlobals } from "./editorial-drafts";

type ExistingDocument = JsonObject & {
  id: string;
  _status?: string;
  createdAt?: string;
  updatedAt?: string;
};

/** Adapter writes deliberately avoid editorial validation/hooks and preserve legacy data. */
export async function initializeEditorialDrafts(
  payload: Payload,
  req: PayloadRequest,
) {
  let initialized = 0;
  for (const slug of editorialCollections) {
    const collection = slug as CollectionSlug;
    const { docs } = await payload.db.find<ExistingDocument>({
      collection,
      limit: 0,
      pagination: false,
      req,
    });
    for (const document of docs) {
      if (!document._status) {
        await payload.db.updateOne({
          collection,
          id: document.id,
          data: { _status: "published", updatedAt: document.updatedAt ?? null },
          req,
        });
        document._status = "published";
        initialized++;
      }
      const history = await payload.db.countVersions({
        collection,
        where: { parent: { equals: document.id } },
        req,
      });
      if (history.totalDocs === 0) {
        await saveVersion({
          collection: payload.collections[collection].config,
          docWithLocales: document,
          id: document.id,
          payload,
          req,
        });
      }
    }
  }
  for (const slug of editorialGlobals) {
    const global = slug as GlobalSlug;
    const document = await payload.db.findGlobal<ExistingDocument>({
      slug,
      req,
    });
    if (!document || !document.id) continue;
    if (!document._status) {
      await payload.db.updateGlobal({
        slug,
        data: { _status: "published", updatedAt: document.updatedAt ?? null },
        req,
      });
      document._status = "published";
      initialized++;
    }
    const history = await payload.db.countGlobalVersions({
      global,
      req,
      // An explicit predicate uses countDocuments; MongoDB forbids estimated
      // counts inside the migration transaction. Every native version has an ID.
      where: { id: { exists: true } },
    });
    if (history.totalDocs === 0) {
      const config = payload.globals.config.find(
        (item) => item.slug === global,
      )!;
      await saveVersion({
        global: config,
        docWithLocales: document,
        payload,
        req,
      });
    }
  }
  return initialized;
}
