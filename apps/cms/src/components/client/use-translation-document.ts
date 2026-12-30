"use client";

import {
  useConfig,
  useDocumentForm,
  useDocumentInfo,
  useLocale,
} from "@payloadcms/ui";
import { hasDraftsEnabled } from "payload/shared";

/** Keep custom translation actions on the same native document form as autosave. */
export function useTranslationDocument() {
  const { config } = useConfig();
  const info = useDocumentInfo();
  const form = useDocumentForm();
  const { code: locale } = useLocale();
  const drafts = !!info.docConfig && hasDraftsEnabled(info.docConfig);
  const path = info.collectionSlug
    ? `${info.collectionSlug}/${info.id}`
    : `globals/${info.globalSlug}`;
  const params = new URLSearchParams({
    locale,
    depth: "0",
    "fallback-locale": "none",
  });
  if (drafts) params.set("draft", "true");
  const url = `${config.routes.api}/${path}?${params}`;

  async function flushDraft() {
    if (!drafts) return true;
    const result = await form.submit({
      action: url,
      method: info.collectionSlug ? "PATCH" : "POST",
      overrides: { _status: "draft" },
      skipValidation: true,
      disableSuccessStatus: true,
    });
    if (!result?.res.ok) return false;
    // Native autosave leaves modified true. No queued autosave should replay stale form data.
    form.setModified(false);
    info.setMostRecentVersionIsAutosaved(false);
    info.setUnpublishedVersionCount((count) => count + 1);
    return true;
  }

  async function refreshDocument(versionCount = 1) {
    const response = await fetch(url, {
      credentials: "same-origin",
      cache: "no-store",
    });
    if (!response.ok) throw new Error("Could not reload translated document");
    const document = await response.json();
    await form.reset(document);
    info.setData(document);
    info.setLastUpdateTime(Date.parse(document.updatedAt));
    if (drafts && versionCount > 0) {
      info.setMostRecentVersionIsAutosaved(false);
      info.setUnpublishedVersionCount((count) => count + versionCount);
      for (let index = 0; index < versionCount; index++)
        info.incrementVersionCount();
    }
  }

  return {
    drafts,
    flushDraft,
    refreshDocument,
    setProcessing: form.setProcessing,
    setModified: form.setModified,
  };
}
