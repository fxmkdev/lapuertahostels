import { expect, test } from "@playwright/test";
import { capture, story, noOverflow } from "./helpers";
import {
  contained,
  fontsReady,
  installOverlayAssets,
  widths,
} from "./overlay-test-helpers";
import {
  carouselContentFits,
  carouselNavigation,
  emptyHeroesKeepMinimumHeight,
  inactiveLinkIsBlocked,
  mediaHeroesFit,
  stableCrossfade,
} from "./carousel-test-helpers";

test.beforeEach(async ({ page }) => installOverlayAssets(page));

for (const width of widths) {
  test(`hero content fit and stable carousel height at ${width}px`, async ({
    page,
  }, info) => {
    await story(page, "blocks-hero-slides-block--long-titles", width);
    const hero = page.getByRole("tablist");
    await expect(
      page.getByRole("heading", { name: "Lost City", exact: true }),
    ).toBeVisible();
    await fontsReady(page);
    const height = (await hero.boundingBox())!.height;
    if (width === 320) expect(height).toBeGreaterThan(480);
    await inactiveLinkIsBlocked(hero);
    await hero
      .getByRole("button", { name: "Go to slide 2", exact: true })
      .click();
    await expect(hero.getByRole("heading", { level: 3 })).toContainText(
      "Descubre experiencias",
    );
    await inactiveLinkIsBlocked(hero);
    await stableCrossfade(hero, height);
    await carouselContentFits(hero, width);
    await capture(page, info, `slides-${width}.png`, true);
    await carouselNavigation(page, hero, width, height);
    await mediaHeroesFit(page, width, info);
    await emptyHeroesKeepMinimumHeight(page, width);
  });
}

test("long heroes accommodate 200% text size", async ({ page }, info) => {
  for (const width of [320, 768]) {
    for (const id of [
      "blocks-hero-slides-block--long-titles",
      "blocks-hero-video-block--long-title",
      "blocks-hero-heading-block--long-heading",
    ]) {
      await story(page, id, width);
      await page.addStyleTag({ content: "html { font-size: 200%; }" });
      await expect(
        page.getByRole("heading").filter({ visible: true }).last(),
      ).toBeVisible();
      await fontsReady(page);
      if (id.includes("slides")) {
        await page
          .getByRole("button", { name: "Go to slide 2", exact: true })
          .click();
        await expect(page.getByRole("heading", { level: 3 })).toContainText(
          "Descubre experiencias",
        );
      }
      const heading = page
        .getByRole("heading")
        .filter({ visible: true })
        .last();
      await contained(
        heading.locator(".."),
        page.locator("#storybook-root > div"),
        32,
        id.includes("slides") ? 128 : 32,
      );
      await noOverflow(page);
      await capture(page, info, `text-200-${id}-${width}.png`, true);
    }
  }
});

test("carousel stays stable when fonts load late", async ({ page }) => {
  let release!: () => void;
  const gate = new Promise<void>((resolve) => {
    release = resolve;
  });
  await page.route(
    "https://fonts.gstatic.com/overlay-tests/**",
    async (route) => {
      await gate;
      await route.fallback();
    },
  );
  await page.setViewportSize({ width: 320, height: 900 });
  await page.goto(
    "/iframe.html?id=blocks-hero-slides-block--long-titles&viewMode=story",
    { waitUntil: "domcontentloaded" },
  );
  const hero = page.getByRole("tablist");
  try {
    await expect(
      hero.getByRole("heading", { name: "Lost City", exact: true }),
    ).toBeVisible();
    release();
    await fontsReady(page);
    const height = (await hero.boundingBox())!.height;
    await hero
      .getByRole("button", { name: "Go to slide 2", exact: true })
      .click();
    await expect(hero.getByRole("heading", { level: 3 })).toContainText(
      "Descubre experiencias",
    );
    expect((await hero.boundingBox())!.height).toBeCloseTo(height, 1);
    await contained(
      hero.getByRole("heading", { level: 3 }).locator(".."),
      hero,
      16,
      64,
    );
  } finally {
    release();
  }
});

test("autoplay, hover pause and reduced motion", async ({ page }) => {
  await story(page, "blocks-hero-slides-block--autoplay", 390);
  const hero = page.getByRole("tablist");
  const first = hero.getByRole("heading", { name: "Lost City", exact: true });
  await expect(first).toBeVisible();
  await first.hover();
  await page.waitForTimeout(2200);
  await expect(first).toBeVisible();
  await page.mouse.move(0, 899);
  await expect(hero.getByRole("heading", { level: 3 })).toContainText(
    "Descubre experiencias",
    { timeout: 4000 },
  );
  await page.emulateMedia({ reducedMotion: "reduce" });
  await hero
    .getByRole("button", { name: "Go to slide 1", exact: true })
    .click();
  expect(
    await hero
      .locator('[aria-hidden="false"]')
      .evaluate((element) => getComputedStyle(element).transitionProperty),
  ).toBe("none");
});
