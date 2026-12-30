import type { Endpoint } from "payload";

import { canManageContent } from "../common/access-control";
import { getValueByPath } from "../common/utils";
import { getTranslationTarget, isResponse } from "./translation-request";
import { readTranslationDocument } from "./translation-document";

export const translationsEndpoint: Endpoint = {
  handler: async (req) => {
    if (!req.user) {
      return new Response(null, { status: 401, statusText: "Unauthorized" });
    }

    if (!canManageContent({ req })) {
      return new Response(null, { status: 403, statusText: "Forbidden" });
    }

    const target = getTranslationTarget(req);
    if (isResponse(target)) {
      return target;
    }

    const data = await readTranslationDocument(req, target);

    return new Response(
      JSON.stringify({ value: getValueByPath(data, target.fieldPath) }),
      {
        headers: {
          "content-type": "application/json",
        },
        status: 200,
      },
    );
  },
  method: "get",
  path: "/translations",
};
