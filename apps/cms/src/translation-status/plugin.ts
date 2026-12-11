import type { Plugin } from "payload";

import {
  translationStatusCollections,
  translationStatusEndpoint,
  translationStatusGlobals,
} from "./endpoint";

export const translationStatusPlugin: Plugin = (config) => {
  const component =
    "/src/components/client/translation-status#TranslationStatusPanel";
  for (const target of [
    ...(config.collections ?? []).filter((item) =>
      translationStatusCollections.includes(item.slug),
    ),
    ...(config.globals ?? []).filter((item) =>
      translationStatusGlobals.includes(item.slug),
    ),
  ]) {
    // Payload 3 has no configurable beforeFields slot. A nonpersistent UI field
    // puts the panel before the fields while retaining upload/auth controls.
    target.fields = [
      {
        name: "translationStatus",
        type: "ui",
        admin: { components: { Field: component } },
      },
      ...target.fields,
    ];
  }
  return {
    ...config,
    endpoints: [...(config.endpoints ?? []), translationStatusEndpoint],
  };
};
