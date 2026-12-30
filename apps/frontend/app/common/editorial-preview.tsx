import type {
  Brand,
  Page as PageDocument,
} from "@lapuertahostels/payload-types";
import { useRouteLoaderData } from "react-router";
import { useTranslation } from "react-i18next";
import type { loader as rootLoader } from "~/root";
import { Page } from "~/layout/page";
import { Header } from "~/layout/header";
import { Footer } from "~/layout/footer";
import { ThemeProvider } from "~/themes";
import { OptInLivePreview } from "./live-preview";

// Neutral chrome defaults only; unpublished CMS data still comes from the bridge.
export const previewShellBrand: Brand = {
  id: "puerta",
  name: "",
  logo: "",
  rootPath: "/",
  themeColor: "puerta",
  createdAt: "1970-01-01T00:00:00.000Z",
  updatedAt: "1970-01-01T00:00:00.000Z",
};

export function isEditorialPreview(
  value: string | null | undefined,
): value is string {
  return !!value && /^(pages|brands)\/[^/?#]+$/.test(value);
}

/** The shell contains no draft data. Only the authenticated CMS bridge can populate it. */
export function EditorialPreview({ path }: { path: string }) {
  const root = useRouteLoaderData<typeof rootLoader>("root")!;
  const { t } = useTranslation("admin");
  const id = path.slice(path.indexOf("/") + 1);
  return (
    <OptInLivePreview<Partial<PageDocument & Brand>>
      path={path}
      data={{ id }}
      depth={3}
      bootstrap
    >
      {(document, hasLoaded) => {
        if (!hasLoaded)
          return <p role="status">{t("livePreview.connecting")}</p>;
        const page = path.startsWith("pages/")
          ? (document as PageDocument)
          : typeof document.homeLink?.doc === "object"
            ? (document.homeLink.doc as PageDocument)
            : undefined;
        const candidate = path.startsWith("brands/")
          ? (document as Brand)
          : page?.brand && typeof page.brand === "object"
            ? page.brand
            : root.brand;
        const brand = {
          ...root.brand,
          ...candidate,
          logo: candidate.logo ?? root.brand.logo,
        };
        const brands = root.allBrands
          .filter((item) => item.id !== brand.id)
          .concat(brand);
        return (
          <ThemeProvider themeColor={brand.themeColor}>
            <Header
              brand={brand}
              allBrands={brands}
              publishedLocales={root.publishedLocales}
              onHeightChanged={() => {}}
            />
            <main>{page && <Page content={page} />}</main>
            <Footer brand={brand} allBrands={brands} content={root.footer} />
          </ThemeProvider>
        );
      }}
    </OptInLivePreview>
  );
}
