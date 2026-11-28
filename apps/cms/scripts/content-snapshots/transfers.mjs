// Four small transfers hide object-store latency without holding a bucket on disk.
// Larger files run alone; scratch space is bounded by max(16 MiB, largest file).
export async function mapTransfers(items, work) {
  const results = [];
  let pending = [];
  let index = 0;
  const flush = async () => {
    const batch = await Promise.allSettled(
      pending.map(({ item, index }) => work(item, index)),
    );
    pending = [];
    const failed = batch.find((result) => result.status === "rejected");
    if (failed) throw failed.reason;
    results.push(...batch.map((result) => result.value));
  };
  for (const item of items) {
    const large = (item.Size ?? item.size ?? 0) > 4 * 1024 * 1024;
    if (large) {
      await flush();
      results.push(await work(item, index++));
    } else {
      pending.push({ item, index: index++ });
      if (pending.length === 4) await flush();
    }
  }
  await flush();
  return results;
}
