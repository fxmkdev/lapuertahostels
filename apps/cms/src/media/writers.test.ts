// @vitest-environment node
import { expect, test, vi } from "vitest";
import type { PayloadRequest } from "payload";
import { finishStandalone, registerWriter } from "./writers";
const claim = vi.hoisted(() => vi.fn());
vi.mock("../../scripts/media-coordination.mjs", () => ({
  coordination: () => ({ claim }),
}));

test.each(["commitTransaction", "rollbackTransaction"] as const)(
  "holds outer and nested writer registrations through %s",
  async (method) => {
    const release = vi.fn();
    claim.mockResolvedValue({ release });
    const db = {
      connection: { db: {} },
      commitTransaction: vi.fn(),
      rollbackTransaction: vi.fn(),
    };
    db[method].mockImplementation(() => expect(release).not.toHaveBeenCalled());
    const req = {
      payload: { db },
      transactionID: Promise.resolve("tx"),
    } as unknown as PayloadRequest;
    await registerWriter(req, "bucket");
    await registerWriter(req, "bucket");
    await finishStandalone(req);
    expect(release).not.toHaveBeenCalled();
    await req.payload.db[method]("tx");
    expect(release).toHaveBeenCalledTimes(1);
  },
);
test("ambiguous commit holds the writer even when Payload subsequently rolls back", async () => {
  const owner = { release: vi.fn(), stopHeartbeat: vi.fn() };
  claim.mockResolvedValue(owner);
  const db = {
    connection: { db: {} },
    commitTransaction: vi.fn().mockRejectedValue(new Error("lost")),
    rollbackTransaction: vi.fn(),
  };
  const req = {
    payload: { db },
    transactionID: "tx",
  } as unknown as PayloadRequest;
  await registerWriter(req, "bucket");
  await expect(req.payload.db.commitTransaction("tx")).rejects.toThrow("lost");
  await req.payload.db.rollbackTransaction("tx");
  expect(owner.release).not.toHaveBeenCalled();
  expect(owner.stopHeartbeat).toHaveBeenCalled();
});
test("standalone operations release once after success or error", async () => {
  const release = vi.fn();
  claim.mockResolvedValue({ release });
  const req = {
    payload: { db: { connection: { db: {} } } },
  } as unknown as PayloadRequest;
  await registerWriter(req, "bucket");
  await finishStandalone(req);
  await finishStandalone(req);
  expect(release).toHaveBeenCalledTimes(1);
});
