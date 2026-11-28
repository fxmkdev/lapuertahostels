import { expect } from "@playwright/test";
import type { Locator, Page, TestInfo } from "@playwright/test";
import { capture, noOverflow, story, swipeLeft } from "./helpers";
import { contained, fontsReady } from "./overlay-test-helpers";

export async function inactiveLinkIsBlocked(hero: Locator) {
  const link = hero.locator("[inert] a");
  expect(
    await link.evaluate((element) => {
      (element as HTMLElement).focus();
      return document.activeElement === element;
    }),
  ).toBe(false);
  const hit = await link.evaluate((element) => {
    const box = element.getBoundingClientRect();
    const target = document.elementFromPoint(
      box.x + box.width / 2,
      box.y + box.height / 2,
    );
    return { hasTarget: target !== null, blocked: !target?.closest("[inert]") };
  });
  // An offscreen point returns null; that must not count as blocked interaction.
  expect(hit.hasTarget).toBe(true);
  expect(hit.blocked).toBe(true);
  await expect(hero.getByRole("link")).toHaveCount(1);
}

export async function stableCrossfade(hero: Locator, height: number) {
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
}

export async function carouselContentFits(hero: Locator, width: number) {
  await contained(
    hero.getByRole("heading", { level: 3 }).locator(".."),
    hero,
    width < 768 ? 16 : 32,
    width < 768 ? 64 : 96,
  );
  const linkBox = (await hero.getByRole("link").boundingBox())!;
  const selectorBox = (await hero.getByRole("button").first().boundingBox())!;
  expect(linkBox.y + linkBox.height).toBeLessThanOrEqual(selectorBox.y - 15.5);
}

export async function carouselNavigation(
  page: Page,
  hero: Locator,
  width: number,
  height: number,
) {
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
}

export async function mediaHeroesFit(
  page: Page,
  width: number,
  info: TestInfo,
) {
  for (const id of [
    "blocks-hero-heading-block--long-heading",
    "blocks-hero-video-block--long-title",
    "blocks-hero-slides-block--single-long-title",
  ]) {
    await story(page, id, width);
    const heading = page.getByRole("heading").filter({ visible: true }).last();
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
}

export async function emptyHeroesKeepMinimumHeight(page: Page, width: number) {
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
}
