import type { Block, CollectionConfig, Config, Field, Plugin } from "payload";

import { s3Storage } from "@payloadcms/storage-s3";
import { createMediaStore, type MediaStorage } from "./media/storage";
import { publicMediaUrl } from "@lapuertahostels/payload-types";

import { ApiKeys } from "./collections/api-keys/config";
import { Banners } from "./collections/banners/config";
import {
  Brands,
  type BrandThemeColorOption,
} from "./collections/brands/config";
import { LocaleConfigs } from "./collections/locale-configs/config";
import { Media } from "./collections/media/config";
import { MediaCategories } from "./collections/media-categories/config";
import { Pages } from "./collections/pages/config";
import { Redirects } from "./collections/redirects/config";
import { Users } from "./collections/users/config";
import { editor } from "./common/editor";
import { localization } from "./common/localization";
import { initializeOpenAI } from "./common/openai";
import { initializeTranslator } from "./common/translation";
import { autoTranslateEndpoint } from "./endpoints/auto-translate";
import { translationsEndpoint } from "./endpoints/translations";
import { Common } from "./globals/common/config";
import { Settings } from "./globals/settings/config";
import { translations } from "./translations/translations";

export * from "./collections/brands/migrate-home-links-to-root-paths";
export * from "./collections/brands/migrate-theme-colors";
export * from "./collections/media/migrate-categories-to-folders";
export * from "./common/index";
export * from "./fields/index";
export * from "./groups";

export type CmsPluginMediaOrganization = "categories" | "folders" | "none";

type CmsPluginFolderCollection = Omit<CollectionConfig, "trash">;

export type CmsPluginMediaFoldersOptions = {
  browseByFolder?: boolean;
  collectionOverrides?: (({
    collection,
  }: {
    collection: CmsPluginFolderCollection;
  }) => CmsPluginFolderCollection | Promise<CmsPluginFolderCollection>)[];
  collectionSpecific?: boolean;
  debug?: boolean;
  fieldName?: string;
  slug?: string;
};

export type CmsPluginMediaOptions = {
  folders?: CmsPluginMediaFoldersOptions;
  organization?: CmsPluginMediaOrganization;
  retainLegacyCategories?: boolean;
};

export type CmsPluginOptions = {
  additionalContentBlocks?: Block[];
  additionalHeroBlocks?: Block[];
  additionalUiLabelFields?: Field[];
  deeplApiKey?: string;
  e2eTestsApiKey?: string;
  livePreviewBaseUrl?: string;
  media?: CmsPluginMediaOptions;
  mediaStorage: MediaStorage;
  openaiApiKey?: string;
  publicMediaBaseUrl?: string;
  serverUrl?: string;
  themeColors?: BrandThemeColorOption[];
};

export const cmsPlugin =
  ({
    additionalContentBlocks,
    additionalHeroBlocks,
    additionalUiLabelFields,
    deeplApiKey,
    e2eTestsApiKey,
    livePreviewBaseUrl,
    media,
    mediaStorage,
    openaiApiKey,
    publicMediaBaseUrl,
    serverUrl,
    themeColors,
  }: CmsPluginOptions): Plugin =>
  (config: Config) => {
    if (!config.collections) {
      config.collections = [];
    }

    if (deeplApiKey) {
      initializeTranslator({ apiKey: deeplApiKey });
    }

    if (openaiApiKey) {
      initializeOpenAI({ apiKey: openaiApiKey });
    }

    const mediaOrganization = media?.organization ?? "categories";
    const retainLegacyCategories =
      mediaOrganization === "folders" && media?.retainLegacyCategories === true;

    if (mediaOrganization === "folders") {
      const currentFolders =
        config.folders === false ? undefined : config.folders;

      config.folders = {
        ...currentFolders,
        ...media?.folders,
        browseByFolder:
          media?.folders?.browseByFolder ??
          currentFolders?.browseByFolder ??
          true,
      };
    }

    config.collections.push(
      Media({
        generateAltTextOptions: publicMediaBaseUrl
          ? { publicMediaBaseUrl }
          : undefined,
        organization: mediaOrganization,
        retainLegacyCategories,
        serverUrl,
        apiRoute: config.routes?.api,
        mediaStore: createMediaStore(mediaStorage),
      }),
    );
    if (mediaOrganization === "categories" || retainLegacyCategories) {
      config.collections.push(MediaCategories);
    }
    config.collections.push(Users);
    config.collections.push(ApiKeys);
    config.collections.push(LocaleConfigs);
    config.collections.push(Banners(livePreviewBaseUrl));
    config.collections.push(
      Pages({
        additionalContentBlocks,
        additionalHeroBlocks,
        livePreviewBaseUrl,
      }),
    );
    config.collections.push(Redirects);
    config.collections.push(Brands({ livePreviewBaseUrl, themeColors }));

    if (!config.globals) {
      config.globals = [];
    }

    config.globals.push(Settings);
    config.globals.push(
      Common({ additionalUiLabelFields, livePreviewBaseUrl }),
    );

    if (!config.admin) {
      config.admin = {};
    }

    config.admin.user = Users.slug;

    if (!config.admin.components) {
      config.admin.components = {};
    }

    config.admin.components.beforeNavLinks = [
      "/src/components/rsc#VersionInfo",
    ];

    if (!config.admin.livePreview) {
      config.admin.livePreview = {};
    }

    config.admin.livePreview.breakpoints = [
      {
        name: "mobile",
        height: 844,
        label: "Mobile",
        width: 390,
      },
      {
        name: "tablet-portrait",
        height: 1180,
        label: "Tablet (Portrait)",
        width: 820,
      },
      {
        name: "tablet-landscape",
        height: 820,
        label: "Tablet (Landscape)",
        width: 1180,
      },
      {
        name: "desktop",
        height: 900,
        label: "Desktop",
        width: 1440,
      },
    ];

    config.serverURL = serverUrl;
    config.cors = livePreviewBaseUrl ? [livePreviewBaseUrl] : undefined;
    config.csrf = livePreviewBaseUrl ? [livePreviewBaseUrl] : [];

    config.editor = editor();

    if (!config.endpoints) {
      config.endpoints = [];
    }

    config.endpoints.push(translationsEndpoint);
    config.endpoints.push(autoTranslateEndpoint);

    config.localization = localization;

    config.graphQL = { disable: false };

    const incomingOnInit = config.onInit;

    config.onInit = async (payload) => {
      // Ensure we are executing any existing onInit functions before running our own.
      if (incomingOnInit) {
        await incomingOnInit(payload);
      }

      // TODO extend this to allow for configurable default locale
      const localeConfigs = await payload.find({
        collection: "locale-configs",
        limit: 1,
        where: {
          id: {
            equals: "en",
          },
        },
      });

      if (localeConfigs.totalDocs === 0) {
        await payload.create({
          collection: "locale-configs",
          data: {
            displayLabel: "English",
            locale: "en",
          },
        });
      }

      const settings = await payload.findGlobal({ slug: "settings" });
      if (
        !settings?.publishedLocales?.publishedLocales ||
        settings.publishedLocales.publishedLocales.length === 0 ||
        !settings.publishedLocales.fallbackLocale
      ) {
        await payload.updateGlobal({
          slug: "settings",
          data: {
            publishedLocales: {
              fallbackLocale: "en",
              publishedLocales: ["en"],
            },
          },
        });
      }

      if (e2eTestsApiKey) {
        const e2eTestsApiKeysInDb = await payload.find({
          collection: "api-keys",
          where: { role: { equals: "e2e-tests" } },
        });

        if (e2eTestsApiKeysInDb.totalDocs === 0) {
          await payload.create({
            collection: "api-keys",
            data: {
              apiKey: e2eTestsApiKey,
              enableAPIKey: true,
              role: "e2e-tests",
            },
          });
        }
      }
    };

    if (!config.i18n?.translations) {
      config.i18n = { ...config.i18n, translations: {} };
    }

    const supportedLanguages = config.i18n.supportedLanguages
      ? Object.keys(config.i18n.supportedLanguages)
      : ["en"];

    for (const language of supportedLanguages) {
      const key = language as keyof typeof translations;
      config.i18n.translations![key] = {
        ...config.i18n.translations![key],
        ...translations[key],
      };
    }

    return s3Storage({
      bucket: mediaStorage.bucket,
      collections: {
        media: {
          disablePayloadAccessControl: true,
          generateFileURL: ({ filename, prefix }) =>
            publicMediaUrl(
              mediaStorage.publicBaseUrl,
              [prefix, filename].filter(Boolean).join("/"),
            ),
        },
      },
      config: {
        endpoint: mediaStorage.endpoint,
        credentials: {
          accessKeyId: mediaStorage.accessKeyId,
          secretAccessKey: mediaStorage.secretAccessKey,
        },
        region: mediaStorage.region,
      },
    })(config);
  };
