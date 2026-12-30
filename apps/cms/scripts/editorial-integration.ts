import assert from "node:assert/strict";
import { getPayload } from "payload";
import config from "../src/payload.config";
import { checkGlobalRestoreLimits } from "./editorial-restore-integration";
import {
  checkTranslationTransactions,
  integrationRequest,
} from "./editorial-translation-integration";

// This entry point is invoked only against the disposable snapshot-test database.
const database = new URL(process.env.DATABASE_URI!);
assert(database.pathname.startsWith("/editorial_integration_"));
assert(["127.0.0.1", "localhost"].includes(database.hostname));
const payload = await getPayload({
  config: { ...(await config), onInit: () => {} },
});
try {
  await checkTranslationTransactions(payload);
  console.log(
    "PASS real MongoDB translation selection, rollback, and revision/write conflicts",
  );
  await checkGlobalRestoreLimits(payload, await integrationRequest(payload));
  console.log(
    "PASS real MongoDB Common/Footer published restoration retains at most 100 versions",
  );
} finally {
  await payload.destroy();
}
