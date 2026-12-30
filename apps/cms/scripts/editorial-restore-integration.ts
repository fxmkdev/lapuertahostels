import assert from "node:assert/strict";
import type { JsonObject, Payload, PayloadRequest } from "payload";

/** Exercise both migrated globals through the real adapter and native restore API. */
export async function checkGlobalRestoreLimits(
  payload: Payload,
  req: PayloadRequest,
) {
  for (const slug of ["common", "footer"] as const) {
    const initial = await payload.db.createGlobal<JsonObject>({
      slug,
      data: {
        _status: "published",
        createdAt: "2024-01-01T00:00:00Z",
        updatedAt: "2025-01-01T00:00:00Z",
      },
      req,
    });
    let selected = "";
    for (let index = 0; index < 100; index++) {
      const version = await payload.db.createGlobalVersion({
        globalSlug: slug,
        versionData: {
          ...initial,
          ...(slug === "common"
            ? { errorScreen: { heading: { en: `Version ${index}` } } }
            : { newsletter: { title: { en: `Version ${index}` } } }),
        },
        createdAt: new Date(Date.UTC(2025, 0, 1, 0, 0, index)).toISOString(),
        updatedAt: new Date(Date.UTC(2025, 0, 1, 0, 0, index)).toISOString(),
        autosave: false,
        req,
      });
      selected = version.id;
    }
    await payload.restoreGlobalVersion({
      slug,
      id: selected,
      req,
      overrideAccess: false,
    });
    const count = await payload.db.countGlobalVersions({
      global: slug,
      where: { id: { exists: true } },
      req,
    });
    assert.equal(count.totalDocs, 100, `${slug} restore must enforce max:100`);
    const live = await payload.findGlobal({ slug, depth: 0, req });
    assert.equal(live.id, initial.id);
    assert.equal(live._status, "published");
    assert.equal(
      slug === "common"
        ? (live as { errorScreen?: { heading?: string } }).errorScreen?.heading
        : (live as { newsletter?: { title?: string } }).newsletter?.title,
      "Version 99",
    );
  }
}
