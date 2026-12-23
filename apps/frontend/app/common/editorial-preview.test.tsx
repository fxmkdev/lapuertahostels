import { render, screen } from "@testing-library/react";
import { I18nextProvider } from "react-i18next";
import { expect, test, vi } from "vitest";
import { fetchMock, i18n, sendUpdate } from "./live-preview.test-helpers";
import { EditorialPreview, isEditorialPreview } from "./editorial-preview";

vi.mock("react-router", () => ({
  useRouteLoaderData: () => ({
    brand: { id: "puerta", name: "Published brand" },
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

test("a preview URL without a CMS window cannot load unpublished content", async () => {
  vi.stubGlobal("opener", null);
  render(
    <I18nextProvider i18n={i18n}>
      <EditorialPreview path="pages/page-one" />
    </I18nextProvider>,
  );
  expect(await screen.findByRole("alert")).toHaveTextContent(
    "Could not connect",
  );
  expect(screen.queryByRole("article")).not.toBeInTheDocument();
  expect(fetchMock).not.toHaveBeenCalled();
});

test.each([
  "pages/",
  "pages/id?draft=true",
  "users/id",
  "brands/id/extra",
  "pages/id#fragment",
])("rejects malformed preview identifier %s", (path) => {
  expect(isEditorialPreview(path)).toBe(false);
});
