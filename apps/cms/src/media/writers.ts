import type { Payload, PayloadRequest } from "payload";
import { coordination } from "../../scripts/media-coordination.mjs";

type Owner = Awaited<ReturnType<ReturnType<typeof coordination>["claim"]>>;
type Owners = Map<string | number, Promise<Owner>>;
const adapters = new WeakMap<Payload["db"], Owners>();
const standalone = new WeakMap<PayloadRequest, Owner[]>();

function transactionOwners(db: Payload["db"]) {
  const current = adapters.get(db);
  if (current) return current;
  const owners: Owners = new Map();
  adapters.set(db, owners);
  // Collection afterChange and afterOperation both precede the outer commit.
  for (const method of ["commitTransaction", "rollbackTransaction"] as const) {
    const finish = db[method].bind(db);
    db[method] = async (id) => {
      const key = await id;
      const owner = owners.get(key);
      owners.delete(key);
      try {
        await finish(id);
      } catch (error) {
        // An ambiguous commit needs reconciliation before another cleanup.
        if (owner) (await owner).stopHeartbeat();
        throw error;
      }
      if (owner) await (await owner).release();
    };
  }
  return owners;
}

export const isMediaWrite = (operation: string) =>
  [
    "create",
    "update",
    "delete",
    "updateByID",
    "deleteByID",
    "restoreVersion",
  ].includes(operation);

export async function registerWriter(req: PayloadRequest, bucket: string) {
  const db = req.payload.db;
  const id = await req.transactionID;
  const acquire = () => coordination(db.connection.db, bucket).claim("writer");
  if (id != null) {
    const owners = transactionOwners(db);
    if (!owners.has(id)) owners.set(id, acquire());
    try {
      await owners.get(id);
    } catch (error) {
      owners.delete(id);
      throw error;
    }
  } else {
    const registrations = standalone.get(req) ?? [];
    standalone.set(req, registrations);
    const owner = await acquire();
    registrations.push(owner);
  }
}

export async function finishStandalone(req: PayloadRequest) {
  const owner = standalone.get(req)?.pop();
  if (owner) await owner.release();
}
