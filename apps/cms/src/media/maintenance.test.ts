// @vitest-environment node
import { readFile } from "node:fs/promises";
import type { Payload } from "payload";
import sharp from "sharp";
import { expect, test, vi } from "vitest";
import { backfillMedia, verifyMedia } from "./maintenance";

const fixtures = [
  { filename: "original-only.ico", mimeType: "image/vnd.microsoft.icon" },
  { filename: "original-only.bmp", mimeType: "image/bmp" },
];
function documents(doc: object) {
  return {
    find: vi.fn().mockResolvedValue({ docs: [doc], hasNextPage: false }),
    db: { updateOne: vi.fn() },
  };
}

test.each(fixtures)(
  "$mimeType backfills skip processing and verification checks original and legacy files",
  async ({ filename, mimeType }) => {
    const input = await readFile(
      new URL(`../../../../tests/e2e/assets/${filename}`, import.meta.url),
    );
    const payload = documents({
      id: "original-only",
      filename,
      mimeType,
      sizes: { thumbnail: { filename: "legacy-thumbnail.png" } },
    });
    const store = { read: vi.fn(async () => input), write: vi.fn() };
    const report = vi.fn(async () => {});
    for (const apply of [false, true])
      await backfillMedia(
        payload as unknown as Payload,
        apply,
        report,
        true,
        store,
      );
    expect(payload.db.updateOne).not.toHaveBeenCalled();
    expect(store.read).not.toHaveBeenCalled();
    expect(store.write).not.toHaveBeenCalled();
    expect(report).toHaveBeenCalledWith({
      id: "original-only",
      status: "skipped",
    });
    await verifyMedia(payload as unknown as Payload, store, report);
    expect(store.read.mock.calls).toEqual([
      [filename],
      ["legacy-thumbnail.png"],
    ]);
    expect(report).toHaveBeenLastCalledWith({
      id: "original-only",
      status: "verified",
      derivatives: 0,
    });
    store.read.mockRejectedValueOnce(new Error("original missing"));
    await expect(
      verifyMedia(payload as unknown as Payload, store, report),
    ).rejects.toThrow("original missing");
    store.read
      .mockResolvedValueOnce(input)
      .mockRejectedValueOnce(new Error("legacy thumbnail missing"));
    await expect(
      verifyMedia(payload as unknown as Payload, store, report),
    ).rejects.toThrow("legacy thumbnail missing");
  },
);

test("verification still rejects supported images with missing manifests or corrupt metadata", async () => {
  const payload = documents({
    id: "photo",
    filename: "photo.png",
    mimeType: "image/png",
  });
  const input = await sharp({
    create: { width: 20, height: 10, channels: 3, background: "red" },
  })
    .png()
    .toBuffer();
  const store = { read: vi.fn(async () => input) };
  await expect(
    verifyMedia(payload as unknown as Payload, store, async () => {}),
  ).rejects.toThrow("Missing image variants for photo");
  store.read.mockResolvedValueOnce(Buffer.from("corrupt"));
  await expect(
    verifyMedia(payload as unknown as Payload, store, async () => {}),
  ).rejects.toThrow("unsupported image format");
});
