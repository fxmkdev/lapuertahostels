import { expect, test } from "@playwright/test";
import type { FrameLocator, Locator, Page } from "@playwright/test";

export function getPreviewOrigin(
  frontendBaseUrl = process.env.FRONTEND_BASE_URL!,
) {
  const url = new URL(frontendBaseUrl);
  // Match LIVE_PREVIEW_URL in the disposable Compose services, keeping its port.
  url.hostname = "127.0.0.1";
  return url.origin;
}

export async function verifyBrandContexts(
  page: Page,
  preview: FrameLocator,
  target: "banner" | "footer",
) {
  const selector = preview.getByRole("combobox", {
    name: /Preview brand/,
  });
  await expect(selector).toHaveValue("puerta");
  const widths = target === "footer" ? [872, 390] : [null];
  if (target === "footer") {
    await page.setViewportSize({ width: 1800, height: 1100 });
    const zoom = page.locator(".live-preview-toolbar-controls__zoom");
    await expect(
      zoom.getByRole("button", { name: "50%", exact: true }),
    ).toBeVisible();
    // Measure the footer's actual breakpoints at an explicitly unscaled zoom.
    await zoom.getByRole("button", { name: "50%", exact: true }).click();
    await page.getByRole("button", { name: "100%", exact: true }).click();
    await expect(
      zoom.getByRole("button", { name: "100%", exact: true }),
    ).toBeVisible();
  }
  for (const width of widths) {
    if (width) {
      await page
        .locator('input[name="live-preview-width"]')
        .fill(String(width));
      await page.locator('input[name="live-preview-height"]').fill("735");
      await expect
        .poll(() =>
          preview
            .locator("[data-preview-content]")
            .evaluate(() => ({ width: innerWidth, height: innerHeight })),
        )
        .toEqual({ width, height: 735 });
    }
    for (const brand of ["aqua", "azul", "puerta"]) {
      if (target === "footer")
        await preview.getByRole("main").evaluate((element) => {
          element.style.minHeight = "200vh";
        });
      await selector.selectOption(brand);
      await expect(selector).toHaveValue(brand);
      await expect(preview.locator("#site-footer")).toHaveClass(
        new RegExp(brand === "puerta" ? "bg-puerta-100" : `bg-${brand}-50`),
      );
      await expect(
        preview.getByText(`Unsaved ${target} iframe`, { exact: true }),
      ).toBeVisible();
      if (target === "footer") {
        await verifyFooterFrame(preview);
        await verifyFooterScrollContainment(page, preview);
      }
    }
  }
}

export async function verifyCommonScenarios(page: Page, preview: FrameLocator) {
  const selector = preview.getByRole("combobox");
  const tabs = page.locator(".tabs-field__tab-button");
  const errorTab = tabs.filter({ hasText: /^Internal Server Error Screen$/ });
  await expect(selector.locator("option")).toHaveCount(2);
  await selector.selectOption("serverError");
  await expect(tabs.first()).toHaveClass(/--active/);
  await errorTab.click();
  await expect(selector).toHaveValue("serverError");
  await page
    .getByRole("textbox", { name: /^Heading/ })
    .first()
    .fill("Unsaved server error iframe");
  await expect(
    preview.getByRole("heading", {
      name: "Unsaved server error iframe",
      exact: true,
    }),
  ).toBeVisible();
  await selector.selectOption("notFound");
  await expect(errorTab).toHaveClass(/--active/);
  await tabs.filter({ hasText: /^UI Labels$/ }).click();
  await expect(selector).toHaveValue("notFound");
  await errorTab.click();
  await expect(selector).toHaveValue("serverError");
  await tabs.first().click();
  await expect(selector).toHaveValue("notFound");
  await expect(
    preview.getByText("Unsaved common iframe", { exact: true }),
  ).toBeVisible();
}

export async function restoreCommonTab(page: Page) {
  const tab = page
    .locator(".tabs-field__tab-button")
    .filter({ hasText: /^Internal Server Error Screen$/ });
  const stored = page.waitForResponse(
    (response) =>
      response.url().includes("/payload-preferences/") &&
      response.request().method() === "POST" &&
      /"tabIndex"\s*:\s*1/.test(response.request().postData() ?? ""),
  );
  await tab.click();
  await stored;
  await page.reload();
  await expect(tab).toHaveClass(/--active/);
}

export async function verifyFooterFrame(preview: FrameLocator | Page) {
  const toolbar = preview.locator("[data-preview-toolbar]");
  const content = preview.locator("[data-preview-content]");
  await expect(toolbar).toBeInViewport();
  const bar = await toolbar.boundingBox();
  const pane = await content.boundingBox();
  expect(bar).not.toBeNull();
  expect(pane).not.toBeNull();
  expect(bar!.y + bar!.height).toBeLessThanOrEqual(pane!.y + 1);
  await expect(preview.locator("#site-footer")).toBeInViewport();
  await expect
    .poll(() =>
      content.evaluate((element) => {
        const footer = element.querySelector("#site-footer")!;
        return Math.abs(
          footer.getBoundingClientRect().top -
            element.getBoundingClientRect().top -
            parseFloat(getComputedStyle(element).scrollPaddingTop),
        );
      }),
    )
    .toBeLessThanOrEqual(1);
}

export async function verifyFooterScrollContainment(
  page: Page,
  preview: FrameLocator | Page,
) {
  const content = preview.locator("[data-preview-content]");
  // Exercise the production absolute sr-only heading and social labels.
  await expect(preview.locator("#footer-heading")).toHaveClass("sr-only");
  await expect(preview.locator("#site-footer a .sr-only")).not.toHaveCount(0);
  const assertContained = async () => {
    await expect
      .poll(() =>
        content.evaluate(() => ({
          scrollTop: window.scrollY,
          excessHeight: Math.max(
            0,
            document.documentElement.scrollHeight - innerHeight,
          ),
          toolbarTop: Math.abs(
            document
              .querySelector("[data-preview-toolbar]")!
              .getBoundingClientRect().top,
          ),
        })),
      )
      .toEqual({ scrollTop: 0, excessHeight: 0, toolbarTop: 0 });
  };
  await assertContained();
  await content.evaluate((element) => {
    element.scrollTop = element.scrollHeight;
  });
  await content.hover({ position: { x: 30, y: 100 } });
  // Two real wheel events reproduce scrolling past the inner pane's boundary.
  for (let attempt = 0; attempt < 2; attempt++) {
    await page.mouse.wheel(0, 2500);
    // Chromium animates wheel input on the compositor after dispatch returns.
    await page.waitForTimeout(600);
    await assertContained();
  }
  await expect(preview.locator("[data-preview-toolbar]")).toBeInViewport();
}

export async function verifyPreviewPopup(
  page: Page,
  field: Locator,
  target: "banner" | "footer" | "common",
) {
  const popupPromise = page.waitForEvent("popup");
  await page.getByTitle(/^Open in new window$/i).click();
  const popup = await popupPromise;
  await expect(
    popup.getByText(`Unsaved ${target} iframe`, { exact: true }),
  ).toBeVisible();
  await field.fill(`Unsaved ${target} popup`);
  await expect(
    popup.getByText(`Unsaved ${target} popup`, { exact: true }),
  ).toBeVisible();
  await expect(popup.getByRole("alert")).toHaveCount(0);
  if (target === "common") {
    const errorTab = page
      .locator(".tabs-field__tab-button")
      .filter({ hasText: /^Internal Server Error Screen$/ });
    await errorTab.click();
    await expect(popup.getByRole("combobox")).toHaveValue("serverError");
    await expect(
      popup.getByRole("heading", {
        name: "Unsaved server error iframe",
        exact: true,
      }),
    ).toBeVisible();
    await page.locator(".tabs-field__tab-button").first().click();
    await expect(popup.getByRole("combobox")).toHaveValue("notFound");
    await expect(
      popup.getByText("Unsaved common popup", { exact: true }),
    ).toBeVisible();
  }
  for (const width of target === "footer" ? [872, 390] : [1440, 390]) {
    await popup.setViewportSize({
      width,
      height: target === "footer" ? 735 : 900,
    });
    await expect(popup.getByRole("combobox")).toBeVisible();
    if (target === "footer") {
      await popup.getByRole("main").evaluate((element) => {
        element.style.minHeight = "200vh";
      });
      for (const brand of ["aqua", "azul", "puerta"]) {
        await popup.getByRole("combobox").selectOption(brand);
        await expect(popup.getByRole("combobox")).toHaveValue(brand);
        await verifyFooterFrame(popup);
        await verifyFooterScrollContainment(popup, popup);
      }
    }
    expect(
      await popup.evaluate(
        () => document.documentElement.scrollWidth <= window.innerWidth,
      ),
    ).toBe(true);
    await popup.screenshot({
      path: test.info().outputPath(`${target}-${width}.png`),
    });
  }
  const control = popup.getByRole("combobox");
  await control.focus();
  await expect(control).toBeFocused();
}
