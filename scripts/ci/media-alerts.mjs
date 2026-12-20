import { execFileSync } from "node:child_process";
import { pathToFileURL } from "node:url";
import { environments } from "./media-cleanup.mjs";

function api(path, body, method = "POST") {
  const args = ["api", `repos/${process.env.GITHUB_REPOSITORY}/${path}`];
  if (body) args.push("--method", method, "--input", "-");
  else args.push("--paginate", "--slurp");
  return JSON.parse(
    execFileSync("gh", args, {
      input: JSON.stringify(body),
      encoding: "utf8",
      stdio: "pipe",
      maxBuffer: 16 * 1024 * 1024,
    }),
  );
}
export async function alert(env, request = api) {
  const { TARGET: target, STATUS: status, MODE: mode } = env;
  if (!environments.includes(target))
    throw new Error("Unknown cleanup environment");
  const title = `Media cleanup failure (${target})`;
  const issues = (
    await request(
      "issues?state=open&creator=github-actions%5Bbot%5D&per_page=100",
    )
  ).flat();
  const issue = issues.find(
    (i) =>
      i.title === title &&
      !i.pull_request &&
      i.user.login === "github-actions[bot]",
  );
  const link = `https://github.com/${env.GITHUB_REPOSITORY}/actions/runs/${env.GITHUB_RUN_ID}`;
  if (status === "success") {
    if (issue && (mode === "apply" || ["dry-run", "off"].includes(env.POLICY)))
      await request(
        "issues/" + issue.number,
        { state: "closed", body: `Recovered in [this run](${link}).` },
        "PATCH",
      );
    return;
  }
  const body =
    (status === "stale"
      ? "No successful apply recorded within 48 hours."
      : "Cleanup did not complete successfully.") + ` [View run](${link}).`;
  if (issue) await request("issues/" + issue.number, { body }, "PATCH");
  else await request("issues", { title, body });
}

export async function stale(env, request = api, now = Date.now()) {
  const name = `media-cleanup-${env.TARGET}-apply-success`;
  const pages = await request(`actions/artifacts?name=${name}&per_page=100`);
  return !pages.some((page) =>
    page.artifacts.some(
      (a) =>
        !a.expired &&
        a.workflow_run?.head_branch === "main" &&
        a.workflow_run.head_repository_id === a.workflow_run.repository_id &&
        Date.parse(a.created_at) >= now - 48 * 3600000,
    ),
  );
}
if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(process.argv[1]).href
) {
  const env = process.env;
  if (process.argv[2] === "watch") {
    if (await stale(env)) {
      await alert({ ...env, STATUS: "stale" });
      process.exitCode = 1;
    }
  } else await alert(env);
}
