import { expect, test } from "@playwright/test";
import type { Locator, Page } from "@playwright/test";
import { join } from "node:path";
import { capture, noOverflow, story, swipeLeft } from "./helpers";

const widths = [320, 375, 390, 640, 767, 768, 1280];
const positions = [
  "top-left",
  "top-right",
  "bottom-left",
  "bottom-right",
  "center",
];
const fontDirectory = join(__dirname, "../assets/fonts");
const fontCss = `
  @font-face { font-family: Lato; font-weight: 400; font-display: swap; src: url(https://fonts.gstatic.com/overlay-tests/lato-regular.ttf); }
  @font-face { font-family: Lato; font-weight: 700; font-display: swap; src: url(https://fonts.gstatic.com/overlay-tests/lato-bold.ttf); }
  @font-face { font-family: 'Playfair Display'; font-weight: 400; font-display: swap; src: url(https://fonts.gstatic.com/overlay-tests/playfair-display-regular.ttf); }
`;

test.beforeEach(async ({ page }) => {
  await page.route("https://images.example.com/**", (route) =>
    route.fulfill({
      contentType: "image/jpeg",
      path: join(__dirname, "../assets/david-hertle-3YCkAhD--Ic-unsplash.jpg"),
    }),
  );
  await page.route("https://fonts.googleapis.com/**", (route) =>
    route.fulfill({ contentType: "text/css", body: fontCss }),
  );
  await page.route("https://fonts.gstatic.com/overlay-tests/**", (route) =>
    route.fulfill({
      contentType: "font/ttf",
      path: join(
        fontDirectory,
        new URL(route.request().url()).pathname.split("/").pop()!,
      ),
    }),
  );
});

async function fontsReady(page: Page) {
  expect(
    await page.evaluate(async () => {
      await Promise.all([
        document.fonts.load('36px "Playfair Display"'),
        document.fonts.load("16px Lato"),
        document.fonts.load("700 16px Lato"),
      ]);
      await document.fonts.ready;
      const fonts = [...document.fonts].filter((font) =>
        /Lato|Playfair/.test(font.family),
      );
      return (
        fonts.length >= 3 && fonts.every((font) => font.status === "loaded")
      );
    }),
  ).toBe(true);
}

async function contained(
  content: Locator,
  hero: Locator,
  gutter: number,
  bottom = gutter,
) {
  const box = (await content.boundingBox())!;
  const frame = (await hero.boundingBox())!;
  expect(box.x).toBeGreaterThanOrEqual(frame.x + gutter - 0.5);
  expect(box.x + box.width).toBeLessThanOrEqual(
    frame.x + frame.width - gutter + 0.5,
  );
  expect(box.y).toBeGreaterThanOrEqual(frame.y + gutter - 0.5);
  expect(box.y + box.height).toBeLessThanOrEqual(
    frame.y + frame.height - bottom + 0.5,
  );
  for (const element of await content.locator("h2, h3, p, a").all()) {
    expect(
      await element.evaluate(
        (node) => node.scrollWidth <= node.clientWidth + 1,
      ),
    ).toBe(true);
  }
  return { box, frame };
}

for (const width of widths) {
  test(`overlay positions, typography and wrapping at ${width}px`, async ({
    page,
  }, info) => {
    const gutter = width < 768 ? 16 : 32;
    for (const language of ["english", "spanish"]) {
      for (const position of positions) {
        await story(
          page,
          `blocks-common-overlaytitle--long-${language}${position === "center" ? "" : `-${position}`}`,
          width,
        );
        const heading = page.getByRole("heading", { level: 2 });
        await expect(heading).toBeVisible();
        await fontsReady(page);
        const content = heading.locator("..");
        const { box, frame } = await contained(
          content,
          page.locator("#storybook-root > div"),
          gutter,
        );
        if (position.endsWith("left"))
          expect(box.x).toBeCloseTo(frame.x + gutter, 1);
        if (position.endsWith("right"))
          expect(box.x + box.width).toBeCloseTo(
            frame.x + frame.width - gutter,
            1,
          );
        if (position.startsWith("top"))
          expect(box.y).toBeCloseTo(frame.y + gutter, 1);
        if (position.startsWith("bottom"))
          expect(box.y + box.height).toBeCloseTo(
            frame.y + frame.height - gutter,
            1,
          );
        if (position === "center") {
          expect(box.x + box.width / 2).toBeCloseTo(
            frame.x + frame.width / 2,
            1,
          );
          expect(box.y + box.height / 2).toBeCloseTo(
            frame.y + frame.height / 2,
            1,
          );
        }
        await expect(heading.locator("strong")).toHaveCount(1);
        await expect(heading.locator("br")).toHaveCount(1);
        expect(
          await heading.evaluate((node) =>
            parseFloat(getComputedStyle(node).fontSize),
          ),
        ).toBe(width < 640 ? 36 : width < 768 ? 40 : 60);
        const paragraph = content.locator("p");
        const link = content.getByRole("link");
        const paragraphBox = (await paragraph.boundingBox())!;
        const headingBox = (await heading.boundingBox())!;
        const linkBox = (await link.boundingBox())!;
        expect(paragraphBox.y - headingBox.y - headingBox.height).toBeCloseTo(
          width < 768 ? 16 : 24,
          1,
        );
        expect(linkBox.y - paragraphBox.y - paragraphBox.height).toBeCloseTo(
          width < 768 ? 24 : 40,
          1,
        );
        if (width < 768) expect(linkBox.height).toBeGreaterThanOrEqual(48);
        await noOverflow(page);
        if (position === "center")
          await capture(page, info, `${language}-${width}.png`, true);
      }
    }
    await story(page, "blocks-common-overlaytitle--long-unbroken-text", width);
    const heading = page.getByRole("heading", { level: 2 });
    await expect(heading).toBeVisible();
    await fontsReady(page);
    await contained(
      heading.locator(".."),
      page.locator("#storybook-root > div"),
      gutter,
    );
    await noOverflow(page);
    for (const id of ["default", "empty-supporting-text"]) {
      await story(page, `blocks-common-overlaytitle--${id}`, width);
      const simpleHeading = page.getByRole("heading", { level: 2 });
      await expect(simpleHeading).toBeVisible();
      await fontsReady(page);
      const simpleHeadingBox = (await simpleHeading.boundingBox())!;
      const simpleLinkBox = (await page.getByRole("link").boundingBox())!;
      expect(
        simpleLinkBox.y - simpleHeadingBox.y - simpleHeadingBox.height,
      ).toBeCloseTo(width < 768 ? 16 : 24, 1);
    }
  });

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
    const hiddenLink = hero.locator("[inert] a");
    expect(
      await hiddenLink.evaluate((link) => {
        (link as HTMLElement).focus();
        return document.activeElement === link;
      }),
    ).toBe(false);
    expect(
      await hiddenLink.evaluate((link) => {
        const box = link.getBoundingClientRect();
        return Boolean(
          document
            .elementFromPoint(box.x + box.width / 2, box.y + box.height / 2)
            ?.closest("[inert]"),
        );
      }),
    ).toBe(false);
    await expect(hero.getByRole("link")).toHaveCount(1);
    await hero
      .getByRole("button", { name: "Go to slide 2", exact: true })
      .click();
    const longHeading = hero.getByRole("heading", { level: 3 });
    await expect(longHeading).toContainText("Descubre experiencias");
    expect(
      await hero.locator("[inert] a").evaluate((link) => {
        (link as HTMLElement).focus();
        return document.activeElement === link;
      }),
    ).toBe(false);
    const frames = await hero.evaluate(async (element) => {
      const samples: { height: number; opacity: number }[] = [];
      const started = performance.now();
      while (performance.now() - started < 1100) {
        samples.push({
          height: element.getBoundingClientRect().height,
          opacity: Number(
            getComputedStyle(element.querySelector('[aria-hidden="false"]')!)
              .opacity,
          ),
        });
        await new Promise<void>((resolve) =>
          requestAnimationFrame(() => resolve()),
        );
      }
      return samples;
    });
    for (const frame of frames) expect(frame.height).toBeCloseTo(height, 1);
    expect(frames.some((frame) => frame.opacity > 0 && frame.opacity < 1)).toBe(
      true,
    );
    await contained(
      longHeading.locator(".."),
      hero,
      width < 768 ? 16 : 32,
      width < 768 ? 64 : 96,
    );
    const link = hero.getByRole("link");
    const linkBox = (await link.boundingBox())!;
    const selectorBox = (await hero.getByRole("button").first().boundingBox())!;
    expect(linkBox.y + linkBox.height).toBeLessThanOrEqual(
      selectorBox.y - 15.5,
    );
    await expect(hero.getByRole("link")).toHaveCount(1);
    await capture(page, info, `slides-${width}.png`, true);
    await hero.focus();
    await page.keyboard.press("ArrowLeft");
    await expect(
      hero.getByRole("heading", { name: "Lost City", exact: true }),
    ).toBeVisible();
    expect((await hero.boundingBox())!.height).toBeCloseTo(height, 1);
    if (width < 768) {
      const frame = (await hero.boundingBox())!;
      await swipeLeft(page, { x: width - 24, y: frame.y + 80 }, 120);
      await expect(hero.getByRole("heading", { level: 3 })).toContainText(
        "Descubre experiencias",
      );
    }
    await noOverflow(page);

    for (const id of [
      "blocks-hero-heading-block--long-heading",
      "blocks-hero-video-block--long-title",
      "blocks-hero-slides-block--single-long-title",
    ]) {
      await story(page, id, width);
      const heading = page
        .getByRole("heading")
        .filter({ visible: true })
        .last();
      await expect(heading).toBeVisible();
      await fontsReady(page);
      await contained(
        heading.locator(".."),
        page.locator("#storybook-root > div"),
        width < 768 ? 16 : 32,
      );
      await noOverflow(page);
      await capture(page, info, `${id}-${width}.png`, true);
    }

    for (const id of [
      "blocks-hero-heading-block--without-heading",
      "blocks-hero-video-block--without-overlay-title",
      "blocks-hero-slides-block--without-overlay-title",
    ]) {
      await story(page, id, width);
      const hero = page.locator("#storybook-root > div");
      await expect(hero).toBeVisible();
      expect((await hero.boundingBox())!.height).toBe(
        id.includes("heading")
          ? width < 768
            ? 288
            : 384
          : width < 768
            ? 480
            : 640,
      );
      await noOverflow(page);
    }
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
      if (id.includes("slides"))
        await page
          .getByRole("button", { name: "Go to slide 2", exact: true })
          .click();
      if (id.includes("slides"))
        await expect(page.getByRole("heading", { level: 3 })).toContainText(
          "Descubre experiencias",
        );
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
