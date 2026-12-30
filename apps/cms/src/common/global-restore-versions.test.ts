// @vitest-environment node
import { expect, test, vi } from "vitest";
import { restoreVersionOperationGlobal } from "payload";

test.each(["common", "footer"])(
  "native %s restoration enforces the cap for published and draft restores",
  async (slug) => {
    for (const draft of [false, true]) {
      let versions = Array.from({ length: 100 }, (_, index) => ({
        id: String(index),
        updatedAt: new Date(Date.UTC(2025, 0, 1, 0, 0, index)).toISOString(),
        version: {
          id: "global",
          _status: "published",
          title: "Restored content",
          createdAt: "2024-01-01T00:00:00Z",
          updatedAt: "2025-01-01T00:00:00Z",
        },
      }));
      let live = { ...versions[0].version, title: "Current published content" };
      const payload = {
        config: { defaultDepth: 0, maxDepth: 10, localization: false },
        logger: { error: vi.fn() },
        findGlobal: async () => structuredClone(live),
        db: {
          beginTransaction: async () => null,
          findGlobalVersions: async ({ page }: { page?: number }) => ({
            docs: page
              ? versions
                  .toSorted((a, b) => b.updatedAt.localeCompare(a.updatedAt))
                  .slice(page - 1, page)
              : [structuredClone(versions[0])],
          }),
          findGlobal: async () => structuredClone(live),
          updateGlobal: async ({ data }: { data: typeof live }) =>
            (live = structuredClone(data)),
          createGlobalVersion: async ({
            versionData,
            updatedAt,
          }: {
            versionData: typeof live;
            updatedAt: string;
          }) => {
            const version = {
              id: "restored",
              version: structuredClone(versionData),
              updatedAt,
            };
            versions.unshift(version);
            return version;
          },
          deleteVersions: async ({
            where,
          }: {
            where: { updatedAt: { less_than_equal: string } };
          }) => {
            versions = versions.filter(
              (version) => version.updatedAt > where.updatedAt.less_than_equal,
            );
          },
        },
      };
      const result = await restoreVersionOperationGlobal({
        id: "0",
        globalConfig: {
          slug,
          fields: [],
          hooks: {},
          versions: { max: 100, drafts: { autosave: true } },
        },
        overrideAccess: true,
        req: { payload, context: {}, locale: "en" },
        draft,
      } as unknown as Parameters<typeof restoreVersionOperationGlobal>[0]);
      expect(versions).toHaveLength(100);
      expect(versions[0].version._status).toBe(draft ? "draft" : "published");
      expect(live.title).toBe(
        draft ? "Current published content" : "Restored content",
      );
      expect(result.title).toBe("Restored content");
      if (!draft) expect(result.id).toBe("global");
      expect(payload.logger.error).not.toHaveBeenCalled();
    }
  },
);
