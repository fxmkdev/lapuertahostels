import { expect, test } from "@playwright/test";
import { createId } from "@paralleldrive/cuid2";
import { create, getMedia } from "../common/cms";

const cmsUrl = (path: string) =>
  new URL(`/api/${path}`, process.env.CMS_BASE_URL).toString();

test("drafts stay private across REST, GraphQL, frontend keys, and custom routing reads", async ({
  request,
}) => {
  const pathname = `/e2e/${createId()}`;
  const created = await request.post(cmsUrl("pages?draft=true&locale=en"), {
    data: {
      _status: "draft",
      brand: "puerta",
      pathname,
      title: "Private draft",
    },
  });
  expect(created.ok(), await created.text()).toBe(true);
  const { doc } = await created.json();
  const linkedBanner = await create("banners", {
    message: "Public banner",
    cta: {
      show: true,
      label: "Read more",
      link: { linkType: "internal", doc: doc.id },
    },
  });
  const publishedPage = await create("pages", {
    brand: "puerta",
    pathname: `/e2e/${createId()}`,
    title: "Visible published title",
  });
  const edited = await request.patch(
    cmsUrl(`pages/${publishedPage.id}?draft=true&locale=en`),
    {
      data: { _status: "draft", title: "Private edited title" },
    },
  );
  expect(edited.ok(), await edited.text()).toBe(true);
  const frontendKey = `frontend-${createId()}`;
  const email = `draft-admin-${createId()}@example.com`;
  const password = `Test-${createId()}!`;
  await create("users", { email, password, role: "admin" });
  const login = await request.post(cmsUrl("users/login"), {
    data: { email, password },
  });
  const { token } = await login.json();
  const key = await request.post(cmsUrl("api-keys"), {
    headers: { Authorization: `JWT ${token}` },
    data: { role: "frontend", enableAPIKey: true, apiKey: frontendKey },
  });
  expect(key.ok(), await key.text()).toBe(true);
  const identity = await request.get(cmsUrl("locale-configs/en"), {
    headers: { Authorization: `api-keys API-Key ${frontendKey}`, Cookie: "" },
  });
  expect(identity.status()).toBe(200);
  for (const authorization of ["", `api-keys API-Key ${frontendKey}`]) {
    const headers = { Authorization: authorization, Cookie: "" };
    const direct = await request.get(cmsUrl(`pages/${doc.id}?draft=true`), {
      headers,
    });
    expect(direct.status()).toBe(404);
    const existing = await request.get(
      cmsUrl(`pages/${publishedPage.id}?draft=true&locale=en`),
      { headers },
    );
    expect(existing.status()).toBe(200);
    expect((await existing.json()).title).toBe("Visible published title");
    const versions = await request.get(cmsUrl("pages/versions"), { headers });
    expect(versions.status()).toBe(403);
    const populated = await request.get(
      cmsUrl(`banners/${linkedBanner.id}?draft=true&depth=3`),
      { headers },
    );
    expect(populated.status()).toBe(200);
    expect(await populated.text()).not.toContain("Private draft");
    const custom = await request.get(
      cmsUrl(`translations?collection=pages&id=${doc.id}&fieldPath=title`),
      { headers },
    );
    expect([401, 403]).toContain(custom.status());
    const result = await request.post(cmsUrl("graphql"), {
      headers,
      data: {
        query: `query { Pages(draft: true, where: {id: {equals: "${doc.id}"}}) { docs { id title } } }`,
      },
    });
    // This repository exposes REST only; no GraphQL route is mounted.
    expect(result.status()).toBe(404);
  }
  const localized = await request.get(
    cmsUrl(
      `pages/localized-pathname?pathname=${encodeURIComponent(pathname)}&locale=es`,
    ),
    {
      headers: { Authorization: `api-keys API-Key ${frontendKey}`, Cookie: "" },
    },
  );
  expect(localized.status()).toBe(404);
  const website = await request.get(
    new URL(`/en${pathname}`, process.env.FRONTEND_BASE_URL).toString(),
  );
  expect(website.status()).toBe(404);
});

test("incomplete drafts are saved but publishing validates them", async ({
  request,
}) => {
  const created = await request.post(cmsUrl("pages?draft=true"), {
    data: { _status: "draft" },
  });
  expect(created.ok(), await created.text()).toBe(true);
  const { doc } = await created.json();
  const publish = await request.patch(cmsUrl(`pages/${doc.id}`), {
    data: { _status: "published" },
  });
  expect(publish.status()).toBe(400);
  const assigned = await request.patch(
    cmsUrl(`pages/${doc.id}?draft=true&locale=en&depth=0`),
    {
      data: {
        brand: "puerta",
        pathname: `/e2e/${createId()}`,
        _status: "draft",
      },
    },
  );
  expect(assigned.ok(), await assigned.text()).toBe(true);
  expect((await assigned.json()).doc.brand).toBe("puerta");
  const brand = await request.post(
    cmsUrl("brands?draft=true&locale=en&depth=0"),
    {
      data: { _status: "draft" },
    },
  );
  expect(brand.ok(), await brand.text()).toBe(true);
  const { doc: brandDraft } = await brand.json();
  expect(brandDraft.id).toMatch(/^[a-f0-9-]{36}$/);
  const editedBrand = await request.patch(
    cmsUrl(`brands/${brandDraft.id}?draft=true&locale=en&depth=0`),
    {
      data: { _status: "draft", name: "Incomplete brand draft" },
    },
  );
  expect(editedBrand.ok(), await editedBrand.text()).toBe(true);
  expect((await editedBrand.json()).doc.id).toBe(brandDraft.id);
});

test("creates redirects and synchronizes home links only on publication while retaining pending brand edits", async ({
  request,
}) => {
  const id = `draft-home-${createId()}`;
  const pathname = `/e2e/${id}`;
  const logo = await getMedia("logo-puerta-simple.png");
  const brand = await create("brands", {
    id,
    name: "Published brand",
    rootPath: pathname,
    themeColor: "puerta",
    logo: logo!.id,
  });
  const home = await create("pages", {
    brand: brand.id,
    pathname,
    title: "Published home",
  });
  const brandUrl = cmsUrl(`brands/${brand.id}?locale=en&depth=0`);
  const pageUrl = cmsUrl(`pages/${home.id}?locale=en`);
  try {
    expect(
      (
        await request.patch(`${brandUrl}&draft=true`, {
          data: { _status: "draft", name: "Pending brand" },
        })
      ).ok(),
    ).toBe(true);
    expect(
      (
        await request.patch(`${pageUrl}&draft=true`, {
          data: { _status: "draft", pathname: `${pathname}/moved` },
        })
      ).ok(),
    ).toBe(true);
    const redirectsUrl = cmsUrl(
      `redirects?where[fromPathname][equals]=${encodeURIComponent(pathname)}`,
    );
    expect((await (await request.get(redirectsUrl)).json()).docs).toHaveLength(
      0,
    );
    expect(
      (await (await request.get(`${brandUrl}&draft=false`)).json()).homeLink
        .doc,
    ).toBe(home.id);
    const published = await request.patch(pageUrl, {
      data: { _status: "published" },
    });
    expect(published.ok(), await published.text()).toBe(true);
    expect((await (await request.get(redirectsUrl)).json()).docs).toHaveLength(
      1,
    );
    const liveBrand = await (
      await request.get(`${brandUrl}&draft=false`)
    ).json();
    const pendingBrand = await (
      await request.get(`${brandUrl}&draft=true`)
    ).json();
    expect(liveBrand.name).toBe("Published brand");
    expect(liveBrand.homeLink.doc).toBeNull();
    expect(pendingBrand.name).toBe("Pending brand");
    expect(pendingBrand.homeLink.doc).toBeNull();
  } finally {
    await request.delete(cmsUrl(`pages/${home.id}`));
    await request.delete(cmsUrl(`brands/${brand.id}`));
  }
});

test("publishes the selected language, preserves other draft translations, and restores history", async ({
  request,
}) => {
  const page = await create("pages", {
    pathname: `/e2e/${createId()}`,
    brand: "puerta",
    title: "Original English",
  });
  const url = cmsUrl(`pages/${page.id}`);
  expect(
    (
      await request.patch(`${url}?locale=es`, {
        data: {
          title: "Español publicado",
          pathname: page.pathname,
          _status: "published",
        },
      })
    ).ok(),
  ).toBe(true);
  for (const [locale, title] of [
    ["en", "Draft English"],
    ["es", "Borrador español"],
  ]) {
    const saved = await request.patch(`${url}?draft=true&locale=${locale}`, {
      data: { title, _status: "draft" },
    });
    expect(saved.ok(), await saved.text()).toBe(true);
  }
  const publish = await request.patch(
    `${url}?locale=en&publishSpecificLocale=en`,
    { data: { _status: "published" } },
  );
  expect(publish.ok(), await publish.text()).toBe(true);
  expect(
    (await (await request.get(`${url}?locale=en&draft=false`)).json()).title,
  ).toBe("Draft English");
  expect(
    (await (await request.get(`${url}?locale=es&draft=false`)).json()).title,
  ).toBe("Español publicado");
  expect(
    (await (await request.get(`${url}?locale=es&draft=true`)).json()).title,
  ).toBe("Borrador español");
  const publishAll = await request.patch(`${url}?locale=en`, {
    data: { _status: "published" },
  });
  expect(publishAll.ok(), await publishAll.text()).toBe(true);
  expect(
    (await (await request.get(`${url}?locale=es&draft=false`)).json()).title,
  ).toBe("Borrador español");
  const versions = await (
    await request.get(
      cmsUrl(`pages/versions?where[parent][equals]=${page.id}&locale=en`),
    )
  ).json();
  const initial = versions.docs.find(
    (version: { version: { title: string } }) =>
      version.version.title === "Original English",
  );
  expect(initial).toBeTruthy();
  const restored = await request.post(cmsUrl(`pages/versions/${initial.id}`));
  expect(restored.ok(), await restored.text()).toBe(true);
  expect((await (await request.get(`${url}?draft=false`)).json()).title).toBe(
    "Original English",
  );
  const unpublished = await request.patch(url, { data: { _status: "draft" } });
  expect(unpublished.ok(), await unpublished.text()).toBe(true);
  expect(
    (await request.get(url, { headers: { Authorization: "" } })).status(),
  ).toBe(404);
});

test("global draft reads expose only published values to public clients", async ({
  request,
}) => {
  const url = cmsUrl("globals/common");
  const publish = await request.post(`${url}?locale=en`, {
    data: {
      _status: "published",
      errorScreen: { heading: "Published heading" },
    },
  });
  expect(publish.ok(), await publish.text()).toBe(true);
  const draft = await request.post(`${url}?locale=en&draft=true`, {
    data: { _status: "draft", errorScreen: { heading: "Private heading" } },
  });
  expect(draft.ok(), await draft.text()).toBe(true);
  const visible = await request.get(`${url}?locale=en&draft=true`, {
    headers: { Authorization: "" },
  });
  expect((await visible.json()).errorScreen.heading).toBe("Published heading");
  const versions = await request.get(cmsUrl("globals/common/versions"), {
    headers: { Authorization: "" },
  });
  expect(versions.status()).toBe(403);
  const history = await (
    await request.get(cmsUrl("globals/common/versions?locale=en&limit=100"))
  ).json();
  const initial = history.docs.find(
    (item: {
      version: { _status: string; errorScreen?: { heading?: string } };
    }) =>
      item.version._status === "published" &&
      item.version.errorScreen?.heading === "Published heading",
  );
  expect(initial).toBeTruthy();
  const restore = await request.post(
    cmsUrl(`globals/common/versions/${initial.id}?draft=true`),
  );
  expect(restore.ok(), await restore.text()).toBe(true);
  const afterRestore = await request.get(`${url}?locale=en&draft=false`, {
    headers: { Authorization: "" },
  });
  expect((await afterRestore.json()).errorScreen.heading).toBe(
    "Published heading",
  );
});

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
