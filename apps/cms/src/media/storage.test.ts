// @vitest-environment node
import { expect, onTestFinished, test, vi } from "vitest";
import { createMediaStore } from "./storage";

const key = "optimized/example.webp";
const owner = {
  Grantee: { Type: "CanonicalUser", ID: "a" },
  Permission: "FULL_CONTROL",
};
const admins = {
  Grantee: { Type: "Group", URI: "https://groups.tigris.dev/org/admins" },
  Permission: "FULL_CONTROL",
};
const everyone = {
  Grantee: {
    Type: "Group",
    URI: "http://acs.amazonaws.com/groups/global/AllUsers",
  },
  Permission: "READ",
};
const privateAcl = { Owner: { ID: "a" }, Grants: [owner, admins] };
const publicAcl = { ...privateAcl, Grants: [owner, admins, everyone] };
const other = { Key: "retain-me", Value: "true" };

function fixture() {
  const store = createMediaStore({
    region: "auto",
    endpoint: "https://example.invalid",
    bucket: "test",
    accessKeyId: "x",
    secretAccessKey: "x",
    publicBaseUrl: "https://example.invalid",
  });
  const send = vi.fn();
  store.client.send = send;
  onTestFinished(() => store.client.destroy());
  return { store, send };
}

test("a complete owner grant remains valid without the optional admin group", async () => {
  const { store, send } = fixture();
  send
    .mockResolvedValueOnce({ TagSet: [] })
    .mockResolvedValueOnce({ ...privateAcl, Grants: [owner] });
  await expect(store.state(key)).resolves.toEqual({
    tags: [],
    isPublic: false,
  });
});

test("retirement verifies private access before recording both clocks and preserves other tags", async () => {
  const { store, send } = fixture();
  send
    .mockResolvedValueOnce({})
    .mockResolvedValueOnce(privateAcl)
    .mockResolvedValueOnce({});
  await store.retire(key, [other]);
  expect(send.mock.calls[0][0].input.ACL).toBe("private");
  const tags = send.mock.calls[2][0].input.Tagging.TagSet;
  expect(tags).toEqual([
    other,
    { Key: "retired-at", Value: expect.any(String) },
    { Key: "media-private-since", Value: tags[1].Value },
  ]);
});

test("reactivation clears only retirement tags and verifies the public read grant", async () => {
  const { store, send } = fixture();
  send
    .mockResolvedValueOnce({})
    .mockResolvedValueOnce({})
    .mockResolvedValueOnce(publicAcl);
  await store.restore(key, [
    other,
    { Key: "retired-at", Value: "old" },
    { Key: "media-private-since", Value: "old" },
  ]);
  expect(send.mock.calls[0][0].input.Tagging.TagSet).toEqual([other]);
  expect(send.mock.calls[1][0].input.ACL).toBe("public-read");
});

test.each([
  ["empty grants", { Grants: [] }],
  ["admin group alone", { ...privateAcl, Grants: [admins] }],
  ["missing owner identity", { Grants: [owner, admins] }],
  ["different owner", { ...privateAcl, Owner: { ID: "b" } }],
  [
    "owner without full control",
    { ...privateAcl, Grants: [{ ...owner, Permission: "READ" }, admins] },
  ],
])("retirement refuses to start the clock for %s", async (_, acl) => {
  const { store, send } = fixture();
  send.mockResolvedValueOnce({}).mockResolvedValueOnce(acl);
  await expect(store.retire(key, [])).rejects.toThrow(/permissions/);
  expect(send).toHaveBeenCalledTimes(2);
});

test.each([
  ["unexpected admin permission", { ...admins, Permission: "READ" }],
  [
    "unknown group",
    {
      ...admins,
      Grantee: { Type: "Group", URI: "https://groups.tigris.dev/org/unknown" },
    },
  ],
  ["public full control", { ...everyone, Permission: "FULL_CONTROL" }],
  [
    "invalid public grantee type",
    { ...everyone, Grantee: { ...everyone.Grantee, Type: "CanonicalUser" } },
  ],
])("rejects %s even alongside known grants", async (_, grant) => {
  const { store, send } = fixture();
  send
    .mockResolvedValueOnce({ TagSet: [] })
    .mockResolvedValueOnce({ ...privateAcl, Grants: [owner, admins, grant] });
  await expect(store.state(key)).rejects.toThrow(
    "Unexpected object permissions",
  );
});
