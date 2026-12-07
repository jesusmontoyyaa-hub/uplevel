import { describe, expect, it } from "vitest";
import type { SupabaseClient } from "@supabase/supabase-js";
import { purgeExpiredUploadFiles } from "@/server/import/retention";
import { isAuthorizedJobRequest } from "@/server/jobs/authorize";

/** A fake admin client that records what the job does. Fictional data only. */
function fakeAdmin(uploads: { id: string; storage_path: string }[], fail: { storage?: string[]; rpc?: string[] } = {}) {
  const calls = { query: [] as [string, ...unknown[]][], removed: [] as string[], marked: [] as string[] };
  const query = {
    select: (...a: unknown[]) => (calls.query.push(["select", ...a]), query),
    is: (...a: unknown[]) => (calls.query.push(["is", ...a]), query),
    lte: (...a: unknown[]) => (calls.query.push(["lte", ...a]), query),
    order: (...a: unknown[]) => (calls.query.push(["order", ...a]), query),
    limit: (...a: unknown[]) => (calls.query.push(["limit", ...a]), query),
    returns: () => Promise.resolve({ data: uploads, error: null }),
  };
  const admin = {
    from: (table: string) => (calls.query.push(["from", table]), query),
    storage: {
      from: (bucket: string) => ({
        remove: async (paths: string[]) => {
          expect(bucket).toBe("performance-uploads");
          calls.removed.push(...paths);
          return { data: [], error: paths.some((p) => fail.storage?.includes(p)) ? { message: "down" } : null };
        },
      }),
    },
    rpc: async (fn: string, args: { p_upload_id: string }) => {
      expect(fn).toBe("mark_upload_file_deleted");
      calls.marked.push(args.p_upload_id);
      return { data: null, error: fail.rpc?.includes(args.p_upload_id) ? { message: "no" } : null };
    },
  };
  return { admin: admin as unknown as SupabaseClient, calls };
}

describe("upload file retention job", () => {
  const now = new Date("2026-12-06T12:00:00Z");

  it("only asks for expired files that are not yet deleted", async () => {
    const { admin, calls } = fakeAdmin([]);
    const result = await purgeExpiredUploadFiles(admin, { now });
    expect(result).toEqual({ expired: 0, deleted: 0, failed: [] });
    expect(calls.query).toContainEqual(["from", "performance_uploads"]);
    expect(calls.query).toContainEqual(["is", "file_deleted_at", null]);
    expect(calls.query).toContainEqual(["lte", "file_expires_at", now.toISOString()]);
    expect(calls.query).toContainEqual(["limit", 200]);
  });

  it("deletes the stored file first, then records the deletion", async () => {
    const { admin, calls } = fakeAdmin([
      { id: "u1", storage_path: "org/u1.csv" },
      { id: "u2", storage_path: "org/u2.xlsx" },
    ]);
    const result = await purgeExpiredUploadFiles(admin, { now });
    expect(result).toEqual({ expired: 2, deleted: 2, failed: [] });
    expect(calls.removed).toEqual(["org/u1.csv", "org/u2.xlsx"]);
    expect(calls.marked).toEqual(["u1", "u2"]);
  });

  it("does not record a deletion when the file could not be removed, and carries on", async () => {
    const { admin, calls } = fakeAdmin(
      [{ id: "u1", storage_path: "org/u1.csv" }, { id: "u2", storage_path: "org/u2.csv" }, { id: "u3", storage_path: "org/u3.csv" }],
      { storage: ["org/u1.csv"], rpc: ["u2"] },
    );
    const result = await purgeExpiredUploadFiles(admin, { now });
    expect(calls.marked).toEqual(["u2", "u3"]);
    expect(result).toEqual({ expired: 3, deleted: 1, failed: [{ uploadId: "u1", reason: "storage" }, { uploadId: "u2", reason: "database" }] });
  });

  it("keeps the batch size within bounds", async () => {
    const { admin, calls } = fakeAdmin([]);
    await purgeExpiredUploadFiles(admin, { now, batchSize: 1_000_000 });
    expect(calls.query).toContainEqual(["limit", 1000]);
  });
});

describe("job route authorization", () => {
  const secret = "s".repeat(40);

  it("accepts only the exact bearer secret", () => {
    expect(isAuthorizedJobRequest(`Bearer ${secret}`, secret)).toBe(true);
    expect(isAuthorizedJobRequest(`Bearer ${secret}x`, secret)).toBe(false);
    expect(isAuthorizedJobRequest(`Bearer ${secret.slice(1)}`, secret)).toBe(false);
    expect(isAuthorizedJobRequest(secret, secret)).toBe(false);
    expect(isAuthorizedJobRequest(`Basic ${secret}`, secret)).toBe(false);
    expect(isAuthorizedJobRequest(null, secret)).toBe(false);
  });

  it("refuses everything when no secret is configured", () => {
    expect(isAuthorizedJobRequest("Bearer ", undefined)).toBe(false);
    expect(isAuthorizedJobRequest("Bearer anything", undefined)).toBe(false);
    expect(isAuthorizedJobRequest("Bearer anything", "")).toBe(false);
  });
});
