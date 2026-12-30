import type { MigrateDownArgs, MigrateUpArgs } from "@payloadcms/db-mongodb";
import { initializeEditorialDrafts } from "../common/initialize-editorial-drafts";
import { invalidateFrontendContent } from "../plugins/frontend-cache-invalidation";

export async function up({ payload, req }: MigrateUpArgs): Promise<void> {
  const initialized = await initializeEditorialDrafts(payload, req);
  if (initialized) await invalidateFrontendContent(req);
  payload.logger.info({
    msg: "Initialized editorial drafts and published history",
    initialized,
  });
}

export async function down(_: MigrateDownArgs): Promise<void> {
  // Keep published state and history on code rollback; deleting drafts would lose editors' work.
}
