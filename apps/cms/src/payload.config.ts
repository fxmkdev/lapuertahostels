import path from "path";
import { mediaStorageFromEnv } from "./media/storage";

import { mongooseAdapter } from "@payloadcms/db-mongodb";
import { buildConfig } from "payload";

import type { Config } from "./payload-types";
import { translations } from "./translations";
import { fileURLToPath } from "url";

import { en } from "@payloadcms/translations/languages/en";
import { es } from "@payloadcms/translations/languages/es";
import { resendAdapter } from "@payloadcms/email-resend";
import { cmsPlugin } from "./index";
import { RoomListBlock } from "./blocks/room-list/config";
import { AccommodationSelectorBlock } from "./blocks/accommodation-selector/config";
import { footer } from "./globals/footer/config";
import { additionalUiLabelFields } from "./ui-labels";
import { frontendCacheInvalidationPlugin } from "./plugins/frontend-cache-invalidation";
import { editorialDraftsPlugin } from "./common/editorial-drafts";

const filename = fileURLToPath(import.meta.url);
const dirname = path.dirname(filename);

declare module "payload" {
  // eslint-disable-next-line @typescript-eslint/no-empty-object-type
  export interface GeneratedTypes extends Config {}
}

export default buildConfig({
  secret: process.env.PAYLOAD_SECRET!,
  admin: {
    meta: {
      titleSuffix: " · La Puerta Hostels Admin",
      icons: [
        {
          rel: "icon",
          type: "image/vnd.microsoft.icon",
          url: "/assets/favicon.ico",
          sizes: "48x48",
        },
      ],
    },
    components: {
      graphics: {
        Logo: "/src/components/logo#Logo",
        Icon: "/src/components/logo#LogoSmall",
      },
    },
  },
  typescript: {
    outputFile: path.resolve(dirname, "./payload-types.ts"),
    declare: false,
  },
  plugins: [
    cmsPlugin({
      additionalContentBlocks: [RoomListBlock, AccommodationSelectorBlock],
      additionalUiLabelFields,
      mediaStorage: mediaStorageFromEnv(),
      deeplApiKey: process.env.DEEPL_API_AUTH_KEY,
      openaiApiKey: process.env.OPENAI_API_KEY,
      publicMediaBaseUrl: process.env.MEDIA_PUBLIC_BASE_URL,
      livePreviewBaseUrl: process.env.LIVE_PREVIEW_URL,
      serverUrl: process.env.SERVER_URL,
      e2eTestsApiKey: process.env.E2E_TESTS_API_KEY,
      themeColors: [
        { label: { en: "Puerta", es: "Puerta" }, value: "puerta" },
        { label: { en: "Aqua", es: "Aqua" }, value: "aqua" },
        { label: { en: "Azul", es: "Azul" }, value: "azul" },
      ],
    }),
    editorialDraftsPlugin,
    frontendCacheInvalidationPlugin({
      url: process.env.FRONTEND_CACHE_INVALIDATION_URL,
      secret: process.env.CMS_CACHE_INVALIDATION_SECRET,
    }),
  ],
  db: mongooseAdapter({
    afterOpenConnection: async (adapter) => {
      // Mongoose normally initializes in the background and ignores index errors.
      // Wait for that work to settle before transactions, preserving that policy.
      await Promise.allSettled(
        [
          ...Object.values(adapter.collections),
          ...Object.values(adapter.versions),
          adapter.globals,
        ].map((model) => model.init()),
      );
    },
    url: process.env.DATABASE_URI!,
  }),
  globals: [footer(process.env.LIVE_PREVIEW_URL)],
  i18n: { supportedLanguages: { en, es }, translations },
  email: resendAdapter({
    defaultFromAddress: "no-reply@admin.lapuertahostels.co",
    defaultFromName: "La Puerta Hostels Admin",
    apiKey: process.env.RESEND_API_KEY!,
  }),
});
