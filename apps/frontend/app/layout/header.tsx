import type { Brand, LocaleConfig } from "@lapuertahostels/payload-types";
import { Banner } from "./banner";
import type { NavbarProps } from "./navbar/navbar";
import { Navbar } from "./navbar/navbar";
import { isObject } from "~/common/utils";
import { LoadingBar } from "./loading-bar";
import type { ReactNode } from "react";
import { useEffect, useRef, useState } from "react";

type HeaderProps = {
  hasSession?: boolean;
  previewBanner?: boolean;
  brand: Brand;
  allBrands: Brand[];
  publishedLocales: Pick<LocaleConfig, "id" | "displayLabel">[];
  notice?: ReactNode;
} & Pick<NavbarProps, "onHeightChanged">;

export function Header({
  previewBanner = false,
  brand,
  allBrands,
  publishedLocales,
  onHeightChanged,
  notice,
}: HeaderProps) {
  const noticeRef = useRef<HTMLDivElement>(null);
  const [noticeHeight, setNoticeHeight] = useState(0);
  const [navbarHeight, setNavbarHeight] = useState(0);

  useEffect(() => {
    const element = noticeRef.current;
    if (!element) return;
    const observer = new ResizeObserver((entries) => {
      for (const entry of entries) {
        setNoticeHeight(entry.borderBoxSize[0].blockSize);
      }
    });
    observer.observe(element, { box: "border-box" });
    return () => observer.disconnect();
  }, []);

  useEffect(() => {
    onHeightChanged?.(noticeHeight + navbarHeight);
  }, [onHeightChanged, noticeHeight, navbarHeight]);

  return (
    <header className="contents">
      <div ref={noticeRef} className="sticky top-0 z-50">
        {notice}
      </div>
      {isObject(brand.banner) && (
        <Banner
          key={brand.banner.id}
          {...brand.banner}
          id={previewBanner ? undefined : brand.banner.id}
        />
      )}
      <Navbar
        brand={brand}
        allBrands={allBrands}
        publishedLocales={publishedLocales}
        onHeightChanged={setNavbarHeight}
        stickyTopOffset={noticeHeight}
      />
      <LoadingBar />
    </header>
  );
}
