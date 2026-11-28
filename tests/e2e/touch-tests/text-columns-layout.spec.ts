import { readFile } from "node:fs/promises";
import { expect, test } from "@playwright/test";
import { capture, noOverflow, story } from "./helpers";

const blockId = "blocks-text-columns-with-images-block";
const layouts = [
  { variant: "two-columns", columns: (width: number) => (width < 768 ? 1 : 2) },
  {
    variant: "default",
    columns: (width: number) => (width < 768 ? 1 : width < 1280 ? 2 : 3),
  },
  {
    variant: "four-columns",
    columns: (width: number) =>
      width < 640 ? 1 : width < 768 ? 2 : width < 1280 ? 3 : 4,
  },
];

test.beforeEach(async ({ page }) => {
  const photo = await readFile("assets/david-hertle-3YCkAhD--Ic-unsplash.jpg");
  await page.route("https://images.example.com/**", (route) =>
    route.fulfill({ contentType: "image/jpeg", body: photo }),
  );
  await page.route(/https:\/\/fonts\.(googleapis|gstatic)\.com\//, (route) =>
    route.fulfill({ body: "" }),
  );
});

for (const { width, height } of [
  { width: 375, height: 812 },
  { width: 767, height: 900 },
  { width: 768, height: 1024 },
  { width: 1024, height: 768 },
  { width: 1280, height: 800 },
  { width: 1536, height: 1000 },
]) {
  test(`image cards keep their copy in view at ${width}px`, async ({
    page,
  }, info) => {
    for (const { variant, columns } of layouts) {
      await story(page, `${blockId}--${variant}`, width);
      await page.setViewportSize({ width, height });
      const images = page.getByRole("img");
      await expect(images).toHaveCount(4);
      await expect
        .poll(() =>
          images.evaluateAll((elements) =>
            elements.every(
              (image) => (image as HTMLImageElement).naturalWidth > 0,
            ),
          ),
        )
        .toBe(true);
      const bounds = await images.evaluateAll((elements) =>
        elements.map((element) => {
          const { y, width, height } = element.getBoundingClientRect();
          return { y, width, height };
        }),
      );
      for (const image of bounds) {
        expect(image.width / image.height).toBeCloseTo(4 / 3, 2);
      }
      expect(
        bounds.filter((image) => Math.abs(image.y - bounds[0].y) < 1),
      ).toHaveLength(columns(width));

      // The block can appear anywhere on a page: measure from its first image.
      await images
        .first()
        .evaluate((image) => image.scrollIntoView({ block: "start" }));
      const card = images.first().locator("..");
      await expect(card.getByRole("heading")).toBeInViewport({ ratio: 1 });
      await expect(card.locator("p")).toBeInViewport({ ratio: 1 });
      await expect(card.getByRole("link")).toBeInViewport({ ratio: 1 });
      await noOverflow(page);
      await capture(page, info, `${variant}.png`);
    }
  });
}

test("mixed sizes and optional content preserve landscape images", async ({
  page,
}, info) => {
  for (const width of [375, 1280]) {
    for (const variant of [
      "with-different-sizes",
      "without-heading-and-text",
    ]) {
      await story(page, `${blockId}--${variant}`, width);
      const images = page.getByRole("img");
      await expect(images).toHaveCount(
        variant === "with-different-sizes" ? 3 : 4,
      );
      for (const image of await images.all()) {
        await expect(image).toBeVisible();
        const bounds = (await image.boundingBox())!;
        expect(bounds.width / bounds.height).toBeCloseTo(4 / 3, 2);
      }
      await noOverflow(page);
      await capture(page, info, `${variant}-${width}.png`, true);
    }
  }
});
