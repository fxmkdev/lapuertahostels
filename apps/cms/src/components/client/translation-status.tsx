"use client";

import {
  Button,
  useConfig,
  useDocumentInfo,
  useForm,
  useFormFields,
  useLocale,
  useTranslation,
} from "@payloadcms/ui";
import { useEffect, useId, useRef, useState } from "react";
import { useSearchParams } from "next/navigation";
import { reduceFieldsToValues } from "payload/shared";

import type {
  TranslationsKey,
  TranslationsObject,
} from "../../translations/types";
import type {
  FieldDestination,
  TranslationStatus,
} from "../../translation-status/types";

import { TRANSLATIONS_UPDATED_EVENT } from "../../translation-status/types";
import { navigateToTranslationField } from "./translation-status-navigation";
import styles from "./translation-status.module.css";

export function TranslationStatusPanel() {
  const { id, collectionSlug, globalSlug, lastUpdateTime } = useDocumentInfo();
  const { config } = useConfig();
  const { formRef } = useForm();
  const fields = useFormFields(([fields]) => fields);
  const { code: locale } = useLocale();
  const { t } = useTranslation<TranslationsObject, TranslationsKey>();
  const search = useSearchParams();
  const [result, setResult] = useState<{
    key: string;
    value: TranslationStatus | null;
  }>();
  const [selected, setSelected] = useState(locale);
  const [refresh, setRefresh] = useState(0);
  const [navigationError, setNavigationError] = useState(false);
  const navigation = useRef<AbortController | null>(null);
  const missingId = useId();
  const body = JSON.stringify({
    collection: collectionSlug,
    global: globalSlug,
    id,
    locale,
    currentData: reduceFieldsToValues(fields, true),
  });
  const key = `${body}:${refresh}:${lastUpdateTime}`;
  const updating = result?.key !== key;
  const status = result?.value;
  const targetPath = search.get("translationField");

  useEffect(() => {
    const controller = new AbortController();
    const timer = setTimeout(() => {
      void (async () => {
        try {
          const response = await fetch(
            `${config.routes.api}/translation-status`,
            {
              method: "POST",
              headers: { "Content-Type": "application/json" },
              credentials: "include",
              body,
              signal: controller.signal,
            },
          );
          if (!response.ok) throw new Error("Unable to check translations");
          const value = (await response.json()) as TranslationStatus;
          if (!controller.signal.aborted) setResult({ key, value });
        } catch {
          if (!controller.signal.aborted) setResult({ key, value: null });
        }
      })();
    }, 400);
    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [key, body, config.routes.api]);

  useEffect(() => {
    const update = () => setRefresh((value) => value + 1);
    window.addEventListener(TRANSLATIONS_UPDATED_EVENT, update);
    return () => window.removeEventListener(TRANSLATIONS_UPDATED_EVENT, update);
  }, []);

  useEffect(() => () => navigation.current?.abort(), []);

  function goToField(destination: FieldDestination) {
    navigation.current?.abort();
    const controller = new AbortController();
    navigation.current = controller;
    setNavigationError(false);
    if (formRef.current)
      void navigateToTranslationField(
        formRef.current,
        destination,
        controller.signal,
      ).catch(() => {
        if (!controller.signal.aborted) setNavigationError(true);
      });
  }

  useEffect(() => {
    if (!targetPath || updating || !status || !formRef.current) return;
    const destination = status.locales
      .find((item) => item.code === locale)
      ?.missing.find((field) => field.path === targetPath);
    const url = new URL(window.location.href);
    url.searchParams.delete("translationField");
    window.history.replaceState(window.history.state, "", url);
    if (destination) {
      const controller = new AbortController();
      navigation.current?.abort();
      navigation.current = controller;
      void navigateToTranslationField(
        formRef.current,
        destination,
        controller.signal,
      ).catch(() => {
        if (!controller.signal.aborted) setNavigationError(true);
      });
    }
  }, [targetPath, updating, status, locale, formRef]);

  const active =
    status?.locales.find((item) => item.code === selected) ??
    status?.locales.find((item) => item.code === locale);
  return (
    <section
      className={styles.panel}
      aria-label={t("cmsPlugin:translationStatus:title")}
      aria-busy={updating}
    >
      <h2 className={styles.heading}>
        {t("cmsPlugin:translationStatus:title")}
      </h2>
      <p className={styles.help}>
        {t("cmsPlugin:translationStatus:description")}
      </p>
      <div role="status" className={styles.message}>
        {updating
          ? t(
              status
                ? "cmsPlugin:translationStatus:updating"
                : "cmsPlugin:common:loading",
            )
          : status === null
            ? t("cmsPlugin:translationStatus:failed")
            : null}
      </div>
      {status === null && (
        <Button
          buttonStyle="secondary"
          size="small"
          onClick={() => {
            setResult(undefined);
            setRefresh((value) => value + 1);
          }}
        >
          {t("cmsPlugin:translationStatus:retry")}
        </Button>
      )}
      {status && (
        <>
          <div className={styles.languages}>
            {status.locales.map((item) => (
              <button
                type="button"
                key={item.code}
                aria-expanded={active?.code === item.code}
                aria-controls={missingId}
                disabled={updating}
                className={`${styles.language} ${item.missing.length || !item.available ? styles.incomplete : styles.complete}`}
                onClick={() => setSelected(item.code)}
              >
                {item.label}:{" "}
                {!item.available
                  ? t("cmsPlugin:translationStatus:saveFirst")
                  : item.missing.length
                    ? t("cmsPlugin:translationStatus:missing", {
                        count: item.missing.length,
                      })
                    : `✓ ${t("cmsPlugin:translationStatus:complete")}`}
              </button>
            ))}
          </div>
          <div id={missingId}>
            {active?.available && active.missing.length > 0 && (
              <ul className={styles.missing} aria-label={active.label}>
                {active.missing.map((field) => (
                  <li key={field.path}>
                    {active.code === locale ? (
                      <button
                        type="button"
                        disabled={updating}
                        onClick={() => goToField(field)}
                      >
                        {field.label}
                      </button>
                    ) : (
                      <Button
                        buttonStyle="none"
                        el="link"
                        disabled={updating}
                        to={`?${new URLSearchParams({ ...Object.fromEntries(search), locale: active.code, translationField: field.path })}`}
                      >
                        {field.label}
                      </Button>
                    )}
                  </li>
                ))}
              </ul>
            )}
          </div>
        </>
      )}
      {navigationError && (
        <p role="alert">{t("cmsPlugin:translationStatus:navigationFailed")}</p>
      )}
    </section>
  );
}
