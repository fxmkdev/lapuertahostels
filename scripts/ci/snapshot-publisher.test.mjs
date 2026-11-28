import assert from "node:assert/strict";
import { test } from "node:test";
import { Fly } from "./content-snapshots.mjs";
import { env } from "./snapshot-test-fixture.mjs";
import { readFileSync, existsSync } from "node:fs";
import { immutableImage } from "./snapshot-policy.mjs";
import { publisherName } from "./snapshot-publisher.mjs";

const commit = "a".repeat(40);
function sourceMachine(version = `v1.20.1-${commit.slice(0, 7)}`) {
  return {
    id: "cms-app",
    region: "cdg",
    image_ref: {
      registry: "registry.fly.io",
      repository: "cms",
      digest: "sha256:abc",
      labels: { "org.opencontainers.image.version": version },
    },
    config: {
      metadata: { fly_process_group: "app" },
      env: {},
      guest: { cpus: 1, memory_mb: 256 },
    },
  };
}

test("publisher completion checks exit status rather than Machine startup", async () => {
  for (const exitCode of [0, 1, undefined]) {
    const fly = new Fly(env, { wait: async () => {} });
    let polls = 0;
    fly.machine = async () =>
      ++polls === 1
        ? { state: "started" }
        : {
            state: "stopped",
            events: [
              {
                type: "exit",
                request: { exit_event: { exit_code: exitCode } },
              },
            ],
          };
    if (exitCode === 0) await fly.completed("production", "publisher");
    else
      await assert.rejects(
        fly.completed("production", "publisher"),
        /Publisher failed/,
      );
    assert.equal(polls, 2);
  }
});

test("publisher uses an immutable deployed digest", () => {
  assert.equal(
    immutableImage({
      image_ref: {
        registry: "registry.fly.io",
        repository: "cms",
        digest: "sha256:abc",
      },
    }),
    "registry.fly.io/cms@sha256:abc",
  );
  assert.throws(() => immutableImage({ config: { image: "cms:latest" } }));
});

test("publisher verifies short/full source commits and destroys its worker after success or failure", async () => {
  for (const exitCode of [0, 1, undefined]) {
    let worker;
    let configFile;
    let destroyed = false;
    const source = sourceMachine(
      `v1.20.1-${exitCode === 0 ? commit : commit.slice(0, 7)}`,
    );
    const other = sourceMachine(`v1.20.1-main.1-${commit.slice(0, 9)}`);
    other.id = "cms-app-other";
    const fly = new Fly(env, {
      run: (command, args) => {
        if (command === "git") {
          assert.deepEqual(args, ["rev-parse", "--verify", "HEAD^{commit}"]);
          return `${commit}\n`;
        }
        assert.equal(command, "flyctl");
        assert.equal(args[2], "registry.fly.io/cms@sha256:abc");
        configFile = args[args.indexOf("--machine-config") + 1];
        const config = JSON.parse(readFileSync(configFile, "utf8"));
        assert.deepEqual(config.services, []);
        assert.equal(config.restart.policy, "no");
        assert.equal(
          config.env.SNAPSHOT_SOURCE_IMAGE,
          "registry.fly.io/cms@sha256:abc",
        );
        assert.equal(config.env.DEPLOYMENT_ENVIRONMENT, "production");
        worker = {
          id: "worker",
          name: args[args.indexOf("--name") + 1],
          state: "stopped",
          events: [
            { type: "exit", request: { exit_event: { exit_code: exitCode } } },
          ],
        };
      },
    });
    fly.machines = async () => [source, other, ...(worker ? [worker] : [])];
    fly.machine = async () => worker;
    fly.request = async (path, method) => {
      assert(path.endsWith("/worker?force=true"));
      assert.equal(method, "DELETE");
      destroyed = true;
    };
    if (exitCode === 0) await fly.publish();
    else await assert.rejects(fly.publish(), /Publisher failed/);
    assert(destroyed);
    assert(!existsSync(configFile));
  }
});

test("publisher rejects invalid production provenance before launching a worker", async (t) => {
  const missingLabel = sourceMachine();
  delete missingLabel.image_ref.labels;
  const missingVersion = sourceMachine();
  missingVersion.image_ref.labels = {};
  const missingDigest = sourceMachine();
  delete missingDigest.image_ref.digest;
  missingDigest.config.image = `registry.fly.io/cms:v1.20.1-${commit.slice(0, 7)}`;
  const mixed = sourceMachine();
  mixed.image_ref.digest = "sha256:different";
  const cases = [
    ["no CMS Machines", [], /no deployed CMS Machines/],
    [
      "missing labels",
      [missingLabel],
      /missing the org.opencontainers.image.version label/,
    ],
    [
      "missing version label",
      [missingVersion],
      /missing the org.opencontainers.image.version label/,
    ],
    ...[
      "",
      null,
      42,
      "v1.20.1",
      "v1.20.1-abc123",
      "v1.20.1-main",
      `garbage-${commit}`,
      `v1.20.1-${"a".repeat(41)}`,
    ].map((version) => [
      `invalid version ${version}`,
      [sourceMachine(version)],
      /missing the org.opencontainers.image.version label|invalid source commit metadata/,
    ]),
    [
      "wrong commit",
      [sourceMachine(`v1.20.1-${"b".repeat(7)}`)],
      /does not match deployed CMS source commit/,
    ],
    [
      "wrong full commit",
      [sourceMachine(`v1.20.1-${commit.slice(0, 39)}b`)],
      /does not match deployed CMS source commit/,
    ],
    [
      "second Machine lacks metadata",
      [sourceMachine(), missingLabel],
      /missing the org.opencontainers.image.version label/,
    ],
    [
      "second Machine has a different commit",
      [sourceMachine(), sourceMachine(`v1.20.1-${"b".repeat(7)}`)],
      /does not match deployed CMS source commit/,
    ],
    [
      "missing immutable digest despite a matching tag",
      [missingDigest],
      /no immutable digest/,
    ],
    ["mixed production images", [sourceMachine(), mixed], /different images/],
  ];
  for (const [name, machines, error] of cases) {
    await t.test(name, async () => {
      let launches = 0;
      const fly = new Fly(env, {
        run: (command) => {
          if (command === "git") return commit;
          launches++;
          throw new Error("Unexpected publisher launch");
        },
      });
      fly.machines = async () => machines;
      fly.request = async () =>
        assert.fail("Provenance checks must not mutate production");
      await assert.rejects(fly.publish(), error);
      assert.equal(launches, 0);
    });
  }
});

test("cancelled workflow cleanup finds only its own worker without in-memory state", async () => {
  const workflow = { ...env, GITHUB_RUN_ID: "123", GITHUB_RUN_ATTEMPT: "2" };
  const fly = new Fly(workflow);
  const removed = [];
  fly.machines = async () => [
    { id: "ours", name: "content-snapshot-123-2" },
    { id: "other", name: "content-snapshot-123-1" },
  ];
  fly.request = async (path, method) => {
    assert.equal(method, "DELETE");
    removed.push(path);
  };
  await fly.cleanupPublisher();
  assert.deepEqual(removed, ["/apps/production/machines/ours?force=true"]);
  assert.throws(
    () => publisherName({ GITHUB_RUN_ID: "invalid", GITHUB_RUN_ATTEMPT: "2" }),
    /requires a workflow/,
  );
  await assert.rejects(new Fly(env).cleanupPublisher(), /requires a workflow/);
});
test("publisher timeout includes API latency rather than just sleep intervals", async () => {
  let clock = 0,
    polls = 0;
  const fly = new Fly(env, {
    now: () => clock,
    wait: async (ms) => {
      clock += ms;
    },
  });
  fly.machine = async () => {
    polls++;
    clock += 60000;
    return { state: "started" };
  };
  await assert.rejects(
    fly.completed("production", "worker"),
    /exceeded 30 minutes/,
  );
  assert(polls <= 30);
});
