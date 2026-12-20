// @vitest-environment node
import { randomUUID } from "node:crypto";
import { expect, test, vi } from "vitest";
import { createMediaStore } from "./storage";
import { checksum } from "./optimize";

// Explicit opt-in. Never point this smoke test at a CMS or snapshot bucket.
const bucket = process.env.TIGRIS_ACL_TEST_BUCKET;
test.skipIf(!bucket)(
  "disposable Tigris object becomes private and public again on reuse",
  async () => {
    if (!bucket || !/^media-acl-test-[a-z0-9-]+$/.test(bucket))
      throw new Error("Expected disposable ACL bucket");
    const publicBaseUrl = `https://${bucket}.t3.tigrisbucket.io`;
    const store = createMediaStore({
      bucket,
      publicBaseUrl,
      region: "auto",
      endpoint: "https://fly.storage.tigris.dev",
      accessKeyId: process.env.TIGRIS_ACL_TEST_KEY_ID!,
      secretAccessKey: process.env.TIGRIS_ACL_TEST_SECRET!,
    });
    const body = Buffer.from("disposable ACL check " + randomUUID());
    const key = `optimized/v1/${checksum(body)}/50-50/preview-32x32.webp`;
    const write = () => store.write(key, body, "image/webp", checksum(body));
    const anonymous = async () => {
      const response = await fetch(store.url(key) + "?probe=" + randomUUID(), {
        cache: "no-store",
      });
      await response.body?.cancel();
      return response.status;
    };
    vi.stubEnv("MEDIA_OBJECT_ACLS_ENABLED", "true");
    try {
      await write();
      expect(await anonymous()).toBe(200);
      await store.retire(key, []);
      const state = await store.state(key);
      expect(state.isPublic).toBe(false);
      const clock = state.tags.find((t) => t.Key === "retired-at")?.Value;
      expect(clock).toBeTruthy();
      expect(
        state.tags.find((t) => t.Key === "media-private-since")?.Value,
      ).toBe(clock);
      expect([403, 404]).toContain(await anonymous());
      expect(await store.read(key)).toEqual(body);
      await write();
      expect(await anonymous()).toBe(200);
      expect(await store.state(key)).toEqual({ tags: [], isPublic: true });
    } finally {
      vi.unstubAllEnvs();
      try {
        await store.remove(key);
      } finally {
        store.client.destroy();
      }
    }
  },
  60000,
);
