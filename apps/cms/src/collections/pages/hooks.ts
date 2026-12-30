import type { CollectionConfig } from "payload";

import { getPageBrandId, syncBrandHomeLink } from "../brands/home-link";
import { startPageTransaction } from "./start-transaction";
import { isDraftSave } from "../../common/editorial-drafts";
import {
  createPublishedPathRedirects,
  type PublishedPage,
} from "./published-pathnames";

export function pageHooks(): CollectionConfig["hooks"] {
  return {
    beforeValidate: [startPageTransaction],
    beforeChange: [
      async ({ data, originalDoc, req }) => {
        if (!isDraftSave(req, "pages") && originalDoc?.id) {
          // previousDoc is the newest draft, not necessarily the live document.
          req.context[`publishedPage:${originalDoc.id}`] =
            await req.payload.db.findOne({
              collection: "pages",
              req,
              where: {
                and: [
                  { id: { equals: originalDoc.id } },
                  { _status: { equals: "published" } },
                ],
              },
            });
        }
        return data;
      },
    ],
    afterChange: [
      async ({ data, doc, operation, previousDoc, req }) => {
        if (isDraftSave(req, "pages")) return;
        if (operation !== "create" && operation !== "update") {
          return;
        }

        const brandId = getPageBrandId(doc as Record<string, unknown>);
        const published = req.context[`publishedPage:${doc.id}`] as
          | PublishedPage
          | undefined;
        if (data.pathname_createRedirect !== false) {
          await createPublishedPathRedirects(req, doc.id);
        }
        const previousBrandId = getPageBrandId(
          (published ?? previousDoc ?? {}) as Record<string, unknown>,
        );

        if (brandId) {
          await syncBrandHomeLink({ brandId, req });
        }

        if (previousBrandId && previousBrandId !== brandId) {
          await syncBrandHomeLink({ brandId: previousBrandId, req });
        }
      },
    ],
    afterDelete: [
      async ({ doc, req }) => {
        const brandId = getPageBrandId(doc as Record<string, unknown>);

        if (brandId) {
          await syncBrandHomeLink({ brandId, req });
        }
      },
    ],
  };
}
