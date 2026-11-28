import { expect, test, vi } from "vitest";
import type { CollectionBeforeValidateHook } from "payload";
import { startPageTransaction } from "./start-transaction";

type Args = Parameters<CollectionBeforeValidateHook>[0];
function fixture(operation = "create", transactionID: unknown = "transaction") {
  const find = vi.fn().mockResolvedValue({ docs: [] });
  const data = { title: "Page" };
  const req = { transactionID, payload: { find } };
  return { find, data, req, args: { data, req, operation } as unknown as Args };
}
test("starts a create transaction with one awaited read before relationships validate", async () => {
  const f = fixture("create", Promise.resolve("transaction"));
  expect(await startPageTransaction(f.args)).toBe(f.data);
  expect(f.find).toHaveBeenCalledExactlyOnceWith({
    collection: "pages",
    depth: 0,
    limit: 1,
    pagination: false,
    select: { pathname: true },
    overrideAccess: true,
    req: f.req,
  });
});
test.each([
  ["create", undefined],
  ["create", null],
  ["update", "transaction"],
])(
  "skips writes without a new active transaction: %s",
  async (operation, transactionID) => {
    const f = fixture(operation as string, transactionID);
    f.req.transactionID = transactionID;
    expect(await startPageTransaction(f.args)).toBe(f.data);
    expect(f.find).not.toHaveBeenCalled();
  },
);
test("a failed initial read aborts creation without masking its error", async () => {
  const f = fixture();
  f.find.mockRejectedValue(new Error("Database unavailable"));
  await expect(startPageTransaction(f.args)).rejects.toThrow(
    "Database unavailable",
  );
});
