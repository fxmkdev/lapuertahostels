import { render, screen } from "@testing-library/react";
import { I18nextProvider } from "react-i18next";
import { expect, test, vi } from "vitest";
import {
  fetchMock,
  i18n,
  sendUpdate,
  environment,
} from "./live-preview.test-helpers";
import {
  EditorialPreview,
  isEditorialPreview,
  previewShellBrand,
} from "./editorial-preview";

vi.mock("react-router", () => ({
  useRouteLoaderData: () => ({
    brand: previewShellBrand,
    allBrands: [],
    footer: {},
    publishedLocales: [],
  }),
}));
vi.mock("~/layout/header", () => ({
  Header: ({ brand }: { brand: { name: string } }) => (
    <header>{brand.name}</header>
  ),
}));
vi.mock("~/layout/footer", () => ({ Footer: () => <footer /> }));
vi.mock("~/layout/page", () => ({
  Page: ({ content }: { content: { title: string } }) => (
    <article>{content.title}</article>
  ),
}));

test("bootstraps an unpublished page through the authenticated bridge without initial public content", async () => {
  fetchMock.mockResolvedValue(
    Response.json({
      id: "page-one",
      title: "Private draft page",
      brand: { id: "new", name: "Draft brand" },
    }),
  );
  render(
    <I18nextProvider i18n={i18n}>
      <EditorialPreview path="pages/page-one" />
    </I18nextProvider>,
  );
  expect(await screen.findByText("Private draft page")).toBeInTheDocument();
  expect(screen.getByRole("banner")).toHaveTextContent("Draft brand");
  expect(window.fetch).not.toHaveBeenCalled();
  fetchMock.mockResolvedValueOnce(Response.json({}, { status: 403 }));
  await sendUpdate();
  expect(await screen.findByRole("alert")).toBeInTheDocument();
  expect(screen.getByText("Private draft page")).toBeInTheDocument();
});

test.each(["pages/page-one", "brands/brand-one"])(
  "%s loads authenticated draft branding without a published brand",
  async (path) => {
    environment.preview = path;
    const draftBrand = { id: "brand-one", name: "Unpublished brand" };
    const draftPage = {
      id: "page-one",
      title: "Never-published content",
      brand: draftBrand,
    };
    fetchMock.mockResolvedValue(
      Response.json(
        path.startsWith("pages/")
          ? draftPage
          : { ...draftBrand, homeLink: { doc: draftPage } },
      ),
    );
    render(
      <I18nextProvider i18n={i18n}>
        <EditorialPreview path={path} />
      </I18nextProvider>,
    );
    expect(
      await screen.findByText("Never-published content"),
    ).toBeInTheDocument();
    expect(screen.getByRole("banner")).toHaveTextContent("Unpublished brand");
    expect(fetchMock).toHaveBeenCalledWith(path, expect.anything());
    expect(window.fetch).not.toHaveBeenCalled();
  },
);

test.each(["pages/page-one", "brands/brand-one"])(
  "%s without a CMS window cannot load unpublished content",
  async (path) => {
    environment.preview = path;
    vi.stubGlobal("opener", null);
    render(
      <I18nextProvider i18n={i18n}>
        <EditorialPreview path={path} />
      </I18nextProvider>,
    );
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Could not connect",
    );
    expect(screen.queryByRole("article")).not.toBeInTheDocument();
    expect(fetchMock).not.toHaveBeenCalled();
  },
);

test.each([
  "pages/",
  "pages/id?draft=true",
  "users/id",
  "brands/id/extra",
  "pages/id#fragment",
])("rejects malformed preview identifier %s", (path) => {
  expect(isEditorialPreview(path)).toBe(false);
});
