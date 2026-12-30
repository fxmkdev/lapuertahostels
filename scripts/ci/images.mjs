import { spawn, spawnSync } from "node:child_process";
import { once } from "node:events";
import { appendFileSync } from "node:fs";
import { pathToFileURL } from "node:url";
import { validate } from "./gate.mjs";
import { output } from "./inputs.mjs";

function execute(command, args) {
  const result = spawnSync(command, args, {
    encoding: "utf8",
    timeout: 120_000,
  });
  if (result.error) throw result.error;
  if (result.status !== 0)
    throw new Error(`${command}: ${result.stderr || result.stdout}`);
  return result.stdout;
}
export function classify(error) {
  const message = String(error);
  if (
    /unauthorized|authentication required|denied|forbidden|insufficient_scope|access denied/i.test(
      message,
    )
  )
    return "fatal";
  if (
    /manifest unknown|manifest_unknown|name unknown|name_unknown|: not found|404 Not Found/i.test(
      message,
    )
  )
    return "missing";
  return "retry";
}
const pause = () => new Promise((resolve) => setTimeout(resolve, 5000));
export async function inspect(
  image,
  { run = execute, attempts = 4, sleep = pause } = {},
) {
  for (let attempt = 1; ; attempt++) {
    try {
      const metadata = JSON.parse(
        run("docker", [
          "buildx",
          "imagetools",
          "inspect",
          image,
          "--format",
          "{{json .Manifest}}",
        ]),
      );
      if (!/^sha256:[a-f0-9]{64}$/.test(metadata.digest))
        throw new Error("Registry returned no valid image digest");
      return `${image.split("@")[0].replace(/:[^/:]+$/, "")}@${metadata.digest}`;
    } catch (error) {
      const kind = classify(error);
      if (kind === "missing") return null;
      if (kind === "fatal" || attempt >= attempts) throw error;
      await sleep();
    }
  }
}
export function policy({ changed, force, cached }) {
  return { build: force || !cached, checks: changed || force || !cached };
}
export function copyImage(source, target, run = execute) {
  run("docker", [
    "buildx",
    "imagetools",
    "create",
    "--prefer-index=false",
    "--tag",
    target,
    source,
  ]);
}
async function waitForImage(image, options, expected) {
  const { sleep = pause } = options;
  for (let attempt = 0; attempt < 24; attempt++) {
    const resolved = await inspect(image, options);
    if (resolved && (!expected || resolved === expected)) return resolved;
    await sleep();
  }
  throw new Error(`Image is unavailable: ${image}`);
}
function flyBuild({ app, imageApp, imageTag, buildTag, appVersion }) {
  return runBuild("flyctl", [
    "deploy",
    "--app",
    imageApp,
    "--config",
    `apps/${app}/fly.build.toml`,
    "--build-only",
    // Keep both apps on persistent, app-scoped Depot builders. The pinned CLI's
    // experimental pooled builder can otherwise override Depot selection.
    "--depot=true",
    "--depot-scope",
    "app",
    "--builder-pool=false",
    "--build-arg",
    `APP_VERSION=${appVersion}`,
    "--image-label",
    buildTag,
    "--label",
    `org.opencontainers.image.version=${imageTag}`,
    "--push",
  ]);
}
async function runBuild(command, args) {
  const child = spawn(command, args, { stdio: "inherit" });
  // Let flyctl cancel its BuildKit session and release the remote builder
  // before the runner resorts to killing orphan processes.
  let interrupted;
  let forceKill;
  const stop = (signal, reason = signal) => {
    interrupted ??= reason;
    child.kill(signal);
    // Bound cleanup even when the CLI ignores cancellation or its deadline.
    forceKill ??= setTimeout(() => child.kill("SIGKILL"), 5_000);
  };
  const onInterrupt = () => stop("SIGINT");
  const onTerminate = () => stop("SIGTERM");
  process.once("SIGINT", onInterrupt);
  process.once("SIGTERM", onTerminate);
  const timeout = setTimeout(() => stop("SIGTERM", "timeout"), 3_600_000);
  try {
    const [code, signal] = await once(child, "exit");
    if (interrupted || code !== 0)
      throw new Error(`Fly build failed: ${interrupted || signal || code}`);
  } finally {
    clearTimeout(timeout);
    clearTimeout(forceKill);
    process.removeListener("SIGINT", onInterrupt);
    process.removeListener("SIGTERM", onTerminate);
  }
}
export async function prepareImage(
  inputs,
  { buildImage = flyBuild, ...options } = {},
) {
  const {
    app,
    imageApp,
    imageKey,
    imageTag,
    buildTag,
    appVersion,
    changed,
    force,
  } = inputs;
  if (
    !["frontend", "cms"].includes(app) ||
    !imageApp ||
    !/^[a-f0-9]{64}$/.test(imageKey) ||
    !imageTag ||
    !appVersion
  )
    throw new Error("Missing or invalid image inputs");
  const repository = `registry.fly.io/${imageApp}`;
  const cacheImage = `${repository}:ci-v2-${imageKey}`;
  const image = `${repository}:${imageTag}`;
  let source = force ? null : await inspect(cacheImage, options);
  const { build, checks } = policy({ changed, force, cached: source });
  if (build) {
    if (!buildTag) throw new Error("A unique build tag is required");
    await buildImage(inputs);
    source = await waitForImage(`${repository}:${buildTag}`, options);
  }
  // The version tag is a manual deployment target. Only return its name here.
  return {
    image,
    digest: source,
    cache_image: cacheImage,
    checks,
    built: build,
  };
}
export async function promoteImages(needs, options = {}) {
  // Guard the registry writes even if this command runs outside the workflow.
  validate(needs);
  for (const app of ["frontend", "cms"]) {
    const {
      image,
      digest,
      cache_image: cacheImage,
      built,
    } = needs[`${app}-build-push`].outputs;
    copyImage(digest, image, options.run);
    await waitForImage(image, options, digest);
    if (built === "true") copyImage(digest, cacheImage, options.run);
  }
}
if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(process.argv[1]).href
) {
  if (process.argv[2] === "promote") {
    await promoteImages(JSON.parse(process.env.NEEDS));
  } else {
    const result = await prepareImage({
      app: process.env.APP,
      imageApp: process.env.IMAGE_APP,
      imageKey: process.env.IMAGE_KEY,
      imageTag: process.env.IMAGE_TAG,
      buildTag: process.env.BUILD_TAG,
      appVersion: process.env.APP_VERSION,
      changed: process.env.CHANGED === "true",
      force: process.env.FORCE_REBUILD === "true",
    });
    output(result);
    appendFileSync(
      process.env.GITHUB_STEP_SUMMARY,
      `### ${process.env.APP}\n\n- Source changed: ${process.env.CHANGED}\n- Image: ${result.built ? "built (forced or cache miss)" : "reused"}\n- Checks required: ${result.checks}\n- Version tag after validation: \`${result.image}\`\n- Digest: \`${result.digest}\`\n\nReused images retain their original embedded version and provenance.\n`,
    );
  }
}
