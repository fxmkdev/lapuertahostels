import type { JsonObject, PayloadRequest } from "payload";
import { saveVersion } from "payload";

/** Update system-derived data without publishing the editor's pending brand. */
export async function updateDerivedHomeLink(
  req: PayloadRequest,
  brandId: string,
  homeLink: JsonObject,
) {
  const live = await req.payload.db.findOne<JsonObject & { id: string }>({
    collection: "brands",
    req,
    where: {
      and: [{ id: { equals: brandId } }, { _status: { equals: "published" } }],
    },
  });
  if (!live) return;
  const currentLink = (live.homeLink ?? {}) as JsonObject;
  const targetId = homeLink.doc ?? null;
  if (
    (currentLink.doc ?? null) === targetId &&
    (!targetId || currentLink.linkType === "internal")
  )
    return;
  const derivedLink = { ...currentLink, doc: targetId, linkType: "internal" };
  const latest = await req.payload.db.findVersions({
    collection: "brands",
    limit: 1,
    pagination: false,
    sort: "-updatedAt",
    req,
    where: { parent: { equals: brandId } },
  });
  const pending = latest.docs[0]?.version;
  const updated = await req.payload.db.updateOne({
    collection: "brands",
    id: brandId,
    // The Mongo adapter transforms relationship IDs in its input object in place.
    data: { homeLink: structuredClone(derivedLink) },
    req,
  });
  const collection = req.payload.collections.brands.config;
  await saveVersion({
    collection,
    docWithLocales: { ...live, ...updated, homeLink: derivedLink },
    id: brandId,
    payload: req.payload,
    req,
  });
  if (pending?._status === "draft") {
    await saveVersion({
      collection,
      docWithLocales: {
        ...pending,
        homeLink: {
          ...((pending.homeLink as JsonObject) ?? {}),
          doc: targetId,
          linkType: "internal",
        },
      },
      draft: true,
      id: brandId,
      payload: req.payload,
      req,
    });
  }
}
