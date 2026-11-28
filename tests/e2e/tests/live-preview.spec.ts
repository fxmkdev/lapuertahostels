import { test, expect } from "@playwright/test";
import type { Browser, Page } from "@playwright/test";
import { createId } from "@paralleldrive/cuid2";
import { paragraph, richTextRoot, text } from "@lapuertahostels/rich-text";
import {
  create,
  createPage,
  get,
  ensurePreviewHomepages,
  updateGlobal,
} from "../common/cms";

import {
  getPreviewOrigin,
  verifyBrandContexts,
  verifyFooterScrollContainment,
  verifyCommonScenarios,
  verifyPreviewPopup,
  restoreCommonTab,
} from "../common/live-preview";

test.use({ actionTimeout: 15_000 });

test("previews a never-published page and a draft-only pathname in iframe and popup", async ({
  browser,
  request,
}) => {
  test.setTimeout(90_000);
  const cmsOrigin = new URL(process.env.CMS_BASE_URL!).origin;
  const pathname = `/e2e/${createId()}`;
  const result = await request.post(
    `${cmsOrigin}/api/pages?draft=true&locale=en`,
    {
      data: {
        _status: "draft",
        brand: "puerta",
        pathname,
        title: "Private preview",
        content: [
          {
            blockType: "Story",
            heading: "Unpublished preview heading",
            text: richTextRoot(paragraph(text("Draft body"))),
          },
        ],
      },
    },
  );
  expect(result.ok(), await result.text()).toBe(true);
  const { doc } = await result.json();
  const context = await createCookieContext(browser, cmsOrigin);
  try {
    const page = await context.newPage();
    await page.goto(`${cmsOrigin}/admin/collections/pages/${doc.id}?locale=en`);
    await page
      .getByRole("button", { name: "Live Preview", exact: true })
      .click();
    const preview = page.frameLocator("#live-preview-iframe");
    await expect(
      preview.getByRole("heading", { name: "Unpublished preview heading" }),
    ).toBeVisible({ timeout: 20_000 });
    const popupPromise = page.waitForEvent("popup");
    await page.getByTitle(/^Open in new window$/i).click();
    const popup = await popupPromise;
    await expect(
      popup.getByRole("heading", { name: "Unpublished preview heading" }),
    ).toBeVisible();
    await popup.close();
    const newPathname = `/e2e/${createId()}`;
    expect(
      (
        await request.patch(
          `${cmsOrigin}/api/pages/${doc.id}?draft=true&locale=en`,
          { data: { _status: "draft", pathname: newPathname } },
        )
      ).ok(),
    ).toBe(true);
    await page.reload();
    // Payload restores the open preview preference when reloading the editor.
    await expect(
      page.getByRole("button", { name: /^(Exit )?Live Preview$/ }),
    ).toBeVisible();
    const openPreview = page.getByRole("button", {
      name: "Live Preview",
      exact: true,
    });
    if (await openPreview.isVisible()) await openPreview.click();
    await expect(page.locator("#live-preview-iframe")).toHaveAttribute(
      "src",
      new RegExp(newPathname),
    );
    await expect(
      preview.getByRole("heading", { name: "Unpublished preview heading" }),
    ).toBeVisible();
    const publicPage = await request.get(
      `${process.env.FRONTEND_BASE_URL}/en${newPathname}`,
    );
    expect(publicPage.status()).toBe(404);
    const anonymous = await browser.newContext({ extraHTTPHeaders: {} });
    try {
      const direct = await anonymous.request.get(
        `${process.env.FRONTEND_BASE_URL}/en${newPathname}?preview=pages/${doc.id}`,
      );
      expect(direct.headers()["cache-control"]).toContain("no-store");
      expect(await direct.text()).not.toContain("Unpublished preview heading");
    } finally {
      await anonymous.close();
    }
  } finally {
    await context.close();
  }
});

test("cookie-authenticated CMS populates cross-site iframe and popup previews without saving", async ({
  browser,
}) => {
  test.setTimeout(90_000);
  const cmsOrigin = new URL(process.env.CMS_BASE_URL!).origin;
  const document = await createPage({
    content: [
      {
        blockType: "Story",
        heading: "Saved preview heading",
        text: richTextRoot(paragraph(text("Preview test body"))),
      },
    ],
  });
  const context = await createCookieContext(browser, cmsOrigin);
  try {
    const page = await context.newPage();
    const populations: boolean[] = [];
    page.on("request", (request) => {
      if (
        request.url().startsWith(`${cmsOrigin}/api/pages/${document.id}`) &&
        request.method() === "POST"
      ) {
        populations.push(request.frame() === page.mainFrame());
      }
    });
    await page.goto(`${cmsOrigin}/admin/collections/pages/${document.id}`);
    await page
      .getByRole("button", { name: "Live Preview", exact: true })
      .click();
    const preview = page.frameLocator("#live-preview-iframe");
    await expect(
      preview.getByRole("heading", { name: "Saved preview heading" }),
    ).toBeVisible();
    expect(
      new URL(
        (await page.locator("#live-preview-iframe").getAttribute("src")) ?? "",
      ).origin,
    ).toBe(getPreviewOrigin());

    await expectDirectRequestForbidden(page, cmsOrigin, `pages/${document.id}`);
    populations.length = 0;

    await page
      .locator(".tabs-field__tab-button")
      .filter({ hasText: /^Content$/ })
      .click();
    const showAll = page.getByRole("button", { name: "Show All", exact: true });
    if (await showAll.isVisible()) await showAll.click();
    const heading = page.getByRole("textbox", { name: /^Heading/ });
    await heading.fill("Unsaved iframe heading");
    await expect(
      preview.getByRole("heading", { name: "Unsaved iframe heading" }),
    ).toBeVisible();
    await expect(preview.getByRole("alert")).toHaveCount(0);

    const popupPromise = page.waitForEvent("popup");
    await page.getByTitle(/^Open in new window$/i).click();
    const popup = await popupPromise;
    await expect(
      popup.getByRole("heading", { name: "Unsaved iframe heading" }),
    ).toBeVisible();
    await heading.fill("Unsaved popup heading");
    await expect(
      popup.getByRole("heading", { name: "Unsaved popup heading" }),
    ).toBeVisible();
    await expect(popup.getByRole("alert")).toHaveCount(0);
    expect(populations.length).toBeGreaterThan(0);
    expect(populations.every(Boolean)).toBe(true);
    const saved = await get(`pages/${document.id}?locale=en&depth=0`);
    expect(saved.content[0].heading).toBe("Saved preview heading");
  } finally {
    await context.close();
  }
});

async function createCookieContext(browser: Browser, cmsOrigin: string) {
  const email = `preview-${createId()}@example.com`;
  const password = `Test-${createId()}!`;
  await create("users", { email, password, role: "editor" });
  // Do not inherit the suite's API-key headers: this regression must use only cookies.
  const context = await browser.newContext({ extraHTTPHeaders: {} });
  await context.route("https://fonts.googleapis.com/**", (route) =>
    route.fulfill({ contentType: "text/css", body: "" }),
  );
  await context.route(
    (url) =>
      url.origin !== cmsOrigin &&
      /\.(png|jpe?g|webp|avif|svg)$/.test(url.pathname),
    (route) =>
      route.fulfill({
        path: "assets/logo-puerta-simple.png",
        contentType: "image/png",
      }),
  );
  const login = await context.request.post(`${cmsOrigin}/api/users/login`, {
    data: { email, password },
  });
  expect(login.status()).toBe(200);
  expect(
    (await context.cookies(cmsOrigin)).some(
      (cookie) => cookie.name === "payload-token" && cookie.sameSite === "Lax",
    ),
  ).toBe(true);
  return context;
}

async function expectDirectRequestForbidden(
  page: Page,
  cmsOrigin: string,
  documentPath: string,
) {
  // Prove the original cookie-based cross-site request remains forbidden.
  const frontendOrigin = getPreviewOrigin();
  const frame = page
    .frames()
    .find((frame) => frame.url().startsWith(`${frontendOrigin}/`));
  expect(
    frame,
    "The preview must remain on its configured cross-site origin",
  ).not.toBeNull();
  const directStatus = await frame!.evaluate(
    async ({ cmsOrigin, documentPath }) => {
      const response = await fetch(`${cmsOrigin}/api/${documentPath}`, {
        method: "POST",
        credentials: "include",
        headers: {
          "Content-Type": "application/json",
          "X-Payload-HTTP-Method-Override": "GET",
        },
        body: JSON.stringify({
          data: {},
          depth: 0,
          flattenLocales: false,
          locale: "en",
        }),
      });
      return response.status;
    },
    { cmsOrigin, documentPath },
  );
  expect(directStatus).toBe(403);
}

test.beforeAll(async () => {
  await ensurePreviewHomepages();
});

for (const target of ["banner", "footer", "common"] as const) {
  test(`cookie-authenticated ${target} preview updates iframe and popup without saving`, async ({
    browser,
    request,
  }) => {
    test.setTimeout(120_000);
    const cmsOrigin = new URL(process.env.CMS_BASE_URL!).origin;
    const bannerResponse =
      target === "banner"
        ? await request.post(`${cmsOrigin}/api/banners?draft=true&locale=en`, {
            data: {
              _status: "draft",
              message: "Saved unassigned banner",
              cta: { show: false },
            },
          })
        : null;
    if (bannerResponse)
      expect(bannerResponse.ok(), await bannerResponse.text()).toBe(true);
    const banner = bannerResponse ? (await bannerResponse.json()).doc : null;
    const documentPath = banner ? `banners/${banner.id}` : `globals/${target}`;
    if (target === "footer") {
      await updateGlobal(
        "footer",
        {
          socialLinks: [
            {
              platform: "instagram",
              link: {
                linkType: "custom",
                url: "https://www.instagram.com/example/",
              },
            },
          ],
          copyright: richTextRoot(
            ...Array.from({ length: 24 }, () =>
              paragraph(text("Footer scroll regression content")),
            ),
          ),
        },
        "en",
      );
    }
    const saved = await get(`${documentPath}?locale=en&depth=0`);
    if (banner) {
      const directPreview = await request.get(
        `${getPreviewOrigin()}/en?preview=banners/${banner.id}&skipcache=true`,
        { headers: { Authorization: "", Cookie: "" } },
      );
      expect(directPreview.status()).toBe(200);
      expect(directPreview.headers()["cache-control"]).toContain("no-store");
      expect(await directPreview.text()).not.toContain(
        "Saved unassigned banner",
      );
    }
    const context = await createCookieContext(browser, cmsOrigin);
    try {
      const page = await context.newPage();
      const populations: boolean[] = [];
      page.on("request", (request) => {
        if (
          request.url().startsWith(`${cmsOrigin}/api/${documentPath}`) &&
          request.method() === "POST"
        )
          populations.push(request.frame() === page.mainFrame());
      });
      await page.goto(
        `${cmsOrigin}/admin/${banner ? `collections/banners/${banner.id}` : `globals/${target}`}`,
      );
      const lock = page.getByRole("dialog", { name: "document-locked" });
      if (await lock.isVisible())
        await lock
          .getByRole("button", { name: "Take over", exact: true })
          .click();
      if (target === "common") await restoreCommonTab(page);
      await page
        .getByRole("button", { name: "Live Preview", exact: true })
        .click();
      const preview = page.frameLocator("#live-preview-iframe");
      await expect(preview.getByRole("combobox")).toBeVisible();
      if (target === "common") {
        await expect(preview.getByRole("combobox")).toHaveValue("serverError");
        await page.locator(".tabs-field__tab-button").first().click();
        await expect(preview.getByRole("combobox")).toHaveValue("notFound");
      }
      await expectDirectRequestForbidden(page, cmsOrigin, documentPath);
      populations.length = 0;
      const field =
        target === "banner"
          ? page.getByRole("textbox", { name: /^Message/ })
          : target === "footer"
            ? page.locator('[contenteditable="true"]').first()
            : page.getByRole("textbox", { name: /^Heading/ }).first();
      await field.fill(`Unsaved ${target} iframe`);
      await expect(
        preview.getByText(`Unsaved ${target} iframe`, { exact: true }),
      ).toBeVisible();
      await expect(preview.getByRole("alert")).toHaveCount(0);
      await expect(preview.locator('meta[name="robots"]')).toHaveAttribute(
        "content",
        "noindex, nofollow",
      );
      await expect(preview.locator('script[src="/js/script.js"]')).toHaveCount(
        0,
      );
      if (target === "footer") {
        const populationUrl = `${cmsOrigin}/api/globals/footer`;
        await page.route(populationUrl, (route) =>
          route.request().method() === "POST"
            ? route.fulfill({ status: 403, json: { errors: [] } })
            : route.continue(),
        );
        await field.fill("Rejected unsaved footer edit");
        await expect(preview.getByRole("alert")).toBeVisible();
        await expect(
          preview.getByText("Unsaved footer iframe", { exact: true }),
        ).toBeVisible();
        await verifyFooterScrollContainment(page, preview);
        await page.unroute(populationUrl);
        await field.fill("Unsaved footer iframe");
        await expect(preview.getByRole("alert")).toHaveCount(0);
      }
      if (target === "common") await verifyCommonScenarios(page, preview);
      else await verifyBrandContexts(page, preview, target);
      await verifyPreviewPopup(page, field, target);
      expect(populations.length).toBeGreaterThan(0);
      expect(populations.every(Boolean)).toBe(true);
      expect(await get(`${documentPath}?locale=en&depth=0`)).toEqual(saved);
    } finally {
      await context.close();
    }
  });
}
