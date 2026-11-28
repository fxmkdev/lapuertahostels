import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import {
  existsSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";

const manual = readFileSync(
  new URL("../../.github/workflows/content-snapshot.yml", import.meta.url),
  "utf8",
);
const deploy = readFileSync(
  new URL("../../.github/workflows/deploy-version.yml", import.meta.url),
  "utf8",
);
const commit = "a".repeat(40);

function job(workflow, name) {
  const match = new RegExp(
    `^  ${name}:\\n([\\s\\S]*?)(?=^  [\\w-]+:|$(?![\\s\\S]))`,
    "m",
  ).exec(workflow);
  assert(match, `Missing workflow job ${name}`);
  return match[1];
}
function step(jobText, name) {
  const start = jobText.indexOf(`      - name: ${name}\n`);
  assert(start >= 0, `Missing workflow step ${name}`);
  return jobText.slice(start).split(/\n      - /, 1)[0];
}
function script(stepText) {
  const match = /^        run: \|\n([\s\S]*)/.exec(
    stepText.slice(stepText.indexOf("        run: |")),
  );
  assert(match, "Missing workflow shell script");
  return match[1].replace(/^ {10}/gm, "");
}
const publish = job(manual, "publish");
const automatic = job(deploy, "snapshot-publish");

test("manual publication rejects branches before requesting production credentials", () => {
  const guard = job(manual, "validate-ref");
  assert.match(guard, /permissions: \{\}/);
  assert.doesNotMatch(guard, /environment:|secrets\./);
  const run = script(
    step(guard, "Require the deployed production release tag"),
  );
  for (const refType of ["branch", "", "tag"]) {
    const result = spawnSync("bash", ["-c", run], {
      env: { ...process.env, GITHUB_REF_TYPE: refType },
      encoding: "utf8",
    });
    assert.equal(result.status, refType === "tag" ? 0 : 1, result.stderr);
    if (refType !== "tag")
      assert.match(result.stdout, /::error::.*deployed production release tag/);
  }
  assert.match(publish, /needs: validate-ref/);
  assert.match(publish, /if: github.ref_type == 'tag'/);
  assert.match(publish, /environment: production-cms/);
  assert.match(
    publish,
    /uses: actions\/checkout@v6\s+with:\s+ref: \$\{\{ github.sha \}\}/,
  );
  assert.doesNotMatch(publish, /default_branch|refs\/heads\/main/);
});

test("automatic publication checks out the resolved deployed SHA only when enabled", () => {
  assert.match(deploy, /DEPLOYMENT_SHA: \$\{\{ inputs.sha \}\}/);
  assert.match(automatic, /if: inputs.environment == 'production'/);
  assert.match(automatic, /needs: cms-deploy/);
  const resolve = step(automatic, "Resolve deployed source commit");
  assert.match(resolve, /if: vars.SNAPSHOT_PUBLISH_ENABLED == 'true'/);
  assert.match(
    automatic,
    /uses: actions\/checkout@v6\s+if: vars.SNAPSHOT_PUBLISH_ENABLED == 'true'\s+with:\s+ref: \$\{\{ steps.source.outputs.sha \}\}/,
  );
  assert.match(
    step(automatic, "Publish using the deployed production image"),
    /if: vars.SNAPSHOT_PUBLISH_ENABLED == 'true'/,
  );
  assert.doesNotMatch(automatic, /default_branch|refs\/heads\/main/);
});

test("deployed SHA resolution expands short IDs and fails closed on invalid or failed lookups", async (t) => {
  const dir = mkdtempSync(join(tmpdir(), "snapshot-workflow-test-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  writeFileSync(
    join(dir, "gh"),
    `#!${process.execPath}
import { writeFileSync } from "node:fs";
writeFileSync(process.env.GH_CALLS, JSON.stringify(process.argv.slice(2)));
process.stdout.write(process.env.RESOLVED_SHA);
process.exit(Number(process.env.GH_TEST_EXIT));
`,
    { mode: 0o755 },
  );
  const run = script(step(automatic, "Resolve deployed source commit"));
  const cases = [
    ["short commit", commit.slice(0, 7), commit, 0, true],
    ["full commit", commit, commit, 0, true],
    ["branch input", "main", commit, 0, false],
    ["missing input", "", commit, 0, false],
    ["too short", "aaaaaa", commit, 0, false],
    ["unresolved commit", "aaaaaaa", "", 0, false],
    ["wrong commit", "bbbbbbb", commit, 0, false],
    ["malformed response", "aaaaaaa", "not-a-commit", 0, false],
    ["API failure", "aaaaaaa", commit, 1, false],
  ];
  for (const [
    index,
    [name, sha, resolved, status, success],
  ] of cases.entries()) {
    await t.test(name, () => {
      const output = join(dir, `output-${index}`);
      const calls = join(dir, `calls-${index}`);
      const result = spawnSync("bash", ["-c", run], {
        env: {
          ...process.env,
          PATH: `${dir}:${process.env.PATH}`,
          DEPLOYMENT_SHA: sha,
          GITHUB_REPOSITORY: "owner/repo",
          GITHUB_OUTPUT: output,
          RESOLVED_SHA: resolved,
          GH_TEST_EXIT: String(status),
          GH_CALLS: calls,
        },
        encoding: "utf8",
      });
      assert.equal(result.status, success ? 0 : 1, result.stderr);
      if (success) {
        assert.equal(readFileSync(output, "utf8"), `sha=${commit}\n`);
        assert.deepEqual(JSON.parse(readFileSync(calls, "utf8")), [
          "api",
          `repos/owner/repo/commits/${sha}`,
          "--jq",
          ".sha",
        ]);
      } else {
        assert(
          !existsSync(output),
          "A failed lookup must not supply a checkout ref",
        );
      }
    });
  }
});

test("manual and automatic publishing retain queued lifecycle locks and cancellation cleanup", () => {
  assert.match(
    manual,
    /concurrency:\s+group: fly-production-lifecycle\s+queue: max\s+cancel-in-progress: false/,
  );
  assert.match(
    deploy,
    /concurrency:\s+group: fly-\$\{\{ inputs.environment \}\}-lifecycle\s+queue: max\s+cancel-in-progress: false/,
  );
  for (const jobText of [publish, automatic]) {
    const cleanup = step(
      jobText,
      "Clean up the publisher after cancellation or failure",
    );
    assert.match(
      cleanup.replace(/\s+/g, " "),
      /if: \$\{\{ always\(\) && steps.publish.outcome != 'skipped' && steps.publish.outcome != '' \}\}/,
    );
    assert.match(
      cleanup,
      /run: node scripts\/ci\/content-snapshots.mjs cleanup-publisher/,
    );
  }
});
