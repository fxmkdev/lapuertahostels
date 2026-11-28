import { expect } from "@playwright/test";
import type { Locator, Page } from "@playwright/test";
import { join } from "node:path";

export const widths = [320, 375, 390, 640, 767, 768, 1280];
export const positions = [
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

export async function installOverlayAssets(page: Page) {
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
}

export async function fontsReady(page: Page) {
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

export async function contained(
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

type Bounds = { x: number; y: number; width: number; height: number };

export function positioned(
  box: Bounds,
  frame: Bounds,
  position: string,
  gutter: number,
) {
  if (position.endsWith("left")) expect(box.x).toBeCloseTo(frame.x + gutter, 1);
  if (position.endsWith("right"))
    expect(box.x + box.width).toBeCloseTo(frame.x + frame.width - gutter, 1);
  if (position.startsWith("top"))
    expect(box.y).toBeCloseTo(frame.y + gutter, 1);
  if (position.startsWith("bottom"))
    expect(box.y + box.height).toBeCloseTo(frame.y + frame.height - gutter, 1);
  if (position === "center") {
    expect(box.x + box.width / 2).toBeCloseTo(frame.x + frame.width / 2, 1);
    expect(box.y + box.height / 2).toBeCloseTo(frame.y + frame.height / 2, 1);
  }
}

export async function typography(heading: Locator, width: number) {
  await expect(heading.locator("strong")).toHaveCount(1);
  await expect(heading.locator("br")).toHaveCount(1);
  expect(
    await heading.evaluate((node) =>
      parseFloat(getComputedStyle(node).fontSize),
    ),
  ).toBe(width < 640 ? 36 : width < 768 ? 40 : 60);
  const content = heading.locator("..");
  const paragraphBox = (await content.locator("p").boundingBox())!;
  const headingBox = (await heading.boundingBox())!;
  const linkBox = (await content.getByRole("link").boundingBox())!;
  expect(paragraphBox.y - headingBox.y - headingBox.height).toBeCloseTo(
    width < 768 ? 16 : 24,
    1,
  );
  expect(linkBox.y - paragraphBox.y - paragraphBox.height).toBeCloseTo(
    width < 768 ? 24 : 40,
    1,
  );
  if (width < 768) expect(linkBox.height).toBeGreaterThanOrEqual(48);
}

export async function titleOnlyGap(
  heading: Locator,
  link: Locator,
  width: number,
) {
  const headingBox = (await heading.boundingBox())!;
  const linkBox = (await link.boundingBox())!;
  expect(linkBox.y - headingBox.y - headingBox.height).toBeCloseTo(
    width < 768 ? 16 : 24,
    1,
  );
}
