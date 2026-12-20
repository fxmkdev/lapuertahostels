import { execFileSync } from "node:child_process";
import assert from "node:assert/strict";
import { mkdtemp, rm, writeFile, appendFile, readFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { FlyMachines } from "./fly-machines.mjs";
import { launchWorker, removeWorker } from "./snapshot-publisher.mjs";
import {
  required,
  immutableImage,
  isAppMachine,
  marker,
  isReleaseMachine,
} from "./snapshot-policy.mjs";

export const environments = ["production", "staging", "preview"];
export function settings(env) {
  const target = required(env, "TARGET");
  assert(environments.includes(target) && env.GITHUB_REF === "refs/heads/main");
  const production = env.SNAPSHOT_PRODUCTION_APP || "lapuertahostels-cms";
  const staging = env.SNAPSHOT_STAGING_APP || "lapuertahostels-cms-staging";
  const preview = env.MEDIA_PREVIEW_APP || "lapuertahostels-media-maintenance";
  assert(new Set([production, staging, preview]).size === 3);
  assert(
    /^\d+$/.test(env.GITHUB_RUN_ID) && /^\d+$/.test(env.GITHUB_RUN_ATTEMPT),
  );
  const app = { production, staging, preview }[target];
  const name = `media-cleanup-${env.GITHUB_RUN_ID}-${env.GITHUB_RUN_ATTEMPT}`;
  const bucket =
    "lapuertahostels-media" + (target === "production" ? "" : "-" + target);
  return {
    app,
    source: target === "preview" ? staging : app,
    name,
    target,
    bucket,
  };
}

async function checkApp(fly, app, target, bucket, templateOnly = false) {
  const machines = await fly.machines(app);
  assert(
    !machines.some(
      (m) =>
        m.config?.metadata?.[marker] ||
        (isReleaseMachine(m) && m.state !== "stopped") ||
        (!templateOnly && m.name?.startsWith("media-cleanup-")),
    ),
  );
  const deployed = machines.filter(isAppMachine);
  assert(deployed.length);
  for (const machine of deployed) {
    const env = machine.config.env;
    assert(
      env.MEDIA_COORDINATION_VERSION === "1" &&
        env.MEDIA_OBJECT_ACLS_ENABLED === "true" &&
        env.MEDIA_STORAGE_BUCKET === bucket &&
        env.MEDIA_STORAGE_ENDPOINT === "https://fly.storage.tigris.dev" &&
        env.DEPLOYMENT_ENVIRONMENT === target,
    );
    assert.equal(immutableImage(machine), immutableImage(deployed[0]));
  }
  return deployed[0];
}

export async function workerConfig(fly, reader = fly) {
  const env = fly.env;
  const { app, source, target, bucket } = settings(env);
  const isPreview = target === "preview";
  const template = await checkApp(
    reader,
    source,
    isPreview ? "staging" : target,
    isPreview ? "lapuertahostels-media-staging" : bucket,
    isPreview,
  );
  if (isPreview) {
    const prefix = required(env, "FLY_PREVIEW_CMS_APP_PREFIX") + "-";
    required(env, "FLY_ORG");
    for (const id of reader.apps().filter((id) => id.startsWith(prefix))) {
      assert(/^[0-9a-f]+$/.test(id.slice(prefix.length)));
      await checkApp(reader, id, target, bucket);
    }
    assert.equal((await fly.machines(app)).length, 0);
  }
  const mode = env.MODE;
  assert(["dry-run", "apply"].includes(mode));
  const manual = env.GITHUB_EVENT_NAME === "workflow_dispatch";
  assert(manual || env.GITHUB_EVENT_NAME === "schedule");
  const policy = env.POLICY;
  if (mode === "apply") assert(["retire", "delete", "both"].includes(policy));
  return {
    template,
    config: {
      image: immutableImage(template),
      env: {
        MEDIA_STORAGE_ENDPOINT: "https://fly.storage.tigris.dev",
        MEDIA_STORAGE_REGION: "auto",
        MEDIA_STORAGE_BUCKET: bucket,
        MEDIA_PUBLIC_BASE_URL: `https://${bucket}.t3.tigrisbucket.io`,
        MEDIA_COORDINATION_VERSION: "1",
        MEDIA_OBJECT_ACLS_ENABLED: "true",
        MEDIA_CLEANUP_APP: app,
        MEDIA_CLEANUP_DATABASE: required(env, "MEDIA_CLEANUP_DATABASE"),
        MEDIA_CLEANUP_RUN: env.GITHUB_RUN_ID,
        DEPLOYMENT_ENVIRONMENT: target,
        MEDIA_CLEANUP_RETIRE: String(["retire", "both"].includes(policy)),
        MEDIA_CLEANUP_DELETE: String(["delete", "both"].includes(policy)),
        MEDIA_CLEANUP_MANUAL: String(manual),
        MEDIA_CLEANUP_OVERRIDE: String(manual && env.OVERRIDE === "true"),
        MEDIA_CLEANUP_LIMIT: env.LIMIT || "20",
      },
      init: {
        cmd: [
          "pnpm",
          "--filter",
          "@lapuertahostels/cms",
          "media",
          "cleanup",
          mode,
        ],
      },
      guest: template.config.guest,
      services: [],
      restart: { policy: "no" },
    },
  };
}

const fields = [
  "overLimit",
  "records",
  "objects",
  "references",
  "requests",
  "retired",
  "restored",
  "deleted",
  "wouldRetire",
  "wouldRestore",
  "wouldDelete",
  "retained",
  "skipped",
  "failed",
  "retiredBytes",
  "deletedBytes",
  "oldestDays",
  "savingsUsdPerMonth",
  "durationMs",
];
export function parseReport(logs) {
  // flyctl prints consecutive, pretty-printed JSON objects.
  const records = JSON.parse(
    "[" + logs.trim().replace(/}\s*\n{/g, "},{") + "]",
  );
  for (const { message } of records) {
    if (!message?.startsWith("MEDIA_CLEANUP ")) continue;
    const report = JSON.parse(message.slice("MEDIA_CLEANUP ".length));
    assert(fields.every((k) => Number.isFinite(report[k]) && report[k] >= 0));
    return Object.fromEntries(fields.map((k) => [k, report[k]]));
  }
}
async function readReport(fly, app, id) {
  for (let i = 0; i < 6; i++) {
    const output = fly.run(
      "flyctl",
      ["logs", "--app", app, "--machine", id, "--json", "--no-tail"],
      { encoding: "utf8", stdio: "pipe", timeout: 15000 },
    );
    const report = parseReport(output);
    if (report) return report;
    await fly.wait(2000);
  }
  throw new Error("Missing cleanup summary");
}
export async function execute(fly, report, reader = fly) {
  const { app, name } = settings(fly.env);
  const { template, config } = await workerConfig(fly, reader);
  const dir = await mkdtemp(join(tmpdir(), "media-cleanup-"));
  try {
    const machine = await launchWorker(fly, app, template, name, dir, config);
    try {
      await fly.completed(app, machine.id);
    } finally {
      Object.assign(report, await readReport(fly, app, machine.id));
    }
    assert.equal(report.failed, 0);
  } finally {
    try {
      await removeWorker(fly, app, name);
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  }
}
export function finalReport(env, metrics) {
  const { target } = settings(env);
  assert(["dry-run", "apply"].includes(env.MODE));
  assert(["success", "failure", "cancelled"].includes(env.STATUS));
  // Even when launch fails or the worker is cancelled, provide an explicit
  // outcome without inventing zero counts for an unfinished inventory.
  const report = {
    target,
    mode: env.MODE,
    status: env.STATUS,
    completedAt: new Date().toISOString(),
  };
  for (const key of fields) {
    const value = metrics[key];
    if (Number.isFinite(value) && value >= 0) report[key] = value;
  }
  if (env.STATUS !== "success") report.failed = Math.max(1, report.failed || 0);
  return report;
}

if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(process.argv[1]).href
) {
  const env = process.env;
  const fly = new FlyMachines(env);
  const { app, name, target } = settings(env);
  const report = {};
  const command = process.argv[2];
  try {
    if (command === "destroy") await removeWorker(fly, app, name);
    else if (command === "report") {
      const metrics = await readFile("media-metrics.json", "utf8")
        .then(JSON.parse)
        .catch(() => ({}));
      const result = finalReport(env, metrics);
      await writeFile("media-summary.json", JSON.stringify(result, null, 2));
      await appendFile(
        env.GITHUB_STEP_SUMMARY,
        "### Media cleanup\n\n| Metric | Value |\n|---|---|\n" +
          Object.entries(result)
            .map(([k, v]) => `| ${k} | ${v} |\n`)
            .join(""),
      );
      if (env.STATUS === "success") assert.equal(result.failed, 0);
    } else {
      assert.equal(command, undefined);
      // Only the dedicated preview app needs write authority. Discover preview
      // writers and the trusted staging digest with a separate read-only token.
      const readerEnv = { ...env, FLY_API_TOKEN: env.MEDIA_FLY_READER };
      const reader =
        target === "preview"
          ? new FlyMachines(readerEnv, {
              run: (cmd, args, options) =>
                execFileSync(cmd, args, { ...options, env: readerEnv }),
            })
          : fly;
      if (target === "preview") required(readerEnv, "FLY_API_TOKEN");
      await execute(fly, report, reader);
    }
  } catch {
    report.failed ||= 1;
    console.error(
      "Media maintenance failed. Inspect private Fly logs and deployment configuration.",
    );
    process.exitCode = 1;
  } finally {
    if (!command) await writeFile("media-metrics.json", JSON.stringify(report));
  }
}
