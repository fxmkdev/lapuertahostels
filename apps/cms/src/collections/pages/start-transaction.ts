import type { CollectionBeforeValidateHook } from "payload";

/** Start the server transaction before parallel relationship validation reads. */
export const startPageTransaction: CollectionBeforeValidateHook = async ({
  data,
  operation,
  req,
}) => {
  if (operation === "create" && (await req.transactionID) != null) {
    // MongoDB can reject a concurrent command arriving before the first command
    // has started its transaction. Disable pagination to avoid a parallel count.
    await req.payload.find({
      collection: "pages",
      depth: 0,
      limit: 1,
      pagination: false,
      select: { pathname: true },
      overrideAccess: true,
      req,
    });
  }
  return data;
};
