import { expect, test } from "@playwright/test";
import { capture, noOverflow, story, targets } from "./helpers";

const messages = {
  "short-message": "This is a banner.",
  "long-spanish-label":
    "Descubre Santa Marta y disfruta de nuestras ofertas especiales.",
  "without-call-to-action": "Travel before 20 September and get 20% off!",
};

test.beforeEach(async ({ page }) => {
  await page.route(/https:\/\/fonts\.(googleapis|gstatic)\.com\//, (route) =>
    route.fulfill({ body: "" }),
  );
});

for (const width of [320, 375, 487, 640, 767]) {
  test(`banner spacing and dismissal alignment at ${width}px`, async ({
    page,
  }, info) => {
    for (const [variant, message] of Object.entries(messages)) {
      await story(page, `layout-banner--${variant}`, width);
      const dismiss = page.getByRole("button", {
        name: "Dismiss",
        exact: true,
      });
      const copy = page.getByText(message, { exact: true });
      await targets(page.locator("a, button"), info, variant);
      const closeBounds = (await dismiss.boundingBox())!;
      const bannerBounds = (await dismiss.locator("../..").boundingBox())!;
      expect(closeBounds.x + closeBounds.width).toBeCloseTo(width - 16, 2);
      expect(closeBounds.y).toBeCloseTo(bannerBounds.y + 10, 2);
      expect(closeBounds.width).toBe(48);
      expect(closeBounds.height).toBe(48);

      if (variant === "without-call-to-action") {
        await expect(page.getByRole("link")).toHaveCount(0);
      } else {
        const copyBounds = (await copy.boundingBox())!;
        const linkBounds = (await page.getByRole("link").boundingBox())!;
        if (linkBounds.y >= copyBounds.y + copyBounds.height) {
          expect(linkBounds.y - copyBounds.y - copyBounds.height).toBeCloseTo(
            8,
            2,
          );
        } else {
          expect(linkBounds.x - copyBounds.x - copyBounds.width).toBeCloseTo(
            16,
            2,
          );
        }
        // The short promotion fits on one row at these widths.
        if (variant === "short-message" && width >= 375) {
          expect(copyBounds.y + copyBounds.height / 2).toBeCloseTo(
            linkBounds.y + linkBounds.height / 2,
            2,
          );
        }
        if (variant === "long-spanish-label" && width <= 487) {
          expect(linkBounds.y).toBeGreaterThanOrEqual(
            copyBounds.y + copyBounds.height + 8,
          );
        }
      }
      await noOverflow(page);
      await capture(page, info, `${variant}.png`);
      await dismiss.tap();
      await expect(dismiss).toBeHidden();
    }
  });
}
