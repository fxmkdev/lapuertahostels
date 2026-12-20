import assert from "node:assert/strict";
import { test } from "node:test";
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import {
  settings,
  workerConfig,
  parseReport,
  finalReport,
  execute,
} from "./media-cleanup.mjs";
import { alert, stale } from "./media-alerts.mjs";
const env = {
  GITHUB_RUN_ID: "56",
  GITHUB_RUN_ATTEMPT: "1",
  GITHUB_REF: "refs/heads/main",
  GITHUB_EVENT_NAME: "schedule",
  TARGET: "production",
  POLICY: "retire",
  MODE: "apply",
  MEDIA_CLEANUP_DATABASE: "prod",
  OVERRIDE: "true",
};
function machine(target = "production") {
  return {
    region: "cdg",
    image_ref: {
      registry: "registry.fly.io",
      repository: "cms",
      digest: "sha256:abcd",
    },
    config: {
      metadata: { fly_process_group: "app" },
      guest: { cpus: 1 },
      env: {
        MEDIA_COORDINATION_VERSION: "1",
        MEDIA_OBJECT_ACLS_ENABLED: "true",
        MEDIA_STORAGE_BUCKET:
          "lapuertahostels-media" +
          (target === "production" ? "" : "-" + target),
        MEDIA_STORAGE_ENDPOINT: "https://fly.storage.tigris.dev",
        DEPLOYMENT_ENVIRONMENT: target,
      },
    },
  };
}
const metrics = {
  overLimit: 0,
  records: 1,
  objects: 4,
  references: 1,
  requests: 8,
  retired: 1,
  restored: 0,
  deleted: 0,
  wouldRetire: 0,
  wouldDelete: 0,
  wouldRestore: 0,
  retained: 0,
  skipped: 0,
  failed: 0,
  retiredBytes: 100,
  deletedBytes: 0,
  oldestDays: 0,
  savingsUsdPerMonth: 0,
  durationMs: 200,
};
function logs(summary) {
  return ["private log", "MEDIA_CLEANUP " + JSON.stringify(summary)]
    .map((message) => JSON.stringify({ message }, null, 2))
    .join("\n");
}
test("the workflow entry point launches, reads and removes a worker for each target", (t) => {
  const cwd = mkdtempSync(join(tmpdir(), "media-cleanup-cli-"));
  t.after(() => rmSync(cwd, { recursive: true, force: true }));
  const script = fileURLToPath(new URL("./media-cleanup.mjs", import.meta.url));
  const stub = new URL("./test-helpers/media-fly.mjs", import.meta.url);
  for (const target of ["production", "staging", "preview"]) {
    const preview = target === "preview";
    const mode = preview ? "dry-run" : "apply";
    const expected = preview
      ? { ...metrics, retired: 0, retiredBytes: 0, wouldRetire: 1 }
      : metrics;
    execFileSync(process.execPath, ["--import", stub.href, script], {
      cwd,
      timeout: 10000,
      env: {
        ...env,
        TARGET: target,
        MODE: mode,
        GITHUB_EVENT_NAME: preview ? "workflow_dispatch" : "schedule",
        FLY_API_TOKEN: "worker",
        MEDIA_FLY_READER: "reader",
        FLY_ORG: "test",
        FLY_PREVIEW_CMS_APP_PREFIX: "cms-preview",
        TEST_TEMPLATE: JSON.stringify(machine(preview ? "staging" : target)),
        TEST_LOGS: logs(expected),
      },
    });
    const read = (name) => JSON.parse(readFileSync(join(cwd, name), "utf8"));
    assert.deepEqual(read("media-metrics.json"), expected);
    const config = read("worker.json");
    assert.equal(config.env.DEPLOYMENT_ENVIRONMENT, target);
    assert.equal(config.init.cmd.at(-1), mode);
    assert.equal(read("removed.json"), target);
  }
});

test("only trusted workflows, compatible deployments and explicitly enabled policies can apply", async () => {
  const fly = { env, machines: async () => [machine()] };
  assert.throws(() => settings({ ...env, GITHUB_REF: "refs/pull/1/merge" }));
  assert.throws(() => settings({ ...env, TARGET: "e2e" }));
  const { config } = await workerConfig(fly);
  assert.deepEqual(config.services, []);
  assert.equal(config.env.MEDIA_CLEANUP_DELETE, "false");
  assert.equal(config.env.MEDIA_CLEANUP_OVERRIDE, "false");
  assert.equal(config.env.MEDIA_CLEANUP_RETIRE, "true");
  assert.equal(config.image, "registry.fly.io/cms@sha256:abcd");
  await assert.rejects(
    workerConfig({ ...fly, env: { ...env, POLICY: "off" } }),
  );
  for (const mutate of [
    (m) => delete m.config.env.MEDIA_COORDINATION_VERSION,
    (m) => (m.config.metadata.content_snapshot_maintenance = "{}"),
    (m) => (m.config.env.MEDIA_STORAGE_BUCKET = "other"),
    (m) => (m.image_ref.digest = "mixed"),
  ]) {
    const second = machine();
    mutate(second);
    await assert.rejects(
      workerConfig({ ...fly, machines: async () => [machine(), second] }),
    );
  }
});
test("shared preview uses a trusted staging image even without active previews and refuses legacy writers", async () => {
  const fly = {
    env: {
      ...env,
      TARGET: "preview",
      FLY_PREVIEW_CMS_APP_PREFIX: "cms-preview",
      FLY_ORG: "org",
    },
    machines: async () => [],
  };
  const reader = { apps: () => [], machines: async () => [machine("staging")] };
  assert.equal(
    (await workerConfig(fly, reader)).config.env.MEDIA_STORAGE_BUCKET,
    "lapuertahostels-media-preview",
  );
  reader.apps = () => ["cms-preview-abc"];
  reader.machines = async (app) =>
    app.endsWith("-abc") ? [machine("production")] : [machine("staging")];
  await assert.rejects(workerConfig(fly, reader));
});
test("public summaries contain only known numeric counters", () => {
  assert.deepEqual(
    parseReport(logs({ ...metrics, key: "private", error: "secret" })),
    metrics,
  );
  assert.throws(() => parseReport(logs({ ...metrics, records: "secret" })));
});
test("worker exit failure cannot be hidden by a summary and always removes only our Machine", async () => {
  for (const fail of [true, false]) {
    let worker,
      removed = false;
    const fly = {
      env,
      machines: async () => [machine(), ...(worker ? [worker] : [])],
      run: (_, args) => {
        if (args[0] === "logs") return logs(metrics);
        const config = JSON.parse(
          readFileSync(args[args.indexOf("--machine-config") + 1]),
        );
        assert.equal(config.restart.policy, "no");
        worker = { id: "job", name: "media-cleanup-56-1" };
      },
      completed: async () => {
        if (fail) throw Error("exit");
      },
      request: async (path, method) => {
        assert.equal(method, "DELETE");
        assert.match(path, /machines\/job\?force=true$/);
        removed = true;
      },
    };
    const report = {};
    if (fail) await assert.rejects(execute(fly, report), /exit/);
    else await execute(fly, report);
    assert.deepEqual(report, metrics);
    assert(removed);
  }
});
test("alert creates once, updates, and closes only after a successful apply", async () => {
  let issue;
  const request = async (path, body, method) => {
    if (!body) return [[...(issue ? [issue] : [])]];
    if (issue) {
      assert.equal(method, "PATCH");
      Object.assign(issue, body);
    } else
      issue = { number: 1, user: { login: "github-actions[bot]" }, ...body };
  };
  await alert({ ...env, STATUS: "failure" }, request);
  await alert({ ...env, STATUS: "stale" }, request);
  assert.match(issue.body, /48 hours/);
  await alert({ ...env, STATUS: "success", MODE: "dry-run" }, request);
  assert(!issue.state);
  await alert({ ...env, STATUS: "success" }, request);
  assert.equal(issue.state, "closed");
});
test("watch detects missed runs and ignores untrusted branches", async () => {
  const now = Date.now();
  const check = (hours, branch) =>
    stale(
      env,
      async () => [
        {
          artifacts: [
            {
              workflow_run: { head_branch: branch },
              created_at: new Date(now - hours * 3600000).toISOString(),
            },
          ],
        },
      ],
      now,
    );
  assert.equal(await check(48, "main"), false);
  assert.equal(await check(49, "main"), true);
  assert.equal(await check(1, "other"), true);
});

test("summarizes failed launch, cancellation and worker removal without exposing logs", () => {
  for (const STATUS of ["failure", "cancelled"]) {
    const failed = finalReport({ ...env, STATUS }, { key: "private" });
    assert.equal(failed.status, STATUS);
    assert.equal(failed.failed, 1);
    assert(!("key" in failed));
    assert(!("deleted" in failed));
    assert(Number.isFinite(Date.parse(failed.completedAt)));
    const interrupted = finalReport({ ...env, STATUS }, metrics);
    assert.equal(interrupted.failed, 1);
    assert.equal(interrupted.records, 1);
  }
});
