import { beforeAll, describe, expect, it } from "vitest";
import { anonClient, createUser, must, mustSucceed, RUN, type TestUser } from "./support";

/**
 * Milestone 4 rules through the REAL Supabase API (Auth + PostgREST):
 * business information, markets, KPI protection, goal history and audit.
 *
 * Fixture (fictional, unique per run):
 *   Business A: owner; manager of S1; employee E1 (S1, has login)
 *               markets M1 (contains S1) and M2 (contains S2)
 *   Business B: owner, with market MB
 */

let ownerA: TestUser;
let ownerB: TestUser;
let manager: TestUser;
let employee: TestUser;
let orgA: string;
let orgB: string;
let storeS1: string;
let storeS2: string;
let marketM1: string;
let marketM2: string;
let marketB: string;
let kpiId: string;
let startedGoal: string;
let storeS2Goal: string;

const daysFromToday = (days: number) => {
  // Far enough from "today" that every business time zone agrees.
  const d = new Date();
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
};

beforeAll(async () => {
  [ownerA, ownerB, manager, employee] = await Promise.all([
    createUser("m4-owner-a"),
    createUser("m4-owner-b"),
    createUser("m4-manager"),
    createUser("m4-employee"),
  ]);
  orgA = await must(ownerA.client.rpc("create_organization", { p_name: `M4 Business A ${RUN}`, p_slug: `m4-${RUN}-a` }), "org A");
  orgB = await must(ownerB.client.rpc("create_organization", { p_name: `M4 Business B ${RUN}`, p_slug: `m4-${RUN}-b` }), "org B");

  const markets = await must(
    ownerA.client.from("markets").insert([{ organization_id: orgA, name: "North" }, { organization_id: orgA, name: "South" }]).select("id, name"),
    "markets A",
  );
  marketM1 = markets.find((m) => m.name === "North")!.id;
  marketM2 = markets.find((m) => m.name === "South")!.id;
  marketB = (await must(ownerB.client.from("markets").insert({ organization_id: orgB, name: "Bay" }).select("id").single(), "market B")).id;

  const stores = await must(
    ownerA.client.from("stores").insert([
      { organization_id: orgA, name: "Store One", market_id: marketM1 },
      { organization_id: orgA, name: "Store Two", market_id: marketM2 },
    ]).select("id, name"),
    "stores",
  );
  storeS1 = stores.find((s) => s.name === "Store One")!.id;
  storeS2 = stores.find((s) => s.name === "Store Two")!.id;

  const managerToken = await must(
    ownerA.client.rpc("create_invitation", {
      p_organization_id: orgA, p_email: manager.email, p_role: "manager", p_employee_id: null, p_expires_in_days: 7, p_store_ids: [storeS1],
    }),
    "manager invite",
  );
  await must(manager.client.rpc("accept_invitation", { p_token: managerToken }), "manager accept");

  const e1 = await must(
    ownerA.client.from("employees").insert({ organization_id: orgA, store_id: storeS1, full_name: "Eli Example", email: employee.email }).select("id").single(),
    "roster",
  );
  const employeeToken = await must(
    manager.client.rpc("create_invitation", { p_organization_id: orgA, p_email: employee.email, p_role: "employee", p_employee_id: e1.id }),
    "employee invite",
  );
  await must(employee.client.rpc("accept_invitation", { p_token: employeeToken }), "employee accept");

  kpiId = (await must(
    ownerA.client.from("metric_definitions").insert({
      organization_id: orgA, key: "new_lines", name: "New lines", value_type: "count", direction: "higher_is_better", priority_weight: 1.5, category: "Sales",
    }).select("id").single(),
    "kpi",
  )).id;
  const goals = await must(
    ownerA.client.from("goals").insert([
      { organization_id: orgA, metric_id: kpiId, scope: "organization", target_value: 30, effective_from: daysFromToday(-60) },
      { organization_id: orgA, metric_id: kpiId, scope: "store", store_id: storeS2, target_value: 35, effective_from: daysFromToday(-60) },
    ]).select("id, scope"),
    "goals",
  );
  startedGoal = goals.find((g) => g.scope === "organization")!.id;
  storeS2Goal = goals.find((g) => g.scope === "store")!.id;
});

describe("business information (real API)", () => {
  it("an owner can set legal name, business type, time zone and currency", async () => {
    const updated = await must(
      ownerA.client.from("organizations")
        .update({ legal_name: "M4 Holdings (fictional)", business_type: "multi_carrier_retailer", timezone: "America/Chicago", currency_code: "CAD" })
        .eq("id", orgA).select("business_type, timezone, currency_code"),
      "update",
    );
    expect(updated).toEqual([{ business_type: "multi_carrier_retailer", timezone: "America/Chicago", currency_code: "CAD" }]);
  });

  it("rejects unknown time zones and business types", async () => {
    const tz = await ownerA.client.from("organizations").update({ timezone: "Nowhere/Land" }).eq("id", orgA);
    expect(tz.error?.code).toBe("22023");
    const type = await ownerA.client.from("organizations").update({ business_type: "single_carrier_only" }).eq("id", orgA);
    expect(type.error?.code).toBe("23514");
  });

  it("managers and other businesses cannot change it; employees can read it", async () => {
    expect((await manager.client.from("organizations").update({ legal_name: "x" }).eq("id", orgA).select("id")).data).toEqual([]);
    expect((await ownerB.client.from("organizations").update({ legal_name: "x" }).eq("id", orgA).select("id")).data).toEqual([]);
    const { data } = await employee.client.from("organizations").select("currency_code").eq("id", orgA).single();
    expect(data?.currency_code).toBe("CAD");
  });
});

describe("markets (real API)", () => {
  it("each role sees only the markets it should", async () => {
    expect((await ownerA.client.from("markets").select("name").eq("organization_id", orgA).order("name")).data?.map((m) => m.name)).toEqual(["North", "South"]);
    expect((await manager.client.from("markets").select("id")).data?.map((m) => m.id)).toEqual([marketM1]);
    expect((await employee.client.from("markets").select("id")).data).toEqual([]);
    expect((await ownerB.client.from("markets").select("id")).data?.map((m) => m.id)).toEqual([marketB]);
    const anon = await anonClient().from("markets").select("id");
    expect(anon.error !== null || (anon.data ?? []).length === 0).toBe(true);
  });

  it("a store cannot be put in another business's market", async () => {
    const { error } = await ownerA.client.from("stores").update({ market_id: marketB }).eq("id", storeS1);
    expect(error?.code).toBe("23503");
  });

  it("managers cannot create markets or move stores", async () => {
    const insert = await manager.client.from("markets").insert({ organization_id: orgA, name: "Manager market" });
    expect(insert.error?.code).toBe("42501");
    expect((await manager.client.from("stores").update({ market_id: null }).eq("id", storeS1).select("id")).data).toEqual([]);
  });
});

describe("KPI protection (real API)", () => {
  it("value type and direction lock once goals use the KPI", async () => {
    const { error } = await ownerA.client.from("metric_definitions").update({ value_type: "percent" }).eq("id", kpiId);
    expect(error?.code).toBe("UPK01");
  });

  it("a KPI in use cannot be deleted, but can be disabled", async () => {
    const del = await ownerA.client.from("metric_definitions").delete().eq("id", kpiId);
    expect(del.error?.code).toBe("23503");
    await mustSucceed(ownerA.client.from("metric_definitions").update({ is_active: false }).eq("id", kpiId), "disable");
    await mustSucceed(ownerA.client.from("metric_definitions").update({ is_active: true }).eq("id", kpiId), "enable");
  });

  it("priority weight is limited to (0, 10]", async () => {
    const { error } = await ownerA.client.from("metric_definitions").update({ priority_weight: 0 }).eq("id", kpiId);
    expect(error?.code).toBe("23514");
  });
});

describe("goal history (real API)", () => {
  it("a started goal's target cannot be edited or the goal deleted", async () => {
    expect((await ownerA.client.from("goals").update({ target_value: 31 }).eq("id", startedGoal)).error?.code).toBe("UPG01");
    expect((await ownerA.client.from("goals").delete().eq("id", startedGoal)).error?.code).toBe("UPG02");
  });

  it("change_goal_target keeps the old target and adds a new version", async () => {
    const from = daysFromToday(10);
    const newId = await must(ownerA.client.rpc("change_goal_target", { p_goal_id: startedGoal, p_target_value: 33, p_effective_from: from }), "change");
    expect(newId).not.toBe(startedGoal);
    const rows = await must(ownerA.client.from("goals").select("id, target_value, effective_from, effective_to").in("id", [startedGoal, newId]), "rows");
    const old = rows.find((r) => r.id === startedGoal)!;
    const next = rows.find((r) => r.id === newId)!;
    expect(Number(old.target_value)).toBe(30);
    expect(old.effective_to).toBe(daysFromToday(9));
    expect(Number(next.target_value)).toBe(33);
    expect(next.effective_from).toBe(from);
  });

  it("a manager cannot change goals outside their stores; employees cannot change goals", async () => {
    const byManager = await manager.client.rpc("change_goal_target", { p_goal_id: storeS2Goal, p_target_value: 1, p_effective_from: daysFromToday(10) });
    expect(byManager.error?.code).toBe("42501");
    const byEmployee = await employee.client.rpc("change_goal_target", { p_goal_id: startedGoal, p_target_value: 1, p_effective_from: daysFromToday(20) });
    expect(byEmployee.error?.code).toBe("42501");
  });
});

describe("audit trail (real API)", () => {
  it("owners see who changed settings; managers see nothing", async () => {
    const { data } = await ownerA.client.from("audit_log").select("action, actor_user_id").eq("organization_id", orgA);
    const actions = new Set((data ?? []).map((r) => r.action));
    for (const action of ["organization.updated", "market.created", "store.created", "kpi.created", "kpi.updated", "goal.created", "goal.updated"]) {
      expect(actions.has(action), action).toBe(true);
    }
    expect((data ?? []).filter((r) => r.action === "organization.updated").every((r) => r.actor_user_id === ownerA.id)).toBe(true);
    expect((await manager.client.from("audit_log").select("id")).data).toEqual([]);
  });
});
