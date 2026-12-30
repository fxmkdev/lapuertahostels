import type { Brand } from "@lapuertahostels/payload-types";
import { render, screen } from "@testing-library/react";
import { createInstance } from "i18next";
import { I18nextProvider } from "react-i18next";
import { MemoryRouter } from "react-router";
import { expect, test, vi } from "vitest";
import { brand as makeBrand } from "~/common/cms-data.builders";
import { ThemeProvider } from "~/themes";
import { Footer } from "./footer";

vi.mock("~/common/brand-logo", () => ({
  BrandLogo: ({ brand }: { brand: Brand }) => <span>{brand.name}</span>,
}));
const i18n = createInstance();
await i18n.init({ lng: "en", resources: { en: { translation: {} } } });

test.each([false, true])(
  "footer renders with Puerta published=%s",
  (published) => {
    const brand = makeBrand({
      id: "azul",
      name: "Published Azul",
      rootPath: "/azul",
    });
    const puerta = makeBrand({
      id: "puerta",
      name: "Published Puerta",
      rootPath: "/",
    });
    render(
      <I18nextProvider i18n={i18n}>
        <MemoryRouter>
          <ThemeProvider themeColor="azul">
            <Footer
              brand={brand}
              allBrands={published ? [puerta, brand] : [brand]}
              content={{ id: "footer" }}
            />
          </ThemeProvider>
        </MemoryRouter>
      </I18nextProvider>,
    );
    expect(
      screen.getByRole("link", {
        name: published ? "Published Puerta" : "Published Azul",
      }),
    ).toHaveAttribute("href", published ? "/en" : "/en/azul");
  },
);
