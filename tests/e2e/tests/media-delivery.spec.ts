import { expect, test } from "@playwright/test";
import type { APIRequestContext } from "@playwright/test";
import { createId } from "@paralleldrive/cuid2";
import { readFile } from "node:fs/promises";
import { readImageManifest, type Media } from "@lapuertahostels/payload-types";
import { createPage } from "../common/cms";

test.setTimeout(120_000);
const cmsUrl = (path: string) =>
  new URL(path, process.env.CMS_BASE_URL).toString();
const cleanup: string[] = [];
async function publicBytes(url: string) {
  const response = await fetch(url);
  expect(response.ok).toBeTruthy();
  return Buffer.from(await response.arrayBuffer());
}
test.beforeEach(async ({ context }) => {
  // The suite's API key belongs only on CMS API requests.
  await context.setExtraHTTPHeaders({});
});
test.afterEach(async ({ request }) => {
  for (const path of cleanup.splice(0).reverse())
    await request.delete(cmsUrl(path));
});

async function saveMediaFile(
  request: APIRequestContext,
  file: { name: string; mimeType: string; buffer: Buffer },
  id?: string,
) {
  const response = await request[id ? "patch" : "post"](
    cmsUrl(id ? `/api/media/${id}` : "/api/media"),
    {
      multipart: {
        file,
        _payload: JSON.stringify({ alt: "Original-only fixture" }),
      },
    },
  );
  expect(response.ok(), await response.text()).toBeTruthy();
  return (await response.json()).doc as Media;
}

// ICO is copied from the CMS favicon. BMP is an uncompressed 1x1 24-bit image.
for (const { extension, mimeType } of [
  { extension: "ico", mimeType: "image/vnd.microsoft.icon" },
  { extension: "bmp", mimeType: "image/bmp" },
]) {
  test(`${extension.toUpperCase()} uploads and replacements use original-file delivery`, async ({
    request,
  }) => {
    const buffer = await readFile(`./assets/original-only.${extension}`);
    const file = {
      name: `original-only-${createId()}.${extension}`,
      mimeType,
      buffer,
    };
    const original = await saveMediaFile(request, file);
    cleanup.push(`/api/media/${original.id}`);

    async function expectOriginalOnly(saved: Media) {
      const response = await request.get(cmsUrl(`/api/media/${saved.id}`));
      expect(response.ok(), await response.text()).toBeTruthy();
      const persisted = (await response.json()) as Media;
      for (const media of [saved, persisted]) {
        expect(media.imageVariants).toBeNull();
        expect(media.thumbnailURL).toBe(media.url);
        // Fetch without the suite's authenticated CMS request context.
        const download = await fetch(media.url!);
        expect(download.ok).toBeTruthy();
        expect(Buffer.from(await download.arrayBuffer())).toEqual(buffer);
      }
    }
    await expectOriginalOnly(original);

    const optimized = await saveMediaFile(
      request,
      {
        name: `optimized-${createId()}.jpg`,
        mimeType: "image/jpeg",
        buffer: await readFile("./assets/courtyard-orientation-6.jpg"),
      },
      original.id,
    );
    expect(
      readImageManifest(optimized.imageVariants)?.variants.length,
    ).toBeGreaterThan(0);
    expect(optimized.thumbnailURL).toContain("/optimized/");

    const replaced = await saveMediaFile(
      request,
      {
        ...file,
        name: `replacement-${createId()}.${extension}`,
      },
      original.id,
    );
    expect(replaced.id).toBe(original.id);
    await expectOriginalOnly(replaced);
  });
}

test("uploads and replacements preserve originals and publish immutable WebP files", async ({
  page,
  request,
}) => {
  const uploaded = await readFile(
    "./assets/david-hertle-3YCkAhD--Ic-unsplash.jpg",
  );
  const response = await request.post(cmsUrl("/api/media"), {
    multipart: {
      file: {
        name: `delivery-${createId()}.jpg`,
        mimeType: "image/jpeg",
        buffer: uploaded,
      },
      _payload: JSON.stringify({ alt: "Delivery photo" }),
    },
  });
  expect(response.ok(), await response.text()).toBeTruthy();
  let media = (await response.json()).doc as Media;
  cleanup.push(`/api/media/${media.id}`);
  expect(await publicBytes(media.url!)).toEqual(uploaded);
  expect(media.thumbnailURL).toContain("/optimized/");
  const thumbnail = await fetch(media.thumbnailURL!);
  expect(thumbnail.ok).toBeTruthy();
  expect(thumbnail.headers.get("content-type")).toContain("image/webp");
  const originalManifest = readImageManifest(media.imageVariants)!;
  expect(originalManifest).toBeDefined();
  const content = await createPage({
    hero: [
      {
        blockType: "HeroSlides",
        seoPageHeading: "Delivery",
        slides: [{ image: media.id }],
      },
    ],
    seo: { image: media.id },
  });
  cleanup.push(`/api/pages/${content.id}`);
  const forbiddenRequests: string[] = [];
  page.on("request", (req) => {
    if (/imagekit|amazonaws\.com/.test(req.url()))
      forbiddenRequests.push(req.url());
  });
  await page.goto(content.pathname!);
  const image = page.getByTestId("full-image");
  await expect(image).toHaveJSProperty("complete", true);
  const oldUrl = await image.evaluate((el: HTMLImageElement) => el.currentSrc);
  const oldResponse = await fetch(oldUrl);
  expect(oldResponse.headers.get("content-type")).toContain("image/webp");
  expect(oldResponse.headers.get("cache-control")).toContain("max-age=86400");
  expect(oldResponse.headers.get("cache-control")).toContain("immutable");
  const oldBytes = Buffer.from(await oldResponse.arrayBuffer());

  const focal = await request.patch(cmsUrl(`/api/media/${media.id}`), {
    data: { focalX: 100, focalY: 0 },
  });
  expect(focal.ok(), await focal.text()).toBeTruthy();
  media = (await focal.json()).doc;
  expect(readImageManifest(media.imageVariants)?.variants[0].key).not.toBe(
    originalManifest.variants[0].key,
  );
  await page.reload();
  await expect
    .poll(() => image.evaluate((el: HTMLImageElement) => el.currentSrc))
    .not.toBe(oldUrl);
  expect(await publicBytes(oldUrl)).toEqual(oldBytes);
  expect(await publicBytes(media.url!)).toEqual(uploaded);

  const replacement = await readFile("./assets/courtyard-orientation-6.jpg");
  const changed = await request.patch(cmsUrl(`/api/media/${media.id}`), {
    multipart: {
      file: {
        name: `replacement-${createId()}.jpg`,
        mimeType: "image/jpeg",
        buffer: replacement,
      },
      _payload: "{}",
    },
  });
  expect(changed.ok(), await changed.text()).toBeTruthy();
  const replaced = (await changed.json()).doc as Media;
  expect(replaced.id).toBe(media.id);
  expect(readImageManifest(replaced.imageVariants)?.sourceHash).not.toBe(
    originalManifest.sourceHash,
  );
  expect(await publicBytes(replaced.url!)).toEqual(replacement);
  expect(forbiddenRequests).toEqual([]);
});

test("video playback and byte ranges are delivered directly by Tigris", async ({
  page,
  request,
}) => {
  const recording = await page.evaluate(async () => {
    const canvas = document.createElement("canvas");
    canvas.width = 64;
    canvas.height = 64;
    const stream = canvas.captureStream(10);
    const recorder = new MediaRecorder(stream, { mimeType: "video/webm" });
    const chunks: Blob[] = [];
    const stopped = new Promise<void>((resolve) => {
      recorder.onstop = () => resolve();
    });
    recorder.ondataavailable = (event) => chunks.push(event.data);
    recorder.start();
    canvas.getContext("2d")!.fillRect(0, 0, 64, 64);
    await new Promise((resolve) => setTimeout(resolve, 500));
    recorder.stop();
    await stopped;
    stream.getTracks().forEach((track) => track.stop());
    return Array.from(new Uint8Array(await new Blob(chunks).arrayBuffer()));
  });
  const bytes = Buffer.from(recording);
  const uploaded = await request.post(cmsUrl("/api/media"), {
    multipart: {
      file: {
        name: `video-${createId()}.webm`,
        mimeType: "video/webm",
        buffer: bytes,
      },
      _payload: JSON.stringify({ alt: "Test video" }),
    },
  });
  expect(uploaded.ok(), await uploaded.text()).toBeTruthy();
  const media = (await uploaded.json()).doc as Media;
  cleanup.push(`/api/media/${media.id}`);
  const range = await fetch(media.url!, {
    headers: { Range: "bytes=0-15" },
  });
  expect(range.status).toBe(206);
  expect(Buffer.from(await range.arrayBuffer())).toEqual(bytes.subarray(0, 16));
  const content = await createPage({
    hero: [{ blockType: "HeroVideo", video: media.id }],
  });
  cleanup.push(`/api/pages/${content.id}`);
  await page.goto(content.pathname!);
  const video = page.locator("video");
  expect((await video.getAttribute("src"))?.split("?")[0]).toBe(media.url);
  await expect
    .poll(() => video.evaluate((el: HTMLVideoElement) => el.readyState))
    .toBeGreaterThanOrEqual(2);
});
