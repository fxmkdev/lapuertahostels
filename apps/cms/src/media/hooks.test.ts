// @vitest-environment node
import { readFile, mkdtemp, writeFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import sharp from "sharp";
import { expect, test, vi } from "vitest";
import { optimizeMedia } from "./hooks";
import { isOptimizableImageMimeType } from "./optimize";

vi.setConfig({ testTimeout: 30_000 });

const fixtures = [
  { filename: "original-only.ico", mimeType: "image/vnd.microsoft.icon" },
  { filename: "original-only.ico", mimeType: "image/x-icon" },
  { filename: "original-only.bmp", mimeType: "image/bmp" },
  { filename: "original-only.bmp", mimeType: "image/x-ms-bmp" },
];
const fixture = (filename: string) =>
  readFile(
    new URL(`../../../../tests/e2e/assets/${filename}`, import.meta.url),
  );
const previous = {
  recipeVersion: 1,
  sourceHash: "a".repeat(64),
  focalX: 50,
  focalY: 50,
  variants: [
    {
      preset: "natural",
      key: "optimized/old.webp",
      width: 20,
      height: 10,
      mimeType: "image/webp",
      focalX: 50,
      focalY: 50,
      sha256: "b".repeat(64),
    },
  ],
};
const photo = () =>
  sharp({ create: { width: 20, height: 10, channels: 3, background: "red" } });

test.each(fixtures)(
  "$mimeType uploads and replacements clear manifests without derivative writes",
  async ({ filename, mimeType }) => {
    const input = await fixture(filename);
    const store = { read: vi.fn(), write: vi.fn() };
    const hook = optimizeMedia(store);
    for (const originalDoc of [undefined, { imageVariants: previous }]) {
      const data = await hook({
        data: { imageVariants: { injected: true } },
        originalDoc,
        req: { file: { data: input, mimetype: mimeType } },
        context: {},
      } as never);
      expect(data.imageVariants).toBeNull();
    }
    const directory = await mkdtemp(join(tmpdir(), "original-only-"));
    try {
      const tempFilePath = join(directory, filename);
      await writeFile(tempFilePath, input);
      expect(
        await hook({
          data: {},
          originalDoc: { imageVariants: previous },
          req: { file: { tempFilePath, mimetype: mimeType } },
          context: {},
        } as never),
      ).toMatchObject({ imageVariants: null });
    } finally {
      await rm(directory, { recursive: true, force: true });
    }
    expect(store.read).not.toHaveBeenCalled();
    expect(store.write).not.toHaveBeenCalled();
  },
);

test.each(fixtures)(
  "$mimeType focal edits and forced regeneration stay original-only",
  async ({ filename, mimeType }) => {
    const store = { read: vi.fn(), write: vi.fn() };
    for (const args of [
      { data: { focalX: 0 }, context: {} },
      { data: {}, context: { regenerateImages: true } },
    ]) {
      expect(
        await optimizeMedia(store)({
          ...args,
          originalDoc: { filename, mimeType, imageVariants: previous },
          req: {},
        } as never),
      ).toMatchObject({ imageVariants: null });
    }
    expect(store.read).not.toHaveBeenCalled();
    expect(store.write).not.toHaveBeenCalled();
  },
);

test.each(["jpeg", "png", "webp", "avif"] as const)(
  "supported %s uploads still generate derivatives",
  async (format) => {
    const input = await photo().toFormat(format).toBuffer();
    const write = vi.fn(async () => {});
    const result = await optimizeMedia({ read: vi.fn(), write })({
      data: {},
      req: { file: { data: input, mimetype: `image/${format}` } },
      context: {},
    } as never);
    expect(result.imageVariants.variants.length).toBeGreaterThan(0);
    expect(write).toHaveBeenCalled();
  },
);

test.each(["jpeg", "png", "webp", "avif", "heif", "heic"])(
  "corrupt supported image/%s uploads reject saves",
  async (format) => {
    expect(isOptimizableImageMimeType(`image/${format}`)).toBe(true);
    const write = vi.fn();
    await expect(
      optimizeMedia({ read: vi.fn(), write })({
        data: {},
        req: {
          file: { data: Buffer.from("corrupt"), mimetype: `image/${format}` },
        },
        context: {},
      } as never),
    ).rejects.toThrow();
    expect(write).not.toHaveBeenCalled();
  },
);

test("pixel decoding errors after successful metadata reads still reject saves", async () => {
  const png = await photo().png().toBuffer();
  const input = png.subarray(0, png.length - 25);
  await expect(sharp(input).metadata()).resolves.toMatchObject({
    format: "png",
  });
  await expect(
    optimizeMedia({ read: vi.fn(), write: vi.fn() })({
      data: {},
      req: { file: { data: input, mimetype: "image/png" } },
      context: {},
    } as never),
  ).rejects.toThrow();
});

test("failed derivative writes reject saves", async () => {
  const error = new Error("derivative storage unavailable");
  await expect(
    optimizeMedia({ read: vi.fn(), write: vi.fn().mockRejectedValue(error) })({
      data: {},
      originalDoc: { imageVariants: previous },
      req: {
        file: { data: await photo().png().toBuffer(), mimetype: "image/png" },
      },
      context: {},
    } as never),
  ).rejects.toBe(error);
});

test.each([
  {
    mimeType: "image/svg+xml",
    input: Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"/>'),
  },
  { mimeType: "video/webm", input: Buffer.from("video") },
  { mimeType: "image/png", filename: "animated-two-frames.png" },
])("$mimeType original-only uploads retain their fallback", async (file) => {
  const write = vi.fn();
  expect(
    await optimizeMedia({ read: vi.fn(), write })({
      data: {},
      originalDoc: { imageVariants: previous },
      req: {
        file: {
          data: file.input ?? (await fixture(file.filename!)),
          mimetype: file.mimeType,
        },
      },
      context: {},
    } as never),
  ).toMatchObject({ imageVariants: null });
  expect(write).not.toHaveBeenCalled();
});

test("encoder errors reject saves without an original-file fallback", async () => {
  const input = await photo().png().toBuffer();
  const error = new Error("WebP encoding failed");
  vi.spyOn(sharp.prototype, "webp").mockImplementation(() => {
    throw error;
  });
  await expect(
    optimizeMedia({ read: vi.fn(), write: vi.fn() })({
      data: {},
      req: { file: { data: input, mimetype: "image/png" } },
      context: {},
    } as never),
  ).rejects.toBe(error);
});
