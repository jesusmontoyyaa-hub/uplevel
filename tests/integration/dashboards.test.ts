import { beforeAll, describe, expect, it } from "vitest";
import type { Membership } from "@/lib/auth/dal";
import type { AppRole } from "@/lib/auth/roles";
import { loadEmployee } from "@/server/dashboard/loaders";
import { loadPersonDashboard, loadTeamDashboard } from "@/server/dashboard/views";
import { createUser, must, mustSucceed, RUN, type TestUser } from "./support";

/**
 * Milestone 6 dashboards through the REAL Supabase API: the loaders run with
 * each user's own session, so these tests show what each person's dashboard
 * can contain. Fictional data only.
 *
 *   Business A: owner; manager M1 of S1 (market North); manager M2 of S2;
 *               employee user linked to E1.
 *               Roster: E1 (S1), E2 (S2), E3 (home S1, also has results at S2)
 *               KPIs: "New lines" (enabled), "Retired" (disabled)
 *   Business B: owner, with nothing in A.
 */

let ownerA: TestUser;
let ownerB: TestUser;
let m1: TestUser;
let m2: TestUser;
let employeeUser: TestUser;
let orgA: string;
let orgB: string;
let storeS1: string;
let storeS2: string;
let marketNorth: string;
let e1: string;
let e2: string;
let e3: string;

const NOV = { start: "2026-11-01", end: "2026-11-30" };
const SEP = { start: "2026-09-01", end: "2026-09-30" };

async function membershipOf(user: TestUser, orgId: string): Promise<Membership> {
  const row = await must(user.client.from("organization_members").select("id, role").eq("organization_id", orgId).eq("user_id", user.id).single(), "membership");
  return { memberId: row.id, role: row.role as AppRole, organization: { id: orgId, name: "", slug: "" } };
}

beforeAll(async () => {
  [ownerA, ownerB, m1, m2, employeeUser] = await Promise.all([
    createUser("m6-owner-a"), createUser("m6-owner-b"), createUser("m6-manager-1"), createUser("m6-manager-2"), createUser("m6-employee"),
  ]);
  orgA = await must(ownerA.client.rpc("create_organization", { p_name: `M6 Business A ${RUN}`, p_slug: `m6-${RUN}-a` }), "org A");
  orgB = await must(ownerB.client.rpc("create_organization", { p_name: `M6 Business B ${RUN}`, p_slug: `m6-${RUN}-b` }), "org B");

  marketNorth = (await must(ownerA.client.from("markets").insert({ organization_id: orgA, name: "North" }).select("id").single(), "market")).id;
  const stores = await must(ownerA.client.from("stores").insert([
    { organization_id: orgA, name: "Store One", market_id: marketNorth }, { organization_id: orgA, name: "Store Two" },
  ]).select("id, name"), "stores");
  storeS1 = stores.find((s) => s.name === "Store One")!.id;
  storeS2 = stores.find((s) => s.name === "Store Two")!.id;

  for (const [user, store] of [[m1, storeS1], [m2, storeS2]] as const) {
    const token = await must(ownerA.client.rpc("create_invitation", {
      p_organization_id: orgA, p_email: user.email, p_role: "manager", p_employee_id: null, p_expires_in_days: 7, p_store_ids: [store],
    }), "manager invite");
    await must(user.client.rpc("accept_invitation", { p_token: token }), "manager accept");
  }

  const roster = await must(ownerA.client.from("employees").insert([
    { organization_id: orgA, store_id: storeS1, full_name: "Ada Example", email: employeeUser.email },
    { organization_id: orgA, store_id: storeS2, full_name: "Ben Example" },
    { organization_id: orgA, store_id: storeS1, full_name: "Cy Example" },
  ]).select("id, full_name"), "roster");
  e1 = roster.find((e) => e.full_name === "Ada Example")!.id;
  e2 = roster.find((e) => e.full_name === "Ben Example")!.id;
  e3 = roster.find((e) => e.full_name === "Cy Example")!.id;
  const invite = await must(ownerA.client.rpc("create_invitation", { p_organization_id: orgA, p_email: employeeUser.email, p_role: "employee", p_employee_id: e1 }), "employee invite");
  await must(employeeUser.client.rpc("accept_invitation", { p_token: invite }), "employee accept");

  const kpis = await must(ownerA.client.from("metric_definitions").insert([
    { organization_id: orgA, key: "new_lines", name: "New lines", value_type: "count", direction: "higher_is_better", display_order: 1, is_active: true },
    { organization_id: orgA, key: "retired", name: "Retired", value_type: "count", direction: "higher_is_better", display_order: 2, is_active: false },
  ]).select("id, key"), "kpis");
  const lines = kpis.find((k) => k.key === "new_lines")!.id;
  const retired = kpis.find((k) => k.key === "retired")!.id;

  const result = (employee: string, store: string, metric: string, period: { start: string; end: string }, actual: number, target: number | null) => ({
    organization_id: orgA, employee_id: employee, store_id: store, metric_id: metric, period_start: period.start, period_end: period.end, actual_value: actual, target_value: target,
  });
  await mustSucceed(ownerA.client.from("performance_records").insert([
    result(e1, storeS1, lines, NOV, 12, 10), // at/above
    result(e1, storeS1, lines, SEP, 6, 10), // October missing on purpose
    result(e1, storeS1, retired, NOV, 1, 1),
    result(e2, storeS2, lines, NOV, 5, 10), // needs attention
    result(e3, storeS1, lines, NOV, 9.5, 10), // on track
    result(e3, storeS2, lines, NOV, 4, null), // no target: not enough data
  ]), "results");
});

describe("manager team dashboard", () => {
  it("a store manager sees only their store's results, each employee once per store", async () => {
    const view = await loadTeamDashboard(m1.client, await membershipOf(m1, orgA), {});
    if (view.state !== "ready") throw new Error(view.state);
    expect(view.period).toEqual(NOV);
    expect(view.periods).toEqual([NOV, SEP]);
    expect(view.rows.map((r) => [r.employeeName, r.storeName, r.status])).toEqual([
      ["Ada Example", "Store One", "at_or_above_target"],
      ["Cy Example", "Store One", "on_track"],
    ]);
    expect(view.summary.analysed).toBe(2);
    expect(view.activeKpis).toBe(1);
    expect(view.breakdown.map((b) => b.metric.key)).toEqual(["new_lines"]); // the disabled KPI is left out
  });

  it("asking for another store in the address changes nothing", async () => {
    const view = await loadTeamDashboard(m1.client, await membershipOf(m1, orgA), { store: storeS2, market: marketNorth });
    if (view.state !== "ready") throw new Error(view.state);
    expect(view.filters).toMatchObject({ storeId: null, marketId: null, showMarketFilter: false });
    expect(view.rows.every((r) => r.storeId === storeS1)).toBe(true);
  });

  it("the other store's manager sees their own store only", async () => {
    const view = await loadTeamDashboard(m2.client, await membershipOf(m2, orgA), {});
    if (view.state !== "ready") throw new Error(view.state);
    expect(view.periods).toEqual([NOV]);
    expect(view.rows.map((r) => [r.employeeId, r.status, r.onRoster])).toEqual([
      [e2, "needs_attention", true],
      // Cy's results at Store Two are visible to its manager, but Cy is on Store One's roster.
      [e3, "not_enough_data", false],
    ]);
  });

  it("the owner sees every store, can filter by store or market, and sees an employee at two stores twice", async () => {
    const owner = await membershipOf(ownerA, orgA);
    const all = await loadTeamDashboard(ownerA.client, owner, {});
    if (all.state !== "ready") throw new Error(all.state);
    expect(all.rows.map((r) => `${r.employeeName}@${r.storeName}`)).toEqual(["Ada Example@Store One", "Ben Example@Store Two", "Cy Example@Store One", "Cy Example@Store Two"]);
    expect(all.summary.byStatus).toEqual({ needs_attention: 1, on_track: 1, at_or_above_target: 1, not_enough_data: 1 });

    const north = await loadTeamDashboard(ownerA.client, owner, { market: marketNorth });
    if (north.state !== "ready") throw new Error(north.state);
    expect(north.rows.map((r) => r.storeId)).toEqual([storeS1, storeS1]);

    const two = await loadTeamDashboard(ownerA.client, owner, { store: storeS2, period: `${SEP.start}_${SEP.end}` });
    if (two.state !== "ready") throw new Error(two.state);
    expect(two.periods).toEqual([NOV]); // Store Two has no September results, so the request falls back
    expect(two.rows.map((r) => r.employeeId)).toEqual([e2, e3]);
  });

  it("another business sees nothing", async () => {
    const view = await loadTeamDashboard(ownerB.client, await membershipOf(ownerB, orgB), {});
    if (view.state !== "ready") throw new Error(view.state);
    expect(view.periods).toEqual([]);
    expect(view.rows).toEqual([]);
  });
});

describe("employee profile and own dashboard", () => {
  it("a manager can open their own employee, with history that shows the missing month", async () => {
    expect(await loadEmployee(m1.client, orgA, e1)).toMatchObject({ fullName: "Ada Example" });
    const view = await loadPersonDashboard(m1.client, orgA, e1, {}, "manager");
    if (view.state !== "ready") throw new Error(view.state);
    expect(view.sections).toHaveLength(1);
    const history = view.sections[0].history;
    expect(history.slots.map((s) => s.start)).toEqual(["2026-06-01", "2026-07-01", "2026-08-01", "2026-09-01", "2026-10-01", "2026-11-01"]);
    expect(history.slotHasResults).toEqual([false, false, false, true, false, true]);
    expect(history.rows.map((r) => [r.metric.key, r.disabled])).toEqual([["new_lines", false], ["retired", true]]);
  });

  it("a manager can't open another store's employee or see their results", async () => {
    expect(await loadEmployee(m2.client, orgA, e1)).toBeNull();
    const view = await loadPersonDashboard(m2.client, orgA, e1, {}, "manager");
    if (view.state !== "ready") throw new Error(view.state);
    expect(view.periods).toEqual([]);
    expect(view.sections).toEqual([]);
    expect(await loadEmployee(ownerB.client, orgA, e1)).toBeNull();
  });

  it("the owner sees an employee's results at each store separately", async () => {
    const view = await loadPersonDashboard(ownerA.client, orgA, e3, {}, "manager");
    if (view.state !== "ready") throw new Error(view.state);
    expect(view.sections.map((s) => [s.storeName, s.analysis.status])).toEqual([["Store One", "on_track"], ["Store Two", "not_enough_data"]]);
  });

  it("an employee sees their own results, in their own words, and nobody else's", async () => {
    const own = await loadPersonDashboard(employeeUser.client, orgA, e1, {}, "employee");
    if (own.state !== "ready") throw new Error(own.state);
    expect(own.sections.map((s) => s.analysis.status)).toEqual(["at_or_above_target"]);
    const other = await loadPersonDashboard(employeeUser.client, orgA, e2, {}, "employee");
    if (other.state !== "ready") throw new Error(other.state);
    expect(other.sections).toEqual([]);
    expect(await loadEmployee(employeeUser.client, orgA, e2)).toBeNull();
  });
});
