import { writeFile, rename, readFile } from "node:fs/promises";
import { performance } from "node:perf_hooks";
import { MongoClient } from "mongodb";
import { cleanup, newSummary } from "./cleanup";
import { withMediaJob } from "../../scripts/media-coordination.mjs";
import { S3Client } from "@aws-sdk/client-s3";
import { getPayload } from "payload";
import { createMediaStore, mediaStorageFromEnv } from "./storage";
import { copyBatch, listObjects } from "./copy";
import { backfillMedia, verifyMedia, mediaDocuments } from "./maintenance";
import { optimizeImage } from "./optimize";

const [command = "help", mode = "dry-run", ...paths] = process.argv.slice(2);
const apply = mode === "apply";
const reportFile = process.env.MEDIA_MIGRATION_REPORT;
const results: object[] = [];
async function report(value: object) {
  if (reportFile) results.push(value);
  if (!process.env.MEDIA_CLEANUP_RUN) console.log(JSON.stringify(value));
  if (reportFile) {
    const temporary = `${reportFile}.tmp`;
    await writeFile(
      temporary,
      JSON.stringify({ command, mode, results }, null, 2),
      { mode: 0o600 },
    );
    await rename(temporary, reportFile);
  }
}
async function run() {
  if (
    ![
      "inventory",
      "copy",
      "verify-copy",
      "backfill",
      "verify",
      "cleanup",
      "benchmark",
    ].includes(command)
  ) {
    console.log(
      "Usage: pnpm --filter cms media <inventory|copy|verify-copy|backfill|verify|cleanup|benchmark> <dry-run|apply> [benchmark image paths...]\nReports: MEDIA_MIGRATION_REPORT. Copy source: SOURCE_STORAGE_ENDPOINT/REGION/BUCKET plus SOURCE_STORAGE_ACCESS_KEY_ID/SECRET_ACCESS_KEY or AWS_PROFILE. Backfill override: MEDIA_REGENERATE_ALL=true. Cleanup requires an allowlisted target and coordinated CMS writers.",
    );
    return;
  }
  if (!["apply", "dry-run"].includes(mode))
    throw new Error("Use apply or dry-run explicitly");
  if (command === "benchmark") {
    for (const path of paths) {
      const input = await readFile(path);
      const start = performance.now();
      let bytes = 0;
      const manifest = await optimizeImage({
        input,
        point: { x: 50, y: 50 },
        write: async (_key, buffer) => {
          bytes += buffer.length;
        },
      });
      await report({
        path,
        milliseconds: Math.round(performance.now() - start),
        originalBytes: input.length,
        outputBytes: bytes,
        outputs: manifest?.variants.length ?? 0,
        peakRSSKiB: process.resourceUsage().maxRSS,
      });
    }
    return;
  }
  if (
    command === "backfill" &&
    apply &&
    process.env.MEDIA_OPTIMIZATION_ENABLED === "false"
  )
    throw new Error("Enable image optimization before applying the backfill");
  const storage = mediaStorageFromEnv();
  const store = createMediaStore(storage, command === "cleanup");
  try {
    if (command === "cleanup") {
      const summary = newSummary();
      const start = Date.now();
      const client = new MongoClient(process.env.DATABASE_URI!);
      try {
        await cleanup(client.db(), store, apply, report, summary);
      } catch (error) {
        summary.failed ||= 1;
        throw error;
      } finally {
        await client.close();
        summary.savingsUsdPerMonth = (summary.deletedBytes / 2 ** 30) * 0.02;
        console.log(
          "MEDIA_CLEANUP " +
            JSON.stringify({ ...summary, durationMs: Date.now() - start }),
        );
      }
      return;
    }
    if (
      ["copy", "verify-copy"].includes(command) ||
      (command === "inventory" && process.env.SOURCE_STORAGE_BUCKET)
    ) {
      const required = (name: string) => {
        const value = process.env[`SOURCE_STORAGE_${name}`];
        if (!value) throw new Error(`Missing SOURCE_STORAGE_${name}`);
        return value;
      };
      const sourceBucket = required("BUCKET");
      const endpoint = required("ENDPOINT");
      if (sourceBucket === storage.bucket && endpoint === storage.endpoint)
        throw new Error("Source and target must differ");
      const source = new S3Client({
        endpoint,
        region: required("REGION"),
        credentials: process.env.SOURCE_STORAGE_ACCESS_KEY_ID
          ? {
              accessKeyId: required("ACCESS_KEY_ID"),
              secretAccessKey: required("SECRET_ACCESS_KEY"),
              sessionToken: process.env.SOURCE_STORAGE_SESSION_TOKEN,
            }
          : undefined,
      });
      try {
        const pending: string[] = [];
        const flush = () =>
          copyBatch(
            pending.splice(0),
            {
              source,
              target: store.client,
              sourceBucket,
              targetBucket: storage.bucket,
              apply,
              verifyOnly: command === "verify-copy",
            },
            report,
          );
        for await (const object of listObjects(source, sourceBucket)) {
          if (command === "inventory")
            await report({
              key: object.Key,
              bytes: object.Size,
              modified: object.LastModified,
            });
          else {
            pending.push(object.Key!);
            if (pending.length === 4) await flush();
          }
        }
        await flush();
      } finally {
        source.destroy();
      }
      if (command !== "inventory") return;
    }
    const { default: config } = await import("../payload.config");
    const payload = await getPayload({
      config: { ...(await config), onInit: () => {} },
    });
    try {
      if (command === "inventory")
        for await (const doc of mediaDocuments(payload))
          await report({
            id: doc.id,
            filename: doc.filename,
            mimeType: doc.mimeType,
          });
      if (command === "backfill")
        await backfillMedia(
          payload,
          apply,
          report,
          process.env.MEDIA_REGENERATE_ALL === "true",
          store,
        );
      if (command === "verify") await verifyMedia(payload, store, report);
    } finally {
      await payload.destroy();
    }
  } finally {
    store.client.destroy();
  }
}
try {
  if (apply && ["copy", "backfill"].includes(command))
    await withMediaJob(process.env, command, run);
  else await run();
} catch (error) {
  if (process.env.MEDIA_CLEANUP_RUN) throw new Error("Media cleanup failed");
  await report({
    status: "failed",
    error: error instanceof Error ? error.message : String(error),
  });
  throw error;
}
