import type { Banner, Brand } from "@lapuertahostels/payload-types";
import { redirect } from "react-router";
import { getBanner } from "~/cms-data.server";
import { getHeaderLocale } from "~/i18next.server";
import {
  getPreviewBrandHref,
  isSharedPreview,
  selectPreviewBrand,
} from "./shared-preview";

export async function loadSharedPreview(
  request: Request,
  url: URL,
  locale: string,
  allBrands: Brand[],
  isAuthorized: boolean,
) {
  const preview = url.searchParams.get("preview");
  if (!isSharedPreview(preview)) return null;
  const brand = selectPreviewBrand(
    allBrands,
    preview!,
    url.searchParams.get("previewBrand"),
  );
  if (!brand) throw new Error("Brand not found");
  const href = getPreviewBrandHref(brand, locale, url.search);
  if (isAuthorized && href && url.pathname !== new URL(href, url).pathname)
    throw redirect(href);
  const bannerId = preview!.startsWith("banners/") ? preview!.slice(8) : null;
  const banner = bannerId
    ? await getBanner(request, bannerId, locale).catch((error: unknown) => {
        if (!(error instanceof Response) || error.status !== 404) throw error;
        // No draft content crosses the server loader. The authenticated CMS bridge
        // bootstraps a never-published banner into this document-identity shell.
        return { id: bannerId } as Banner;
      })
    : null;
  return { brand, banner };
}

export async function getPreviewAdminLocale(
  request: Request,
  url: URL,
  isContentPreview: boolean,
  isMaintenance: boolean,
) {
  if (!isContentPreview && !isMaintenance) return undefined;
  const requested = url.searchParams.get("adminLng");
  if (isContentPreview && (requested === "en" || requested === "es"))
    return requested;
  return getHeaderLocale(request);
}
