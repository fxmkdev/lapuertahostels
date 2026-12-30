import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { fileURLToPath } from "node:url";

export async function editorialOperations({
  baseUri,
  targetEnv,
  token,
  client,
}) {
  const name = `editorial_integration_${token}`;
  try {
    await promisify(execFile)(
      "pnpm",
      [
        "--filter",
        "@lapuertahostels/cms",
        "payload",
        "run",
        "scripts/editorial-integration.ts",
      ],
      {
        cwd: fileURLToPath(new URL("../../../../", import.meta.url)),
        env: {
          ...process.env,
          ...targetEnv,
          DATABASE_URI: `${baseUri.replace(/\/$/, "")}/${name}?directConnection=true&replicaSet=rs0`,
          PAYLOAD_SECRET: "local-editorial-integration-secret",
          RESEND_API_KEY: "re_local_editorial_integration",
          MEDIA_PUBLIC_BASE_URL:
            targetEnv.MEDIA_STORAGE_ENDPOINT +
            "/" +
            targetEnv.MEDIA_STORAGE_BUCKET,
          NODE_ENV: "production",
          PNPM_CONFIG_VERIFY_DEPS_BEFORE_RUN: "false",
          FRONTEND_CACHE_INVALIDATION_URL: "",
          CMS_CACHE_INVALIDATION_SECRET: "",
        },
        timeout: 90000,
        maxBuffer: 4 * 1024 * 1024,
      },
    );
  } finally {
    await client.db(name).dropDatabase();
  }
}
