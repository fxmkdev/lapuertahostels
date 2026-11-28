"use client";

import type { StaticLabel } from "payload";

import {
  Drawer,
  FieldLabel,
  useConfig,
  useDocumentInfo,
  useFormModified,
  useFormProcessing,
  useFormBackgroundProcessing,
  useLocale,
  useModal,
  useTranslation,
} from "@payloadcms/ui";
import {
  formatDrawerSlug,
  useDrawerDepth,
} from "@payloadcms/ui/elements/Drawer";

import type {
  TranslationsKey,
  TranslationsObject,
} from "../../translations/types";

import { DrawerContent } from "./translations-drawer-content";
import styles from "./translations-field-label.module.css";
import { useTranslationDocument } from "./use-translation-document";

export { CheckboxInput } from "./translation-checkbox-input";

export type TranslationsFieldLabelClientProps = {
  label?: StaticLabel;
  path?: string;
  required?: boolean;
};

export function TranslationsFieldLabelClient({
  label,
  path,
  required,
}: TranslationsFieldLabelClientProps) {
  const { closeModal, isModalOpen, openModal } = useModal();

  const { id, collectionSlug, globalSlug } = useDocumentInfo();
  const locale = useLocale();
  const isModified = useFormModified();
  const processing = useFormProcessing();
  const saving = useFormBackgroundProcessing();
  const { drafts, flushDraft } = useTranslationDocument();

  const { i18n, t } = useTranslation<TranslationsObject, TranslationsKey>();
  const depth = useDrawerDepth();
  const modalSlug = formatDrawerSlug({
    slug: `translations-${path}`,
    depth,
  });

  const { config } = useConfig();

  if (!config.localization) {
    throw new Error("Localization must be enabled");
  }
  if (typeof id === "number") {
    throw new Error("number ids are not supported");
  }

  const translationsDisabled =
    (collectionSlug && !id) || processing || saving || (!drafts && isModified);

  //  The Label is also rendered in the List view, here without path, see https://payloadcms.com/docs/fields/overview#label
  if (!path) {
    return <FieldLabel label={label} unstyled={true} />;
  }

  return (
    <div className={styles.container}>
      <FieldLabel
        label={label}
        localized={true}
        path={path}
        required={required}
      />
      {path && (
        <>
          <div
            title={
              translationsDisabled
                ? t(
                    drafts
                      ? "cmsPlugin:translations:waitingForDraft"
                      : "cmsPlugin:translations:pleaseSaveYourChangesToEnableAutoTranslate",
                  )
                : undefined
            }
          >
            <button
              className={styles.translationsButton}
              disabled={translationsDisabled}
              onClick={async () => {
                if (await flushDraft()) openModal(modalSlug);
              }}
              type="button"
            >
              {i18n.t("cmsPlugin:translations:translationsButtonLabel")}
            </button>
          </div>
          <Drawer
            slug={modalSlug}
            title={t("cmsPlugin:translations:translationsTitle")}
          >
            {isModalOpen(modalSlug) && (
              <DrawerContent
                collectionSlug={collectionSlug}
                currentLocale={locale}
                fieldPath={path}
                globalSlug={globalSlug}
                id={id}
                locales={config.localization.locales}
                onClose={() => closeModal(modalSlug)}
              />
            )}
          </Drawer>
        </>
      )}
    </div>
  );
}
