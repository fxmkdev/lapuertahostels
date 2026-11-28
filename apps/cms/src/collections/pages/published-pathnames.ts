import type { JsonObject, PayloadRequest } from "payload";

export type PublishedPage = {
  id: string;
  brand?: unknown;
  pathname?: Record<string, string>;
};

export async function createPublishedPathRedirects(
  req: PayloadRequest,
  id: string,
) {
  const previous = req.context[`publishedPage:${id}`] as
    | PublishedPage
    | undefined;
  if (!previous?.pathname) return;
  const live = await req.payload.db.findOne<JsonObject & PublishedPage>({
    collection: "pages",
    req,
    where: {
      and: [{ id: { equals: id } }, { _status: { equals: "published" } }],
    },
  });
  if (!live?.pathname) return;
  for (const [locale, pathname] of Object.entries(previous.pathname)) {
    if (
      typeof pathname !== "string" ||
      !pathname ||
      pathname === live.pathname[locale] ||
      !live.pathname[locale]
    )
      continue;
    const existing = await req.payload.find({
      collection: "redirects",
      depth: 0,
      limit: 1,
      pagination: false,
      req,
      where: { fromPathname: { equals: pathname } },
    });
    if (existing.totalDocs) continue;
    await req.payload.create({
      collection: "redirects",
      data: { fromPathname: pathname, to: { page: id } },
      req,
    });
  }
}
