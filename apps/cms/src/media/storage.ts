import {
  GetObjectCommand,
  GetObjectAclCommand,
  PutObjectAclCommand,
  DeleteObjectCommand,
  type Tag,
  GetObjectTaggingCommand,
  PutObjectTaggingCommand,
  DeleteObjectTaggingCommand,
  PutObjectCommand,
  S3Client,
} from "@aws-sdk/client-s3";
import { AmbiguousMutation } from "../../scripts/media-coordination.mjs";
import { publicMediaUrl } from "@lapuertahostels/payload-types";

export type MediaStorage = {
  endpoint: string;
  region: string;
  bucket: string;
  accessKeyId: string;
  secretAccessKey: string;
  publicBaseUrl: string;
};

export function mediaStorageFromEnv(env = process.env): MediaStorage {
  const required = (name: string) => {
    const value = env[name];
    if (!value) throw new Error(`${name} is required for Tigris media storage`);
    return value;
  };
  const endpoint = required("MEDIA_STORAGE_ENDPOINT");
  const publicBaseUrl = required("MEDIA_PUBLIC_BASE_URL");
  for (const value of [endpoint, publicBaseUrl]) {
    if (!["https:", "http:"].includes(new URL(value).protocol))
      throw new Error("Media storage requires an HTTP(S) URL");
  }
  return {
    endpoint,
    region: env.MEDIA_STORAGE_REGION || "auto",
    bucket: required("MEDIA_STORAGE_BUCKET"),
    accessKeyId: required("MEDIA_STORAGE_ACCESS_KEY_ID"),
    secretAccessKey: required("MEDIA_STORAGE_SECRET_ACCESS_KEY"),
    publicBaseUrl,
  };
}

export function createMediaClient(storage: MediaStorage, cleanup = false) {
  return new S3Client({
    endpoint: storage.endpoint,
    ...(cleanup && {
      maxAttempts: 1,
      requestHandler: {
        connectionTimeout: 3000,
        requestTimeout: 10000,
        throwOnRequestTimeout: true,
      },
    }),
    region: storage.region,
    credentials: {
      accessKeyId: storage.accessKeyId,
      secretAccessKey: storage.secretAccessKey,
    },
  });
}

export function createMediaStore(storage: MediaStorage, cleanup = false) {
  const client = createMediaClient(storage, cleanup);
  const params = (Key: string) => ({ Bucket: storage.bucket, Key });
  async function publicAccess(key: string) {
    const response = await client.send(new GetObjectAclCommand(params(key)));
    if (!response.Grants?.length) throw new Error("Missing object permissions");
    let ownerVerified = false;
    let readable = false;
    for (const { Grantee, Permission } of response.Grants) {
      if (
        Grantee?.Type === "CanonicalUser" &&
        Grantee.ID &&
        Grantee.ID === response.Owner?.ID &&
        Permission === "FULL_CONTROL"
      ) {
        ownerVerified = true;
        continue;
      }
      // Tigris also grants the bucket organization's admins full control.
      // Only the AllUsers read grant establishes public access.
      if (
        Grantee?.Type === "Group" &&
        Grantee.URI === "https://groups.tigris.dev/org/admins" &&
        Permission === "FULL_CONTROL"
      )
        continue;
      if (
        Grantee?.Type === "Group" &&
        Grantee.URI === "http://acs.amazonaws.com/groups/global/AllUsers" &&
        Permission === "READ"
      )
        readable = true;
      else throw new Error("Unexpected object permissions");
    }
    // An admin grant alone cannot establish that the ACL is complete.
    if (!ownerVerified) throw new Error("Incomplete object permissions");
    return readable;
  }
  async function mutate(pending: Promise<unknown>) {
    try {
      await pending;
    } catch (error) {
      const status = (error as { $metadata?: { httpStatusCode?: number } })
        ?.$metadata?.httpStatusCode;
      if (!status || status === 408 || status >= 500)
        throw new AmbiguousMutation("Unknown object mutation outcome", {
          cause: error,
        });
      throw error;
    }
  }
  async function access(key: string, visible: boolean) {
    await mutate(
      client.send(
        new PutObjectAclCommand({
          ...params(key),
          ACL: visible ? "public-read" : "private",
        }),
      ),
    );
    if ((await publicAccess(key)) !== visible)
      throw new Error("Object permission verification failed");
  }
  async function tags(key: string) {
    const result = await client.send(new GetObjectTaggingCommand(params(key)));
    if (!result.TagSet) throw new Error("Missing tag response");
    return result.TagSet;
  }
  const other = (tags: Tag[]) =>
    tags.filter(
      (t) => t.Key !== "retired-at" && t.Key !== "media-private-since",
    );
  async function replace(key: string, TagSet: Tag[]) {
    if (TagSet.length)
      await mutate(
        client.send(
          new PutObjectTaggingCommand({ ...params(key), Tagging: { TagSet } }),
        ),
      );
    else await mutate(client.send(new DeleteObjectTaggingCommand(params(key))));
  }
  return {
    bucket: storage.bucket,
    client,
    async read(key: string) {
      const result = await client.send(
        new GetObjectCommand({ Bucket: storage.bucket, Key: key }),
      );
      if (!result.Body) throw new Error(`Empty media object: ${key}`);
      return Buffer.from(await result.Body.transformToByteArray());
    },
    async write(key: string, body: Buffer, mimeType: string, sha256: string) {
      const enabled = process.env.MEDIA_OBJECT_ACLS_ENABLED === "true";
      let Tagging: string | undefined;
      if (enabled) {
        try {
          const preserved = other(await tags(key));
          if (preserved.length)
            Tagging = new URLSearchParams(
              preserved.map((t) => [t.Key!, t.Value!]),
            ).toString();
        } catch (error) {
          if (!(error instanceof Error && error.name === "NoSuchKey"))
            throw error;
        }
      }
      await client.send(
        new PutObjectCommand({
          Bucket: storage.bucket,
          Key: key,
          Body: body,
          ContentType: mimeType,
          CacheControl: "public, max-age=86400, immutable",
          ...(enabled && { ACL: "public-read" as const, Tagging }),
          Metadata: { sha256 },
        }),
      );
      const current = await tags(key);
      if (other(current).length !== current.length)
        await replace(key, other(current));
      if (enabled && !(await publicAccess(key)))
        throw new Error("Derivative is private");
    },
    async state(key: string) {
      return { tags: await tags(key), isPublic: await publicAccess(key) };
    },
    async restore(key: string, current: Tag[]) {
      await replace(key, other(current));
      await access(key, true);
    },
    async retire(key: string, current: Tag[]) {
      // Invalidate any stale clock before making this object private.
      if (other(current).length !== current.length)
        await replace(key, other(current));
      await access(key, false);
      // Legacy cleanup wrote retired-at on public objects. Bind the retirement
      // clock to this successful ACL check in the same tag-set update.
      const timestamp = new Date().toISOString();
      await replace(key, [
        ...other(current),
        { Key: "retired-at", Value: timestamp },
        { Key: "media-private-since", Value: timestamp },
      ]);
    },
    async remove(key: string) {
      await mutate(client.send(new DeleteObjectCommand(params(key))));
    },
    url: (key: string) => publicMediaUrl(storage.publicBaseUrl, key),
  };
}
export type MediaStore = ReturnType<typeof createMediaStore>;
