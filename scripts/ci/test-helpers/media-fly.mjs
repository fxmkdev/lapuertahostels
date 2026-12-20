// Preloaded only in the isolated CLI subprocess. No Fly credentials, network
// access or installed flyctl are needed.
import assert from "node:assert/strict";
import childProcess from "node:child_process";
import { copyFileSync, writeFileSync } from "node:fs";
import { syncBuiltinESMExports } from "node:module";

const { TARGET, TEST_TEMPLATE, TEST_LOGS } = process.env;
let worker;
childProcess.execFileSync = (cmd, args, options) => {
  assert.equal(cmd, "flyctl");
  if (args[0] === "apps") {
    assert.equal(options.env.FLY_API_TOKEN, "reader");
    return "[]";
  }
  if (args[0] === "logs") {
    assert(worker);
    return TEST_LOGS;
  }
  assert.deepEqual(args.slice(0, 2), ["machine", "run"]);
  copyFileSync(args[args.indexOf("--machine-config") + 1], "worker.json");
  worker = { id: "job", name: args[args.indexOf("--name") + 1] };
};
syncBuiltinESMExports();
globalThis.fetch = async (url, { method, headers }) => {
  if (method === "DELETE") {
    assert.equal(headers.Authorization, "Bearer worker");
    assert.match(url, /\/machines\/job\?force=true$/);
    writeFileSync("removed.json", JSON.stringify(TARGET));
    return new Response(null, { status: 204 });
  }
  assert.equal(method, "GET");
  if (url.endsWith("/machines/job"))
    return Response.json({
      state: "stopped",
      events: [{ type: "exit", request: { exit_event: { exit_code: 0 } } }],
    });
  assert(url.endsWith("/machines"));
  if (worker) return Response.json([worker]);
  if (TARGET === "preview" && headers.Authorization === "Bearer worker")
    return Response.json([]);
  assert.equal(
    headers.Authorization,
    TARGET === "preview" ? "Bearer reader" : "Bearer worker",
  );
  return Response.json([JSON.parse(TEST_TEMPLATE)]);
};
