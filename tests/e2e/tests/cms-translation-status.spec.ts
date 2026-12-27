import { createId } from "@paralleldrive/cuid2";
import { expect, test } from "@playwright/test";
import { MongoClient, ObjectId } from "mongodb";
import { paragraph, richTextRoot, text } from "@lapuertahostels/rich-text";

import { create, createPage } from "../common/cms";

const cmsUrl = (path: string) =>
  new URL(path, process.env.CMS_BASE_URL).toString();
let editorId: string;
let sourceId: string;

test.beforeEach(async ({ page }) => {
  const email = `translation-${createId()}@example.com`;
  const password = createId();
  const editor = await create("users", { email, password, role: "editor" });
  editorId = editor.id;
  const source = await createPage({
    content: [
      {
        blockType: "LeadText",
        text: richTextRoot(paragraph(text("Welcome to La Puerta"))),
        cta: { show: false },
      },
    ],
  });
  sourceId = source.id;
  const client = new MongoClient(
    process.env.CMS_DATABASE_URI ??
      process.env.DATABASE_URI ??
      "mongodb://localhost:27017/website-cms",
  );
  try {
    await client.connect();
    // Keep real gaps in storage so fallback values cannot satisfy the check.
    await client
      .db()
      .collection("pages")
      .updateOne(
        { _id: new ObjectId(source.id) },
        {
          $set: {
            "content.0.heading": { es: "Bienvenidos" },
            "seo.description": { en: "Stay with us at La Puerta Hostels." },
          },
        },
      );
  } finally {
    await client.close();
  }
  await page.context().setExtraHTTPHeaders({});
  const login = await page.request.post(cmsUrl("/api/users/login"), {
    data: { email, password },
  });
  expect(login.ok(), await login.text()).toBeTruthy();
});

test.afterEach(async ({ request }) => {
  if (sourceId)
    await request.delete(cmsUrl(`/api/pages/${sourceId}?overrideLock=true`));
  if (editorId) await request.delete(cmsUrl(`/api/users/${editorId}`));
});

test("opens a collapsed block and updates completeness from unsaved input", async ({
  page,
}) => {
  await page.goto(cmsUrl(`/admin/collections/pages/${sourceId}?locale=en`));
  const panel = page.getByRole("region", { name: "Translation status" });
  await expect(
    panel.getByRole("button", {
      name: "English: 1 missing field",
      exact: true,
    }),
  ).toBeEnabled();
  await expect(
    panel.getByRole("button", {
      name: "Español: 1 missing field",
      exact: true,
    }),
  ).toBeVisible();
  await test.info().attach("translation-summary", {
    body: await panel.screenshot(),
    contentType: "image/png",
  });
  await panel
    .getByRole("button", {
      name: "Content › Lead Text 1 › Heading",
      exact: true,
    })
    .click();
  const heading = page.locator("#field-content__0__heading");
  await expect(heading).toBeFocused();
  await heading.fill("Welcome");
  await expect(
    panel.getByRole("button", { name: "English: ✓ Complete", exact: true }),
  ).toBeEnabled();
  await expect(
    page.getByRole("alert").filter({ hasText: "Unable to open this field" }),
  ).toHaveCount(0);
  await test.info().attach("missing-field-navigation", {
    body: await page.screenshot(),
    contentType: "image/png",
  });
});

test("keeps the unsaved-change prompt and focuses SEO after changing language", async ({
  page,
}) => {
  await page.goto(cmsUrl(`/admin/collections/pages/${sourceId}?locale=en`));
  const panel = page.getByRole("region", { name: "Translation status" });
  await expect(
    panel.getByRole("button", {
      name: "English: 1 missing field",
      exact: true,
    }),
  ).toBeEnabled();
  await page.locator("#field-title").fill("Unsaved title");
  const spanish = panel.getByRole("button", {
    name: "Español: 1 missing field",
    exact: true,
  });
  await expect(spanish).toBeEnabled();
  await spanish.click();
  await panel
    .getByRole("link", { name: "SEO › Description", exact: true })
    .click();
  await expect(
    page.getByRole("heading", { name: "Leave without saving" }),
  ).toBeVisible();
  await page.getByRole("button", { name: "Stay on this page" }).click();
  await expect(page.locator("#field-title")).toHaveValue("Unsaved title");
  await panel
    .getByRole("link", { name: "SEO › Description", exact: true })
    .click();
  await page.getByRole("button", { name: "Leave anyway" }).click();
  await expect(page).toHaveURL(/locale=es/);
  const description = page.locator("#field-seo__description");
  await expect(description).toBeFocused();
  await expect(description).toHaveValue("");
  await description.fill("Alójate con nosotros en La Puerta Hostels.");
  await expect(
    panel.getByRole("button", { name: "Español: ✓ Complete", exact: true }),
  ).toBeEnabled();
  const saved = page.waitForResponse(
    (response) =>
      response.request().method() === "PATCH" &&
      response.url().includes(`/api/pages/${sourceId}`),
  );
  await page.getByRole("button", { name: "Save", exact: true }).click();
  const savedResponse = await saved;
  const savedBody = await savedResponse.json();
  expect(savedResponse.ok(), JSON.stringify(savedBody)).toBeTruthy();
  const stored = savedBody.doc;
  expect(stored.seo.description).toBe(
    "Alójate con nosotros en La Puerta Hostels.",
  );
  expect(stored).not.toHaveProperty("translationStatus");
});

test("opens and focuses a missing rich-text translation", async ({ page }) => {
  const client = new MongoClient(
    process.env.CMS_DATABASE_URI ??
      process.env.DATABASE_URI ??
      "mongodb://localhost:27017/website-cms",
  );
  try {
    await client.connect();
    await client
      .db()
      .collection("pages")
      .updateOne(
        { _id: new ObjectId(sourceId) },
        { $unset: { "content.0.text.es": "" } },
      );
  } finally {
    await client.close();
  }
  await page.goto(cmsUrl(`/admin/collections/pages/${sourceId}?locale=es`));
  const panel = page.getByRole("region", { name: "Translation status" });
  await expect(
    panel.getByRole("button", {
      name: "Español: 2 missing fields",
      exact: true,
    }),
  ).toBeEnabled();
  await panel
    .getByRole("button", { name: "Content › Lead Text 1 › Text", exact: true })
    .click();
  await expect(page.locator('[contenteditable="true"]').first()).toBeFocused();
});

test("opens a missing field inside a nested collapsed room row", async ({
  page,
}) => {
  const client = new MongoClient(
    process.env.CMS_DATABASE_URI ??
      process.env.DATABASE_URI ??
      "mongodb://localhost:27017/website-cms",
  );
  try {
    await client.connect();
    await client
      .db()
      .collection("pages")
      .updateOne(
        { _id: new ObjectId(sourceId) },
        {
          $set: {
            "content.1": {
              id: createId(),
              blockType: "RoomList",
              rooms: [
                {
                  id: createId(),
                  heading: { es: "Dormitorio" },
                  images: [],
                  cta: { show: false },
                },
              ],
            },
          },
        },
      );
  } finally {
    await client.close();
  }
  await page.goto(cmsUrl(`/admin/collections/pages/${sourceId}?locale=en`));
  const panel = page.getByRole("region", { name: "Translation status" });
  await expect(
    panel.getByRole("button", {
      name: "English: 2 missing fields",
      exact: true,
    }),
  ).toBeEnabled();
  await panel
    .getByRole("button", {
      name: "Content › Room List 2 › Rooms 1 › Heading",
      exact: true,
    })
    .click();
  await expect(
    page.locator("#field-content__1__rooms__0__heading"),
  ).toBeFocused();
});
