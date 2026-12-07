import type { SupabaseClient } from "@supabase/supabase-js";
import { beforeAll, describe, expect, it } from "vitest";
import type { Membership } from "@/lib/auth/dal";
import { purgeExpiredUploadFiles } from "@/server/import/retention";
import { createUpload, fileFingerprint, findEarlierCopies } from "@/server/import/service";
import { adminClient, createUser, must, mustSucceed, RUN, type TestUser } from "./support";

/**
 * Milestone 5 rules through the REAL Supabase API (Auth, PostgREST, Storage):
 * who can see and import an upload, store checks on every row at import time,
 * stale previews, replacements with history, direct-write protection, early
 * file deletion and the retention job.
 *
 * The app's own steps (store the file, stage rows, save the check) are
 * repeated here with each user's own client, so a tampered or forged request
 * is exactly what a malicious signed-in user could send.
 *
 * Fixture (fictional, unique per run):
 *   Business A: owner; manager M1 of S1; manager M2 of S2; employee user (E1)
 *               roster E1 (S1), E2 (S2); KPI "New lines"
 *   Business B: owner; roster EB
 */

const BUCKET = "performance-uploads";
const PERIOD = { start: "2026-10-01", end: "2026-10-31" };

let ownerA: TestUser;
let ownerB: TestUser;
let m1: TestUser;
let m2: TestUser;
let employeeUser: TestUser;
let orgA: string;
let storeS1: string;
let storeS2: string;
let e1: string;
let e2: string;
let eB: string;
let kpiId: string;

type StagedValue = { employee: string; store: string; actual: number; target?: number | null; status?: "valid" | "warning" | "error" };

/** Do what the upload and check steps do, as `user`, with the given (possibly forged) rows. */
async function stageUpload(user: TestUser, storeId: string | null, values: StagedValue[]) {
  const upload = await must(
    user.client.from("performance_uploads").insert({
      organization_id: orgA, store_id: storeId, original_file_name: `results-${RUN}.csv`,
      file_format: "csv", file_size_bytes: 64,
    }).select("id, storage_path").single<{ id: string; storage_path: string }>(),
    "insert upload",
  );
  await mustSucceed(user.client.storage.from(BUCKET).upload(upload.storage_path, new TextEncoder().encode("Name,New lines\nFictional,1\n"), { contentType: "text/csv" }), "store file");
  await mustSucceed(user.client.from("upload_rows").insert(values.map((_, i) => ({
    organization_id: orgA, upload_id: upload.id, row_number: i + 2, raw: ["Fictional", String(i)],
  }))), "stage rows");
  await mustSucceed(user.client.from("performance_uploads").update({ status: "parsed", row_count: values.length }).eq("id", upload.id), "parsed");
  await mustSucceed(user.client.rpc("save_upload_rows", {
    p_upload_id: upload.id,
    p_reset: true,
    p_rows: values.map((v, i) => ({
      row_number: i + 2,
      status: v.status ?? "valid",
      issues: v.status === "error" ? [{ code: "invalid_number", severity: "error", message: "Not a number" }] : [],
      employee_id: v.employee,
      store_id: v.store,
      normalized: v.status === "error" ? null : {
        period_start: PERIOD.start, period_end: PERIOD.end,
        values: [{ metric_id: kpiId, actual: v.actual, target: v.target ?? null, target_source: v.target == null ? "none" : "file" }],
      },
    })),
  }), "save check");
  await mustSucceed(user.client.from("performance_uploads").update({ status: "validated" }).eq("id", upload.id), "validated");
  return upload;
}

async function records(db: SupabaseClient, uploadId: string) {
  const { data } = await db.from("performance_records").select("id, employee_id, actual_value").eq("upload_id", uploadId);
  return data ?? [];
}

beforeAll(async () => {
  [ownerA, ownerB, m1, m2, employeeUser] = await Promise.all([
    createUser("m5-owner-a"), createUser("m5-owner-b"), createUser("m5-manager-1"), createUser("m5-manager-2"), createUser("m5-employee"),
  ]);
  orgA = await must(ownerA.client.rpc("create_organization", { p_name: `M5 Business A ${RUN}`, p_slug: `m5-${RUN}-a` }), "org A");
  const orgB = await must(ownerB.client.rpc("create_organization", { p_name: `M5 Business B ${RUN}`, p_slug: `m5-${RUN}-b` }), "org B");

  const stores = await must(ownerA.client.from("stores").insert([
    { organization_id: orgA, name: "Store One" }, { organization_id: orgA, name: "Store Two" },
  ]).select("id, name"), "stores");
  storeS1 = stores.find((s) => s.name === "Store One")!.id;
  storeS2 = stores.find((s) => s.name === "Store Two")!.id;
  const storeB = (await must(ownerB.client.from("stores").insert({ organization_id: orgB, name: "Bay Store" }).select("id").single(), "store B")).id;

  for (const [user, store] of [[m1, storeS1], [m2, storeS2]] as const) {
    const token = await must(ownerA.client.rpc("create_invitation", {
      p_organization_id: orgA, p_email: user.email, p_role: "manager", p_employee_id: null, p_expires_in_days: 7, p_store_ids: [store],
    }), "manager invite");
    await must(user.client.rpc("accept_invitation", { p_token: token }), "manager accept");
  }

  const roster = await must(ownerA.client.from("employees").insert([
    { organization_id: orgA, store_id: storeS1, full_name: "Ada Example", email: employeeUser.email },
    { organization_id: orgA, store_id: storeS2, full_name: "Ben Example" },
  ]).select("id, full_name"), "roster A");
  e1 = roster.find((e) => e.full_name === "Ada Example")!.id;
  e2 = roster.find((e) => e.full_name === "Ben Example")!.id;
  eB = (await must(ownerB.client.from("employees").insert({ organization_id: orgB, store_id: storeB, full_name: "Cy Example" }).select("id").single(), "roster B")).id;

  const employeeToken = await must(ownerA.client.rpc("create_invitation", {
    p_organization_id: orgA, p_email: employeeUser.email, p_role: "employee", p_employee_id: e1,
  }), "employee invite");
  await must(employeeUser.client.rpc("accept_invitation", { p_token: employeeToken }), "employee accept");

  kpiId = (await must(ownerA.client.from("metric_definitions").insert({
    organization_id: orgA, key: "new_lines", name: "New lines", value_type: "count", direction: "higher_is_better",
  }).select("id").single(), "kpi")).id;
});

describe("who can see and import an upload", () => {
  let upload: { id: string; storage_path: string };
  beforeAll(async () => {
    upload = await stageUpload(m1, storeS1, [{ employee: e1, store: storeS1, actual: 10 }]);
  });

  it("other businesses, other stores' managers and employees can't see it, its rows or its file", async () => {
    for (const user of [ownerB, m2, employeeUser]) {
      const { data } = await user.client.from("performance_uploads").select("id").eq("id", upload.id);
      expect(data ?? []).toEqual([]);
      const rows = await user.client.from("upload_rows").select("row_number").eq("upload_id", upload.id);
      expect(rows.data ?? []).toEqual([]);
      const file = await user.client.storage.from(BUCKET).download(upload.storage_path);
      expect(file.error).not.toBeNull();
      const plan = await user.client.rpc("upload_import_plan", { p_upload_id: upload.id });
      expect(plan.data ?? []).toEqual([]);
    }
  });

  it("they can't import it either", async () => {
    for (const user of [ownerB, m2, employeeUser]) {
      const { error } = await user.client.rpc("import_upload", { p_upload_id: upload.id, p_expected_added: 1, p_expected_replaced: 0 });
      expect(error?.code).toBe("42501");
    }
    expect(await records(adminClient(), upload.id)).toEqual([]);
  });

  it("an import with out-of-date preview counts is refused", async () => {
    const { error } = await m1.client.rpc("import_upload", { p_upload_id: upload.id, p_expected_added: 2, p_expected_replaced: 0 });
    expect(error?.code).toBe("UPI02");
    expect(await records(adminClient(), upload.id)).toEqual([]);
  });

  it("the uploader imports it once, and only once", async () => {
    const summary = await must(m1.client.rpc("import_upload", { p_upload_id: upload.id, p_expected_added: 1, p_expected_replaced: 0 }), "import");
    expect(summary).toMatchObject({ added: 1, replaced: 0, unchanged: 0, skipped_rows: 0 });
    const saved = await records(m1.client, upload.id);
    expect(saved).toHaveLength(1);
    expect(Number(saved[0].actual_value)).toBe(10);
    const again = await m1.client.rpc("import_upload", { p_upload_id: upload.id, p_expected_added: 1, p_expected_replaced: 0 });
    expect(again.error?.code).toBe("UPI01");
  });

  it("an imported upload can't be changed, reopened or deleted directly", async () => {
    const status = await m1.client.from("performance_uploads").update({ status: "validated" }).eq("id", upload.id);
    expect(status.error?.code).toBe("UPI01");
    const importedAt = await m1.client.from("performance_uploads").update({ imported_at: null }).eq("id", upload.id);
    expect(importedAt.error).not.toBeNull();
    const rows = await m1.client.from("upload_rows").update({ status: "valid" }).eq("upload_id", upload.id);
    expect(rows.error?.code).toBe("UPI01");
    const del = await ownerA.client.from("performance_uploads").delete().eq("id", upload.id);
    expect(del.error?.code).toBe("UPI08");
  });
});

describe("every row is checked again at import time", () => {
  it("a forged row for a store the manager doesn't manage stops the whole import", async () => {
    const upload = await stageUpload(m1, storeS1, [
      { employee: e1, store: storeS1, actual: 4 },
      { employee: e2, store: storeS2, actual: 5 },
    ]);
    const { error } = await m1.client.rpc("import_upload", { p_upload_id: upload.id, p_expected_added: 2, p_expected_replaced: 0 });
    expect(error?.code).toBe("42501");
    expect(error?.message).toMatch(/Row 3/);
    expect(await records(adminClient(), upload.id)).toEqual([]);
  });

  it("an employee from another business can't even be saved in a checked row", async () => {
    // upload_rows has a composite (organization, employee) foreign key, so the
    // forged row is refused before any import can be attempted.
    await expect(stageUpload(ownerA, null, [
      { employee: e2, store: storeS2, actual: 6 },
      { employee: eB, store: storeS1, actual: 7 },
    ])).rejects.toThrow(/foreign key/);
    const { data } = await adminClient().from("performance_records").select("id").eq("employee_id", eB);
    expect(data ?? []).toEqual([]);
  });

  it("a forged row for another store's employee, under the manager's own store, is refused", async () => {
    // E2 works at S2. M1 manages only S1, so M1 may not put results on E2's dashboard.
    const upload = await stageUpload(m1, storeS1, [{ employee: e2, store: storeS1, actual: 8 }]);
    const { error } = await m1.client.rpc("import_upload", { p_upload_id: upload.id, p_expected_added: 1, p_expected_replaced: 0 });
    expect(error?.code).toBe("42501");
    expect(error?.message).toMatch(/employee/);
    expect(await records(adminClient(), upload.id)).toEqual([]);
  });

  it("an upload declared for one store can't import another store's rows", async () => {
    const upload = await stageUpload(ownerA, storeS1, [{ employee: e2, store: storeS2, actual: 8 }]);
    const { error } = await ownerA.client.rpc("import_upload", { p_upload_id: upload.id, p_expected_added: 1, p_expected_replaced: 0 });
    expect(error?.code).toBe("UPI07");
    expect(await records(adminClient(), upload.id)).toEqual([]);
  });

  it("a target that claims to come from a goal must match that goal", async () => {
    const upload = await stageUpload(ownerA, null, [{ employee: e2, store: storeS2, actual: 8, target: 50 }]);
    const forged = await ownerA.client.rpc("save_upload_rows", {
      p_upload_id: upload.id, p_reset: true,
      p_rows: [{ row_number: 2, status: "valid", issues: [], employee_id: e2, store_id: storeS2,
        normalized: { period_start: PERIOD.start, period_end: PERIOD.end, values: [{ metric_id: kpiId, actual: 8, target: 50, target_source: "organization_goal" }] } }],
    });
    expect(forged.error).toBeNull();
    await mustSucceed(ownerA.client.from("performance_uploads").update({ status: "validated" }).eq("id", upload.id), "validated");
    const { error } = await ownerA.client.rpc("import_upload", { p_upload_id: upload.id, p_expected_added: 1, p_expected_replaced: 0 });
    expect(error?.code).toBe("UPI07"); // this business has no goal for the KPI
    expect(await records(adminClient(), upload.id)).toEqual([]);
  });

  it("the same result twice in one file is refused", async () => {
    const upload = await stageUpload(ownerA, null, [
      { employee: e2, store: storeS2, actual: 1 },
      { employee: e2, store: storeS2, actual: 2 },
    ]);
    const { error } = await ownerA.client.rpc("import_upload", { p_upload_id: upload.id, p_expected_added: 2, p_expected_replaced: 0 });
    expect(error?.code).toBe("UPI05");
  });

  it("rows with errors are only skipped when the manager says so", async () => {
    const upload = await stageUpload(m2, storeS2, [
      { employee: e2, store: storeS2, actual: 3 },
      { employee: e2, store: storeS2, actual: 0, status: "error" },
    ]);
    const refused = await m2.client.rpc("import_upload", { p_upload_id: upload.id, p_expected_added: 1, p_expected_replaced: 0 });
    expect(refused.error?.code).toBe("UPI03");
    const summary = await must(m2.client.rpc("import_upload", {
      p_upload_id: upload.id, p_expected_added: 1, p_expected_replaced: 0, p_skip_error_rows: true,
    }), "import skipping errors");
    expect(summary).toMatchObject({ added: 1, skipped_rows: 1 });
  });
});

describe("re-imports replace results only as previewed, and keep history", () => {
  it("the preview shows the replacement, the import keeps the old value in history", async () => {
    const upload = await stageUpload(m2, storeS2, [{ employee: e2, store: storeS2, actual: 9, target: 12 }]);
    const plan = await must(m2.client.rpc("upload_import_plan", { p_upload_id: upload.id }), "plan");
    expect(plan).toHaveLength(1);
    expect(plan[0]).toMatchObject({ action: "replace", target_source: "file" });
    expect(Number(plan[0].existing_actual)).toBe(3);

    const stale = await m2.client.rpc("import_upload", { p_upload_id: upload.id, p_expected_added: 1, p_expected_replaced: 0 });
    expect(stale.error?.code).toBe("UPI02");

    const summary = await must(m2.client.rpc("import_upload", { p_upload_id: upload.id, p_expected_added: 0, p_expected_replaced: 1 }), "replace");
    expect(summary).toMatchObject({ added: 0, replaced: 1 });

    const history = await must(m2.client.from("performance_record_history")
      .select("change, previous_actual, new_actual, new_upload_id").eq("employee_id", e2).eq("new_upload_id", upload.id), "history");
    expect(history).toHaveLength(1);
    expect(history[0].change).toBe("replaced");
    expect(Number(history[0].previous_actual)).toBe(3);
    expect(Number(history[0].new_actual)).toBe(9);

    // History follows the same store rules as results.
    for (const user of [m1, employeeUser, ownerB]) {
      const { data } = await user.client.from("performance_record_history").select("id").eq("employee_id", e2);
      expect(data ?? []).toEqual([]);
    }
    const audit = await must(ownerA.client.from("audit_log").select("action").eq("entity_id", upload.id), "audit");
    expect(audit.map((a) => a.action)).toContain("upload.imported");
  });
});

describe("original files", () => {
  it("a manager can delete a file early: raw cells go, imported results stay", async () => {
    const upload = await stageUpload(m1, storeS1, [{ employee: e1, store: storeS1, actual: 11 }]);
    await must(m1.client.rpc("import_upload", { p_upload_id: upload.id, p_expected_added: 0, p_expected_replaced: 1 }), "import");
    const early = await m1.client.rpc("mark_upload_file_deleted", { p_upload_id: upload.id });
    expect(early.error?.code).toBe("55000"); // the file must be removed from storage first
    await mustSucceed(m1.client.storage.from(BUCKET).remove([upload.storage_path]), "remove file");
    await mustSucceed(m1.client.rpc("mark_upload_file_deleted", { p_upload_id: upload.id }), "mark deleted");

    const rows = await must(m1.client.from("upload_rows").select("raw").eq("upload_id", upload.id), "rows");
    expect(rows.every((r) => r.raw === null)).toBe(true);
    expect(await records(m1.client, upload.id)).toHaveLength(1);
  });

  it("the retention job deletes expired files only", async () => {
    const expired = await stageUpload(m1, storeS1, [{ employee: e1, store: storeS1, actual: 1 }]);
    const current = await stageUpload(m1, storeS1, [{ employee: e1, store: storeS1, actual: 1 }]);
    const admin = adminClient();
    await mustSucceed(admin.from("performance_uploads").update({ file_expires_at: new Date(Date.now() - 60_000).toISOString() }).eq("id", expired.id), "expire");

    // The app can never shorten or extend a file's retention itself.
    const own = await m1.client.from("performance_uploads").update({ file_expires_at: new Date().toISOString() }).eq("id", current.id);
    expect(own.error).not.toBeNull();

    const result = await purgeExpiredUploadFiles(admin);
    expect(result.failed).toEqual([]);
    expect(result.deleted).toBeGreaterThanOrEqual(1);

    const after = await must(admin.from("performance_uploads").select("id, file_deleted_at").in("id", [expired.id, current.id]), "after");
    expect(after.find((u) => u.id === expired.id)?.file_deleted_at).not.toBeNull();
    expect(after.find((u) => u.id === current.id)?.file_deleted_at).toBeNull();
    expect((await admin.storage.from(BUCKET).download(expired.storage_path)).error).not.toBeNull();
    expect((await admin.storage.from(BUCKET).download(current.storage_path)).error).toBeNull();

    const audit = await must(admin.from("audit_log").select("details").eq("entity_id", expired.id).eq("action", "upload.file_deleted"), "audit");
    expect(audit[0]?.details).toMatchObject({ reason: "retention" });
  });
});

describe("direct result writes need the employee, not just the store (PR #6 review)", () => {
  const result = (employee: string, store: string, actual: number, periodStart = "2026-07-01", periodEnd = "2026-07-31") => ({
    organization_id: orgA, employee_id: employee, store_id: store, metric_id: kpiId, period_start: periodStart, period_end: periodEnd, actual_value: actual,
  });

  it("a manager can't write a result for another store's employee through the API", async () => {
    const forged = await m1.client.from("performance_records").insert(result(e2, storeS1, 99));
    expect(forged.error?.code).toBe("42501");
    const elsewhere = await m1.client.from("performance_records").insert(result(e2, storeS2, 99));
    expect(elsewhere.error?.code).toBe("42501");
    const reverse = await m2.client.from("performance_records").insert(result(e1, storeS2, 99));
    expect(reverse.error?.code).toBe("42501");
    const none = await must(adminClient().from("performance_records").select("id").eq("organization_id", orgA).eq("actual_value", 99), "none written");
    expect(none).toEqual([]);
  });

  it("nor change one, even when it was recorded at their own store", async () => {
    const cross = await must(adminClient().from("performance_records").insert(result(e2, storeS1, 5, "2026-06-01", "2026-06-30")).select("id").single(), "history");
    const changed = await must(m1.client.from("performance_records").update({ actual_value: 999 }).eq("id", cross.id).select("id"), "m1 update");
    expect(changed).toEqual([]);
    const byM2 = await must(m2.client.from("performance_records").update({ actual_value: 999 }).eq("id", cross.id).select("id"), "m2 update");
    expect(byM2).toEqual([]);
    const byOwner = await must(ownerA.client.from("performance_records").update({ actual_value: 6 }).eq("id", cross.id).select("actual_value"), "owner update");
    expect(byOwner).toEqual([{ actual_value: 6 }]);
  });

  it("authorized writes still work: managers for their own employees, owners for anyone", async () => {
    const own = await must(m1.client.from("performance_records").insert(result(e1, storeS1, 7)).select("id").single(), "m1 own insert");
    const updated = await must(m1.client.from("performance_records").update({ actual_value: 8 }).eq("id", own.id).select("actual_value"), "m1 own update");
    expect(updated).toEqual([{ actual_value: 8 }]);
    await mustSucceed(m2.client.from("performance_records").insert(result(e2, storeS2, 7)), "m2 own insert");
    await mustSucceed(ownerA.client.from("performance_records").insert(result(e2, storeS1, 3, "2026-05-01", "2026-05-31")), "owner insert");
    // The employee still sees their own results and still can't write any.
    const seen = await must(employeeUser.client.from("performance_records").select("id").eq("id", own.id), "employee read");
    expect(seen).toHaveLength(1);
    expect((await employeeUser.client.from("performance_records").insert(result(e1, storeS1, 1, "2026-04-01", "2026-04-30"))).error?.code).toBe("42501");
  });
});

describe("upload fingerprints come only from the server (PR #6 review)", () => {
  const membership = () => ({ memberId: "", role: "manager", organization: { id: orgA, name: "", slug: "" } }) as Membership;
  const csv = (marker: string) => new TextEncoder().encode(`Name,New lines\nFictional ${marker} ${RUN},1\n`);

  it("a client can't supply, add or record a fingerprint itself", async () => {
    const forged = await m1.client.from("performance_uploads").insert({
      organization_id: orgA, store_id: storeS1, original_file_name: "forged.csv", file_format: "csv", file_size_bytes: 10, sha256: "a".repeat(64),
    });
    expect(forged.error?.code).toBe("42501");
    const direct = await must(m1.client.from("performance_uploads").insert({
      organization_id: orgA, store_id: storeS1, original_file_name: "direct.csv", file_format: "csv", file_size_bytes: 10,
    }).select("id, organization_id, sha256").single(), "direct insert");
    expect(direct.sha256).toBeNull();
    expect((await m1.client.from("performance_uploads").update({ sha256: "a".repeat(64) }).eq("id", direct.id)).error).not.toBeNull();
    expect((await m1.client.rpc("record_upload_fingerprint", { p_upload_id: direct.id, p_sha256: "a".repeat(64) })).error).not.toBeNull();
    // An upload without a server fingerprint is never "the same file" as another.
    expect(await findEarlierCopies(m1.client, direct)).toEqual([]);
  });

  it("the upload workflow fingerprints the bytes it received, and finds a real duplicate", async () => {
    const bytes = csv("duplicate");
    const first = await createUpload(m1.client, adminClient(), membership(), { name: "november.csv", bytes }, storeS1);
    const second = await createUpload(m1.client, adminClient(), membership(), { name: "november-copy.csv", bytes }, storeS1);
    const other = await createUpload(m1.client, adminClient(), membership(), { name: "december.csv", bytes: csv("different") }, storeS1);
    if (!first.ok || !second.ok || !other.ok) throw new Error("uploads failed");
    const rows = await must(m1.client.from("performance_uploads").select("id, organization_id, sha256").in("id", [first.uploadId, second.uploadId, other.uploadId]), "uploads");
    const byId = new Map(rows.map((r) => [r.id, r]));
    expect(byId.get(first.uploadId)?.sha256).toBe(fileFingerprint(bytes));
    expect(byId.get(second.uploadId)?.sha256).toBe(fileFingerprint(bytes));
    expect(byId.get(other.uploadId)?.sha256).not.toBe(fileFingerprint(bytes));

    const copies = await findEarlierCopies(m1.client, byId.get(second.uploadId)!);
    expect(copies.map((c) => c.id)).toEqual([first.uploadId]);
    expect(await findEarlierCopies(m1.client, byId.get(other.uploadId)!)).toEqual([]);
    // Another store's manager isn't told about it.
    expect(await findEarlierCopies(m2.client, byId.get(second.uploadId)!)).toEqual([]);

    // Recorded once; the server itself can't overwrite it.
    const again = await adminClient().rpc("record_upload_fingerprint", { p_upload_id: first.uploadId, p_sha256: "b".repeat(64) });
    expect(again.error).not.toBeNull();
  });
});
