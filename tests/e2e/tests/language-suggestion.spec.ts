import { createId } from "@paralleldrive/cuid2";
import { expect, test, type Locator, type Page } from "@playwright/test";
import { paragraph, richTextRoot, text } from "@lapuertahostels/rich-text";
import { createPage } from "../common/cms";
import { openMenu } from "../common/menu";

test.use({ locale: "es-MX" });

test.beforeEach(async ({ page }) => {
  await page.context().setExtraHTTPHeaders({});
  await page.route("https://fonts.googleapis.com/**", (route) =>
    route.fulfill({ contentType: "text/css", body: "" }),
  );
});

async function translatedPage(scrollable = false) {
  const id = createId();
  const pathnames = { en: `/e2e/${id}/contact`, es: `/e2e/${id}/contacto` };
  const page = await createPage(
    {
      title: "Language offer destination",
      hero: [{ blockType: "HeroHeading", heading: "The same destination" }],
      content: [
        {
          blockType: "LeadText",
          elementId: "directions",
          text: richTextRoot(
            paragraph(text("Directions")),
            ...(scrollable
              ? Array.from({ length: 50 }, () =>
                  paragraph(
                    text("More information about reaching the hostel."),
                  ),
                )
              : []),
          ),
        },
      ],
    },
    pathnames,
  );
  return { ...page, pathnames };
}

async function expectNoOffer(page: Page, language = "English") {
  // Opening a menu proves hydration completed before asserting absence.
  await openMenu(
    page,
    language,
    language === "English" ? "Español" : "English",
  );
  await page.keyboard.press("Escape");
  await expect(page.getByRole("complementary")).toHaveCount(0);
}

async function expectSavedLocale(
  page: Page,
  pathname: string,
  destination: string,
  acceptLanguage = "es",
) {
  const response = await page.request.get(pathname, {
    maxRedirects: 0,
    headers: { "Accept-Language": acceptLanguage },
  });
  expect(response.status()).toBe(302);
  expect(response.headers().location).toBe(destination);
}

test("does not offer Spanish for an English-only pathname despite CMS fallback", async ({
  page,
  request,
}) => {
  const pathname = `/e2e/${createId()}/english-only`;
  await createPage(
    {
      hero: [{ blockType: "HeroHeading", heading: "English-only destination" }],
    },
    { en: pathname },
  );

  const lookup = new URL(
    "/api/pages/localized-pathname",
    process.env.CMS_BASE_URL,
  );
  lookup.searchParams.set("pathname", pathname);
  lookup.searchParams.set("locale", "es");
  const fallback = await request.get(lookup.href);
  expect(fallback.status()).toBe(200);
  expect(await fallback.json()).toEqual({ localizedPathname: pathname });
  lookup.searchParams.set("fallback-locale", "none");
  const exact = await request.get(lookup.href);
  expect(exact.status()).toBe(404);

  const response = await page.goto(`/en${pathname}`);
  expect(response?.status()).toBe(200);
  await expect(
    page.locator('link[rel="alternate"][hreflang="es"]'),
  ).toHaveCount(0);
  await expect(
    page.locator('meta[name="og:locale:alternate"][content="es"]'),
  ).toHaveCount(0);
  await expect(
    page.getByRole("heading", { name: "English-only destination" }),
  ).toBeVisible();
  await expectNoOffer(page);
  await expect(page).toHaveURL(`/en${pathname}`);
  expect(
    (await page.context().cookies()).find((cookie) => cookie.name === "locale"),
  ).toBeUndefined();
});

test("offers without redirecting, preserves translated destination and saves switch", async ({
  page,
  request,
}) => {
  const destination = await translatedPage();
  const incoming = `/en${destination.pathnames.en}?source=friend&tag=a&tag=b#directions`;
  const response = await request.get(incoming, {
    headers: { "Accept-Language": "es" },
  });
  expect(response.status()).toBe(200);
  expect(response.headers()["set-cookie"]).toBeUndefined();
  const html = await response.text();
  expect(html).toContain('lang="en"');
  expect(html).toContain('rel="canonical"');
  expect(html).toContain('hrefLang="es"');
  expect(html).toContain(`/es${destination.pathnames.es}`);
  expect(html).not.toContain('<aside lang="es"');

  await page.goto(incoming, { referer: "https://external.example/shared" });
  await expect(page).toHaveURL(incoming);
  const notice = page.getByRole("complementary", {
    name: "Esta página también está disponible en Español.",
  });
  await expect(notice).toBeVisible();
  await expect(page.locator("html")).toHaveAttribute("lang", "en");
  const button = notice.getByRole("button", { name: "Cambiar a Español" });
  await button.focus();
  await page.keyboard.press("Enter");
  await expect(page).toHaveURL(
    `/es${destination.pathnames.es}?source=friend&tag=a&tag=b#directions`,
  );
  await expect(
    page.getByRole("heading", { name: "The same destination" }),
  ).toBeVisible();
  await expect(page.locator("html")).toHaveAttribute("lang", "es");
  expect(
    (await page.context().cookies()).find((cookie) => cookie.name === "locale"),
  ).toBeDefined();

  // The saved choice wins even after the browser header changes.
  await expectSavedLocale(
    page,
    destination.pathnames.en,
    `/es${destination.pathnames.es}`,
    "en",
  );
  await page.goto(`/es${destination.pathnames.es}`);
  await expectNoOffer(page, "Español");
});

test("keeping the incoming language saves the choice and retains the exact URL", async ({
  page,
}) => {
  const destination = await translatedPage();
  const incoming = `/en${destination.pathnames.en}?source=friend#directions`;
  await page.goto(incoming);
  await page.getByRole("button", { name: "Continuar en English" }).click();
  await expect(page).toHaveURL(incoming);
  await expectSavedLocale(
    page,
    destination.pathnames.en,
    `/en${destination.pathnames.en}`,
  );
  await page.goto(incoming);
  await expectNoOffer(page);
  await expect(page.locator("html")).toHaveAttribute("lang", "en");
});

test("does not prompt on same-origin arrival, reload, explicit lng or history restore", async ({
  page,
}) => {
  const destination = await translatedPage();
  const incoming = `/en${destination.pathnames.en}`;
  await page.goto(incoming, {
    referer: new URL("/en", process.env.FRONTEND_BASE_URL).href,
  });
  await expectNoOffer(page);
  await page.goto(`${incoming}?lng=en`);
  await expectNoOffer(page);
  await page.goto(incoming);
  await expect(
    page.getByRole("button", { name: "Continuar en English" }),
  ).toBeVisible();
  await page.reload();
  await expectNoOffer(page);
  await page.goto(`${incoming}?next=1&lng=en`);
  await page.goBack();
  await expectNoOffer(page);
});

test("internal client navigation never opens or rearms the offer", async ({
  page,
}) => {
  const destination = await translatedPage();
  const source = await createPage({
    content: [
      {
        blockType: "LeadText",
        text: richTextRoot(paragraph(text("Start here"))),
        cta: {
          show: true,
          label: "Continue internally",
          link: { linkType: "custom", url: `/en${destination.pathname}` },
        },
      },
    ],
  });
  await page.goto(`/en${source.pathname}`);
  await expect(
    page.getByRole("button", { name: "Continuar en English" }),
  ).toBeVisible();
  const started = await page.evaluate(() => performance.timeOrigin);
  await page.getByRole("link", { name: "Continue internally" }).click();
  await expect(page).toHaveURL(`/en${destination.pathname}`);
  await expect(page.getByRole("complementary")).toHaveCount(0);
  expect(await page.evaluate(() => performance.timeOrigin)).toBe(started);
  await page.goBack();
  await expect(page.getByRole("complementary")).toHaveCount(0);
});

async function expectStickyNotice(notice: Locator, nav: Locator) {
  const height = await notice.evaluate(
    (element) => element.getBoundingClientRect().height,
  );
  await expect
    .poll(() =>
      notice.evaluate((element) => element.getBoundingClientRect().top),
    )
    .toBeCloseTo(0);
  await expect
    .poll(() => nav.evaluate((element) => element.getBoundingClientRect().top))
    .toBeCloseTo(height);
  return height;
}

async function hideNavbar(
  page: Page,
  background: Locator,
  bannerHeight: number,
) {
  await page.evaluate(() => window.scrollTo(0, 600));
  // Keep scrolling through the existing navigation-start pause and animation.
  await expect
    .poll(async () => {
      await page.evaluate(() => window.scrollBy(0, 10));
      return background.evaluate(
        (element) => element.getBoundingClientRect().bottom,
      );
    })
    .toBeCloseTo(bannerHeight);
}

async function resizeBanner(
  page: Page,
  notice: Locator,
  nav: Locator,
  width: number,
  initialHeight: number,
) {
  await page.setViewportSize({ width, height: 900 });
  await expect
    .poll(() =>
      notice.evaluate((element) => element.getBoundingClientRect().height),
    )
    .toBeGreaterThan(initialHeight);
  const height = await expectStickyNotice(notice, nav);
  await expect
    .poll(async () => {
      const navbarHeight = await nav.evaluate(
        (element) => element.getBoundingClientRect().height,
      );
      const padding = await page.evaluate(() =>
        Number.parseFloat(
          getComputedStyle(document.documentElement).scrollPaddingTop,
        ),
      );
      return padding - navbarHeight;
    })
    .toBeCloseTo(height + 32);
  return height;
}

for (const mobile of [false, true]) {
  test(`keeps the language banner pinned while the ${mobile ? "mobile" : "desktop"} navbar scrolls independently`, async ({
    page,
  }) => {
    const destination = await translatedPage(true);
    await page.setViewportSize({ width: mobile ? 390 : 1280, height: 900 });
    const queryAndFragment = "?source=scroll&tag=a&tag=b#directions";
    await page.goto(`/en${destination.pathnames.en}${queryAndFragment}`);
    const notice = page.getByRole("complementary", {
      name: "Esta página también está disponible en Español.",
    });
    await expect(notice).toBeVisible();
    const nav = page.getByRole("navigation");
    const background = nav.locator(":scope > [aria-hidden='true']");
    const initialHeight = await expectStickyNotice(notice, nav);
    await hideNavbar(page, background, initialHeight);
    await expectStickyNotice(notice, nav);

    await page.evaluate(() => window.scrollTo(0, 200));
    await expect
      .poll(() =>
        background.evaluate((element) => element.getBoundingClientRect().top),
      )
      .toBeCloseTo(initialHeight);

    const wrappedHeight = await resizeBanner(
      page,
      notice,
      nav,
      mobile ? 320 : 640,
      initialHeight,
    );
    await hideNavbar(page, background, wrappedHeight);
    await expectStickyNotice(notice, nav);
    const button = notice.getByRole("button", {
      name: mobile ? "Continuar en English" : "Cambiar a Español",
    });
    await button.click();
    const locale = mobile ? "en" : "es";
    const pathname = mobile
      ? destination.pathnames.en
      : destination.pathnames.es;
    await expect(page).toHaveURL(`/${locale}${pathname}${queryAndFragment}`);
    await expectSavedLocale(
      page,
      destination.pathnames.en,
      `/${locale}${pathname}`,
      mobile ? "es" : "en",
    );
  });

  test(`respects deliberate ${mobile ? "mobile" : "desktop"} language selections`, async ({
    page,
  }) => {
    const destination = await translatedPage();
    if (mobile) await page.setViewportSize({ width: 390, height: 844 });
    await page.goto(`/es${destination.pathnames.es}?source=manual#directions`);
    if (mobile) {
      await (await openMenu(page, "Open main menu", "Español")).click();
      await page
        .getByRole("dialog")
        .getByRole("button", { name: "English", exact: true })
        .click();
    } else {
      await (await openMenu(page, "Español", "English")).click();
    }
    await expect(page).toHaveURL(
      `/en${destination.pathnames.en}?source=manual#directions`,
    );
    await expectSavedLocale(
      page,
      destination.pathnames.en,
      `/en${destination.pathnames.en}`,
    );
    await expect(page.getByRole("complementary")).toHaveCount(0);
    await page.goto(`/en${destination.pathnames.en}`);
    await expect(page.getByRole("complementary")).toHaveCount(0);
  });
}
