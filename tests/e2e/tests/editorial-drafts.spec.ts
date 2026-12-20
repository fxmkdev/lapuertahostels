import { expect, test } from "@playwright/test";
import { createId } from "@paralleldrive/cuid2";
import { create } from "../common/cms";

const cmsUrl = (path: string) =>
  new URL(`/api/${path}`, process.env.CMS_BASE_URL).toString();

test("editor autosaves, reloads drafts, and publishes through the active-language control", async ({
  browser,
  request,
}) => {
  test.setTimeout(120_000);
  const document = await create("pages", {
    pathname: `/e2e/${createId()}`,
    brand: "puerta",
    title: "Before autosave",
  });
  const email = `draft-${createId()}@example.com`;
  const password = `Test-${createId()}!`;
  await create("users", { email, password, role: "editor" });
  const context = await browser.newContext({ extraHTTPHeaders: {} });
  try {
    expect(
      (
        await context.request.post(cmsUrl("users/login"), {
          data: { email, password },
        })
      ).ok(),
    ).toBe(true);
    const page = await context.newPage();
    await page.goto(
      new URL(
        `/admin/collections/pages/${document.id}?locale=en`,
        process.env.CMS_BASE_URL,
      ).toString(),
    );
    await page
      .getByRole("textbox", { name: /^Title/ })
      .fill("Autosaved English");
    await expect
      .poll(
        async () =>
          (
            await (
              await request.get(
                cmsUrl(`pages/${document.id}?draft=true&locale=en`),
              )
            ).json()
          ).title,
        { timeout: 20000 },
      )
      .toBe("Autosaved English");
    expect(
      (
        await (
          await request.get(
            cmsUrl(`pages/${document.id}?draft=false&locale=en`),
          )
        ).json()
      ).title,
    ).toBe("Before autosave");
    await page.reload();
    await expect(page.getByRole("textbox", { name: /^Title/ })).toHaveValue(
      "Autosaved English",
    );
    await page.locator("#action-revert-to-published").click();
    await page.locator("#confirm-action").click();
    await expect(page.getByRole("textbox", { name: /^Title/ })).toHaveValue(
      "Before autosave",
    );
    await page
      .getByRole("textbox", { name: /^Title/ })
      .fill("Autosaved English");
    await page.getByRole("button", { name: /^Publish in English/ }).click();
    await expect
      .poll(
        async () =>
          (
            await (
              await request.get(
                cmsUrl(`pages/${document.id}?draft=false&locale=en`),
              )
            ).json()
          ).title,
      )
      .toBe("Autosaved English");
  } finally {
    await context.close();
  }
});

test("translation flushes the source draft, refreshes saved state, and subsequent autosaves retain target drafts", async ({
  browser,
  request,
}) => {
  test.setTimeout(90_000);
  const document = await create("pages", {
    pathname: `/e2e/${createId()}`,
    brand: "puerta",
    title: "Published source",
  });
  const email = `translate-${createId()}@example.com`;
  const password = `Test-${createId()}!`;
  await create("users", { email, password, role: "editor" });
  const context = await browser.newContext({ extraHTTPHeaders: {} });
  let finishTranslation!: () => void;
  const ready = new Promise<void>((resolve) => {
    finishTranslation = resolve;
  });
  let source: string | undefined;
  let translationRequests = 0;
  try {
    expect(
      (
        await context.request.post(cmsUrl("users/login"), {
          data: { email, password },
        })
      ).ok(),
    ).toBe(true);
    const page = await context.newPage();
    // The browser contract is tested with a deterministic provider response. Server
    // transaction/conflict handling is covered by the CMS tests and native API checks.
    await page.route("**/api/auto-translate?*", async (route) => {
      const url = cmsUrl(`pages/${document.id}?draft=true`);
      source = (await (await request.get(`${url}&locale=en`)).json()).title;
      await ready;
      if (++translationRequests === 1) {
        const changed = await request.patch(`${url}&locale=en`, {
          data: { _status: "draft", title: "Source changed concurrently" },
        });
        await route.fulfill({ status: changed.ok() ? 409 : 500 });
        return;
      }
      const saved = await request.patch(`${url}&locale=es`, {
        data: { _status: "draft", title: "Traducción guardada" },
      });
      await route.fulfill({ status: saved.ok() ? 204 : 500 });
    });
    await page.goto(
      new URL(
        `/admin/collections/pages/${document.id}?locale=en`,
        process.env.CMS_BASE_URL,
      ).toString(),
    );
    const title = page.getByRole("textbox", { name: /^Title/ });
    await title.fill("Latest source draft");
    await page
      .getByRole("button", { name: "Translations…", exact: true })
      .last()
      .click();
    await expect(
      page.getByRole("cell", { name: "Latest source draft", exact: true }),
    ).toBeVisible();
    await page
      .getByRole("button", { name: "Auto-Translate", exact: true })
      .click();
    for (const checkbox of await page.locator('input[name^="locale-"]').all()) {
      if ((await checkbox.getAttribute("name")) !== "locale-es")
        await checkbox.uncheck();
    }
    await page
      .getByRole("button", {
        name: "Translate to Selected Locales",
        exact: true,
      })
      .click();
    await expect.poll(() => source).toBe("Latest source draft");
    await expect(title).toBeDisabled();
    finishTranslation();
    await expect(
      page.getByText(
        "Content changed while translating. Reload translations and try again.",
        { exact: true },
      ),
    ).toBeVisible();
    await expect(title).toHaveValue("Source changed concurrently");
    await page
      .getByRole("button", {
        name: "Translate to Selected Locales",
        exact: true,
      })
      .click();
    await expect(
      page.getByRole("cell", { name: "Traducción guardada", exact: true }),
    ).toBeVisible();
    expect(source).toBe("Source changed concurrently");
    await expect(
      page.getByText(
        "Translations saved as draft. Review and publish when ready.",
        { exact: true },
      ),
    ).toBeVisible();
    await page.keyboard.press("Escape");
    await title.fill("Source after translation");
    await expect
      .poll(
        async () =>
          (
            await (
              await request.get(
                cmsUrl(`pages/${document.id}?draft=true&locale=en`),
              )
            ).json()
          ).title,
      )
      .toBe("Source after translation");
    expect(
      (
        await (
          await request.get(cmsUrl(`pages/${document.id}?draft=true&locale=es`))
        ).json()
      ).title,
    ).toBe("Traducción guardada");
    expect(
      (
        await (
          await request.get(
            cmsUrl(`pages/${document.id}?draft=false&locale=en`),
          )
        ).json()
      ).title,
    ).toBe("Published source");
  } finally {
    finishTranslation();
    await context.close();
  }
});
