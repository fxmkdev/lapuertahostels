import { XMarkIcon } from "@heroicons/react/20/solid";
import { useTranslation } from "react-i18next";
import { cn } from "~/common/cn";
import { Transition } from "@headlessui/react";
import { useTheme } from "~/themes";
import { type Banner } from "@lapuertahostels/payload-types";
import { getPageLinkHref, PageLink } from "~/common/page-link";
import { useEffect, useState } from "react";
import { isObject } from "~/common/utils";

export type BannerProps = Partial<Banner>;

export function Banner({ id, message, cta }: BannerProps) {
  const { t, i18n } = useTranslation();
  const theme = useTheme();
  const { isVisible, dismiss } = useBannerDismissal(
    { id, message, cta },
    i18n.language,
  );

  return (
    <Transition
      show={isVisible}
      as="div"
      className={cn(
        "flex items-start gap-x-3 px-4 py-2.5 text-sm text-white transition-colors duration-500 ease-linear md:items-center md:gap-x-6 md:px-3.5 md:before:flex-1",
        theme.bannerBackgroundColor,
      )}
      leave="transition-transform ease-out duration-500"
      leaveFrom="translate-y-0"
      leaveTo="-translate-y-full"
    >
      <div className="flex min-h-12 min-w-0 flex-1 flex-wrap items-center gap-x-4 gap-y-2 leading-6 md:block md:min-h-0 md:flex-initial">
        <span className="max-w-full min-w-0">{message}</span>
        {cta?.show && (
          <>
            {" "}
            <span className="mx-1 hidden md:inline">&middot;</span>{" "}
            {isObject(cta?.link) && (
              <PageLink
                link={cta.link}
                className="mobile-touch-target inline-flex max-w-full items-center font-bold after:content-['_→'] hover:underline md:inline md:max-w-none md:text-nowrap"
              >
                {cta.label}
              </PageLink>
            )}
          </>
        )}
      </div>
      <div className="flex shrink-0 justify-end md:flex-1">
        <button
          onClick={dismiss}
          type="button"
          className="mobile-touch-target inline-flex shrink-0 items-center justify-center p-3 focus-visible:outline-offset-[-4px] md:-m-3"
        >
          <span className="sr-only">{t("banner.dismiss")}</span>
          <XMarkIcon className="h-5 w-5 text-white" aria-hidden="true" />
        </button>
      </div>
    </Transition>
  );
}

function useBannerDismissal({ id, message, cta }: BannerProps, locale: string) {
  const storageKey = `lapuertahostels:banner-dismissal:v1:${JSON.stringify([id ?? null, locale])}`;
  const signature = JSON.stringify([
    message ?? "",
    Boolean(cta?.show),
    cta?.show && isObject(cta.link)
      ? [cta.label ?? "", getPageLinkHref(cta.link, locale)]
      : null,
  ]);
  const [dismissal, setDismissal] = useState<{
    key: string;
    signature: string | null;
  }>();

  useEffect(() => {
    let dismissedSignature: string | null = null;
    if (id) {
      try {
        dismissedSignature = window.localStorage.getItem(storageKey);
      } catch {
        // Storage may be blocked; dismissal still works for this mount.
      }
    }
    setDismissal({ key: storageKey, signature: dismissedSignature });
  }, [id, storageKey]);

  function dismiss() {
    setDismissal({ key: storageKey, signature });
    if (id) {
      try {
        window.localStorage.setItem(storageKey, signature);
      } catch {
        // Keep the in-memory dismissal even when storage is unavailable or full.
      }
    }
  }

  return {
    // Wait until hydration has checked storage to avoid flashing dismissed content.
    isVisible:
      dismissal?.key === storageKey && dismissal.signature !== signature,
    dismiss,
  };
}
