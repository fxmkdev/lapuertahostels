import { expect, test } from "@playwright/test";
import { capture, noOverflow, story } from "./helpers";
import {
  contained,
  fontsReady,
  installOverlayAssets,
  positioned,
  positions,
  titleOnlyGap,
  typography,
  widths,
} from "./overlay-test-helpers";

test.beforeEach(async ({ page }) => installOverlayAssets(page));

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
        const { box, frame } = await contained(
          heading.locator(".."),
          page.locator("#storybook-root > div"),
          gutter,
        );
        positioned(box, frame, position, gutter);
        await typography(heading, width);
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
      const heading = page.getByRole("heading", { level: 2 });
      await expect(heading).toBeVisible();
      await fontsReady(page);
      await titleOnlyGap(heading, page.getByRole("link"), width);
    }
  });
}
