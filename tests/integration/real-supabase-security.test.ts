import { beforeAll, describe, expect, it } from "vitest";
import { adminClient, anonClient, createUser, must, mustSucceed, RUN, testEmail, type TestUser } from "./support";

/**
 * Security checks against a REAL Supabase stack: Supabase Auth issues the
 * sessions, PostgREST serves the database API, and the Storage API handles
 * files. This complements the pgTAP suites (which test the database
 * directly) and is what verifies Milestone 1's rules on actual Supabase.
 *
 * Fixture (all fictional, unique per run):
 *   Business A: owner, manager of store S1, employee E1 (S1, has login),
 *               roster entry E2 (S2, no login)
 *   Business B: owner
 */

let ownerA: TestUser;
let ownerB: TestUser;
let manager: TestUser;
let employee: TestUser;
let orgA: string;
let orgB: string;
let storeS1: string;
let storeS2: string;
let employeeE1: string;
let employeeE2: string;
let sessionId: string;

beforeAll(async () => {
  [ownerA, ownerB, manager, employee] = await Promise.all([
    createUser("owner-a"),
    createUser("owner-b"),
    createUser("manager"),
    createUser("employee"),
  ]);

  orgA = await must(ownerA.client.rpc("create_organization", { p_name: `IT Business A ${RUN}`, p_slug: `it-${RUN}-a` }), "org A");
  orgB = await must(ownerB.client.rpc("create_organization", { p_name: `IT Business B ${RUN}`, p_slug: `it-${RUN}-b` }), "org B");

  const stores = await must(
    ownerA.client.from("stores").insert([
      { organization_id: orgA, name: "Store One" },
      { organization_id: orgA, name: "Store Two" },
    ]).select("id, name"),
    "stores",
  );
  storeS1 = stores.find((s) => s.name === "Store One")!.id;
  storeS2 = stores.find((s) => s.name === "Store Two")!.id;

  const managerToken = await must(
    ownerA.client.rpc("create_invitation", {
      p_organization_id: orgA, p_email: manager.email, p_role: "manager", p_employee_id: null,
      p_expires_in_days: 7, p_store_ids: [storeS1],
    }),
    "manager invite",
  );
  await must(manager.client.rpc("accept_invitation", { p_token: managerToken }), "manager accept");

  const roster = await must(
    ownerA.client.from("employees").insert([
      { organization_id: orgA, store_id: storeS1, full_name: "Eli Example", email: employee.email },
      { organization_id: orgA, store_id: storeS2, full_name: "Sam Sample" },
    ]).select("id, full_name"),
    "roster",
  );
  employeeE1 = roster.find((e) => e.full_name === "Eli Example")!.id;
  employeeE2 = roster.find((e) => e.full_name === "Sam Sample")!.id;

  const employeeToken = await must(
    manager.client.rpc("create_invitation", {
      p_organization_id: orgA, p_email: employee.email, p_role: "employee", p_employee_id: employeeE1,
    }),
    "employee invite",
  );
  await must(employee.client.rpc("accept_invitation", { p_token: employeeToken }), "employee accept");

  const session = await must(
    employee.client.from("coaching_sessions")
      .insert({ organization_id: orgA, employee_id: employeeE1, status: "in_progress", focus_topic: "Price objections" })
      .select("id").single(),
    "session",
  );
  sessionId = session.id;
  await mustSucceed(
    employee.client.from("coaching_messages").insert({
      organization_id: orgA, session_id: sessionId, employee_id: employeeE1, role: "employee", content: "This is private practice.",
    }),
    "employee message",
  );
  // The AI coach's reply is written by the trusted server.
  await mustSucceed(
    adminClient().from("coaching_messages").insert({
      organization_id: orgA, session_id: sessionId, employee_id: employeeE1, role: "coach", content: "Let's practise together.",
    }),
    "coach message",
  );
});

describe("signed-out visitors (real API)", () => {
  it("cannot read any business data", async () => {
    const client = anonClient();
    for (const table of ["organizations", "stores", "employees", "performance_records", "coaching_sessions", "coaching_messages"]) {
      const { data, error } = await client.from(table).select("*").limit(1);
      expect(error !== null || (data ?? []).length === 0, `${table} must be closed`).toBe(true);
    }
  });

  it("cannot call any UPLEVEL function", async () => {
    const client = anonClient();
    const { error } = await client.rpc("create_organization", { p_name: "Anon", p_slug: `it-${RUN}-anon` });
    expect(error).not.toBeNull();
  });
});

describe("organization isolation (real API)", () => {
  it("one owner sees only their own business", async () => {
    const orgs = await must(ownerB.client.from("organizations").select("id"), "orgs");
    expect(orgs.map((o) => o.id)).toEqual([orgB]);
    expect(await must(ownerB.client.from("stores").select("id").eq("organization_id", orgA), "stores")).toEqual([]);
    expect(await must(ownerB.client.from("employees").select("id").eq("organization_id", orgA), "employees")).toEqual([]);
    expect(await must(ownerB.client.from("coaching_sessions").select("id").eq("organization_id", orgA), "sessions")).toEqual([]);
  });

  it("cannot write into another business", async () => {
    const { error } = await ownerB.client.from("stores").insert({ organization_id: orgA, name: "Intruder" });
    expect(error?.code).toBe("42501");
    const { error: inviteError } = await ownerB.client.rpc("create_invitation", {
      p_organization_id: orgA, p_email: testEmail("intruder"), p_role: "manager",
    });
    expect(inviteError?.code).toBe("42501");
  });
});

describe("store-level access for managers (real API)", () => {
  it("the manager got exactly the store named in the invitation", async () => {
    const stores = await must(manager.client.from("stores").select("id"), "stores");
    expect(stores.map((s) => s.id)).toEqual([storeS1]);
  });

  it("the manager sees only employees of their store", async () => {
    const employees = await must(manager.client.from("employees").select("id"), "employees");
    expect(employees.map((e) => e.id)).toEqual([employeeE1]);
  });

  it("the manager cannot invite or add employees in another store", async () => {
    const { error } = await manager.client.rpc("create_invitation", {
      p_organization_id: orgA, p_email: testEmail("sam"), p_role: "employee", p_employee_id: employeeE2,
    });
    expect(error?.code).toBe("42501");
    const { error: insertError } = await manager.client.from("employees").insert({ organization_id: orgA, store_id: storeS2, full_name: "Nope" });
    expect(insertError?.code).toBe("42501");
  });

  it("the manager cannot invite managers or administrators", async () => {
    for (const role of ["manager", "admin"]) {
      const { error } = await manager.client.rpc("create_invitation", { p_organization_id: orgA, p_email: testEmail(`x-${role}`), p_role: role });
      expect(error?.code).toBe("42501");
    }
  });
});

describe("roles and owners (real API)", () => {
  it("nobody can change their own role", async () => {
    const own = await must(ownerA.client.from("organization_members").select("id").eq("organization_id", orgA).eq("user_id", ownerA.id).single(), "own");
    const { error } = await ownerA.client.rpc("change_member_role", { p_member_id: own.id, p_new_role: "employee" });
    expect(error?.code).toBe("42501");
  });

  it("the last owner cannot leave", async () => {
    const own = await must(ownerA.client.from("organization_members").select("id").eq("organization_id", orgA).eq("user_id", ownerA.id).single(), "own");
    const { error } = await ownerA.client.rpc("remove_member", { p_member_id: own.id });
    expect(error?.code).toBe("23514");
  });

  it("memberships cannot be written directly", async () => {
    const { error } = await ownerB.client.from("organization_members").insert({ organization_id: orgA, user_id: ownerB.id, role: "admin" });
    expect(error).not.toBeNull();
    const { error: updateError } = await manager.client.from("organization_members").update({ role: "owner" }).eq("user_id", manager.id);
    expect(updateError).not.toBeNull();
  });
});

describe("invitations (real API)", () => {
  it("only the intended recipient can accept, and only once", async () => {
    const invitee = await createUser("invitee");
    const someoneElse = await createUser("someone-else");
    const token = await must(
      ownerA.client.rpc("create_invitation", { p_organization_id: orgA, p_email: invitee.email, p_role: "manager" }),
      "invite",
    );
    const wrong = await someoneElse.client.rpc("accept_invitation", { p_token: token });
    expect(wrong.error?.code).toBe("22023");
    await must(invitee.client.rpc("accept_invitation", { p_token: token }), "accept");
    const again = await invitee.client.rpc("accept_invitation", { p_token: token });
    expect(again.error).not.toBeNull();
  });

  it("expired invitations cannot be accepted", async () => {
    const late = await createUser("late");
    const token = await must(
      ownerA.client.rpc("create_invitation", { p_organization_id: orgA, p_email: late.email, p_role: "manager" }),
      "invite",
    );
    await mustSucceed(
      adminClient().from("invitations").update({ expires_at: new Date(Date.now() - 60_000).toISOString() }).eq("email", late.email).eq("organization_id", orgA),
      "expire",
    );
    const { error } = await late.client.rpc("accept_invitation", { p_token: token });
    expect(error?.code).toBe("22023");
  });

  it("invitation tokens are never readable through the API", async () => {
    const { error } = await ownerA.client.from("invitations").select("token_hash").limit(1);
    expect(error).not.toBeNull();
  });

  it("only the server can preview invitations or use rate limits", async () => {
    expect((await ownerA.client.rpc("get_invitation_preview", { p_token: "x" })).error).not.toBeNull();
    expect((await ownerA.client.rpc("consume_rate_limit", { p_key: "x", p_max: 1, p_window_seconds: 60 })).error).not.toBeNull();
    const ok = await adminClient().rpc("consume_rate_limit", { p_key: `it:${RUN}`, p_max: 1, p_window_seconds: 60 });
    expect(ok.error).toBeNull();
  });
});

describe("private coaching transcripts (real API)", () => {
  it("the employee can read their own transcript", async () => {
    const messages = await must(employee.client.from("coaching_messages").select("content").eq("session_id", sessionId), "messages");
    expect(messages).toHaveLength(2);
  });

  it("their manager and the owner see the summary but not the transcript", async () => {
    for (const viewer of [manager, ownerA]) {
      const sessions = await must(viewer.client.from("coaching_sessions").select("id, focus_topic").eq("id", sessionId), "sessions");
      expect(sessions).toHaveLength(1);
      const messages = await must(viewer.client.from("coaching_messages").select("content").eq("session_id", sessionId), "messages");
      expect(messages).toEqual([]);
    }
  });

  it("the employee cannot write the coach's replies or their own results", async () => {
    const { error } = await employee.client.from("coaching_messages").insert({
      organization_id: orgA, session_id: sessionId, employee_id: employeeE1, role: "coach", content: "Great job!",
    });
    expect(error).not.toBeNull();
    const { error: updateError } = await employee.client.from("coaching_sessions").update({ progress_summary: "Perfect" }).eq("id", sessionId);
    expect(updateError).not.toBeNull();
  });
});

describe("spreadsheet file storage (real Storage API)", () => {
  it("only authorized people can store, read and delete upload files", async () => {
    const upload = await must(
      manager.client.from("performance_uploads").insert({
        organization_id: orgA, store_id: storeS1, original_file_name: "fictional.csv", file_format: "csv",
        file_size_bytes: 20, sha256: "a".repeat(64),
      }).select("id, storage_path").single(),
      "upload row",
    );
    const file = new Blob(["Rep,Sales\nEli Example,3\n"], { type: "text/csv" });
    const bucket = (user: TestUser) => user.client.storage.from("performance-uploads");

    // Wrong path and wrong people are refused.
    expect((await bucket(manager).upload(`${orgA}/${crypto.randomUUID()}/source`, file, { contentType: "text/csv" })).error).not.toBeNull();
    expect((await bucket(ownerB).upload(upload.storage_path, file, { contentType: "text/csv" })).error).not.toBeNull();
    expect((await bucket(employee).upload(upload.storage_path, file, { contentType: "text/csv" })).error).not.toBeNull();

    // The uploader can store it once.
    const stored = await bucket(manager).upload(upload.storage_path, file, { contentType: "text/csv" });
    expect(stored.error).toBeNull();
    expect((await bucket(manager).upload(upload.storage_path, file, { contentType: "text/csv", upsert: true })).error).not.toBeNull();

    // Only authorized people can read it.
    expect((await bucket(manager).download(upload.storage_path)).error).toBeNull();
    expect((await bucket(ownerA).download(upload.storage_path)).error).toBeNull();
    expect((await bucket(ownerB).download(upload.storage_path)).error).not.toBeNull();
    expect((await bucket(employee).download(upload.storage_path)).error).not.toBeNull();

    // Cannot be marked deleted while it exists; then early deletion works.
    expect((await manager.client.rpc("mark_upload_file_deleted", { p_upload_id: upload.id })).error).not.toBeNull();
    expect((await bucket(manager).remove([upload.storage_path])).error).toBeNull();
    expect((await manager.client.rpc("mark_upload_file_deleted", { p_upload_id: upload.id })).error).toBeNull();
    const after = await must(manager.client.from("performance_uploads").select("file_deleted_at").eq("id", upload.id).single(), "after");
    expect(after.file_deleted_at).not.toBeNull();
  });

  it("the bucket rejects files over 10 MB", async () => {
    const upload = await must(
      manager.client.from("performance_uploads").insert({
        organization_id: orgA, store_id: storeS1, original_file_name: "huge.csv", file_format: "csv",
        file_size_bytes: 10_485_760, sha256: "b".repeat(64),
      }).select("storage_path").single(),
      "upload row",
    );
    const big = new Blob([new Uint8Array(10_485_761)], { type: "text/csv" });
    const { error } = await manager.client.storage.from("performance-uploads").upload(upload.storage_path, big, { contentType: "text/csv" });
    expect(error).not.toBeNull();
  });
});
