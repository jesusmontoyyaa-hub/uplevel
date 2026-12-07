// UPLEVEL demo data: LOCAL SUPABASE ONLY. Every business, store and person is
// invented; emails use the reserved example.com domain.
//
// Creates one demo business with three sign-ins (owner, store manager,
// employee), two stores, a small roster, KPIs and six months of results, so
// the Milestone 6 dashboards have something to show. It goes through the same
// database functions and security rules the app uses; results are written
// with the local secret key exactly as the browser tests do.
//
// Usage (see docs/DEMO.md):
//   DEMO_PASSWORD='choose-a-long-one' node scripts/demo/seed-demo.mjs
import { createClient } from "@supabase/supabase-js";

const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
const publishableKey = process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY;
const secretKey = process.env.SUPABASE_SECRET_KEY;
const password = process.env.DEMO_PASSWORD;

function fail(message) {
  console.error(`seed-demo: ${message}`);
  process.exit(1);
}
if (!url || !publishableKey || !secretKey) fail("NEXT_PUBLIC_SUPABASE_URL, NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY and SUPABASE_SECRET_KEY are required");
// The same guard as the browser tests: never write demo data to a hosted project.
if (!/^http:\/\/(127\.0\.0\.1|localhost)(:\d+)?$/.test(url)) fail("refusing to write demo data to a non-local Supabase");
if (!password || password.length < 12) fail("set DEMO_PASSWORD to at least 12 characters");

const options = { auth: { persistSession: false, autoRefreshToken: false } };
const admin = createClient(url, secretKey, options);
const SLUG = "sunset-demo";

const people = {
  owner: { email: "demo.owner@example.com", name: "Olivia Demo" },
  manager: { email: "demo.manager@example.com", name: "Marco Demo" },
  employee: { email: "demo.employee@example.com", name: "Ava Rivera" },
};

async function must(promise, label) {
  const { data, error } = await promise;
  if (error) fail(`${label}: ${error.message}`);
  return data;
}

async function signedIn(email) {
  const client = createClient(url, publishableKey, options);
  const { error } = await client.auth.signInWithPassword({ email, password });
  if (error) fail(`sign in ${email}: ${error.message}`);
  return client;
}

// 1. Sign-ins (created confirmed; re-running resets their password).
// Profiles mirror each sign-in's email (listUsers can fail on raw seed rows).
for (const person of Object.values(people)) {
  const [found] = await must(admin.from("profiles").select("id").eq("email", person.email), `look up ${person.email}`);
  if (found) await must(admin.auth.admin.updateUserById(found.id, { password }), `update ${person.email}`);
  else await must(admin.auth.admin.createUser({ email: person.email, password, email_confirm: true, user_metadata: { full_name: person.name } }), `create ${person.email}`);
}

const already = await must(admin.from("organizations").select("id").eq("slug", SLUG), "look up demo business");
if (already.length > 0) {
  console.log(`Demo business already exists; passwords were reset.\nSign in at /login, then open /${SLUG}.`);
  process.exit(0);
}

// 2. Business, stores and roster, created by the owner through the app's own rules.
const owner = await signedIn(people.owner.email);
const orgId = await must(owner.rpc("create_organization", { p_name: "Sunset Wireless (Demo)", p_slug: SLUG }), "create business");
const stores = await must(owner.from("stores").insert([
  { organization_id: orgId, name: "Main Street" },
  { organization_id: orgId, name: "Harbor Point" },
]).select("id, name"), "create stores");
const store = Object.fromEntries(stores.map((s) => [s.name, s.id]));

const rosterRows = [
  ["Ava Rivera", "Main Street", people.employee.email],
  ["Ben Carter", "Main Street"],
  ["Chloe Nguyen", "Main Street"],
  ["Diego Morales", "Main Street"],
  ["Ella Brooks", "Main Street"], // new hire: no results yet
  ["Finn Walsh", "Harbor Point"],
  ["Grace Lee", "Harbor Point"],
];
const roster = await must(owner.from("employees").insert(rosterRows.map(([full_name, s, email]) => ({
  organization_id: orgId, store_id: store[s], full_name, ...(email ? { email } : {}),
}))).select("id, full_name"), "create roster");
const emp = Object.fromEntries(roster.map((e) => [e.full_name, e.id]));

// 3. Manager (Main Street only) and employee sign-ins join through invitations.
for (const [person, role, extra] of [
  [people.manager, "manager", { p_employee_id: null, p_expires_in_days: 7, p_store_ids: [store["Main Street"]] }],
  [people.employee, "employee", { p_employee_id: emp["Ava Rivera"] }],
]) {
  const token = await must(owner.rpc("create_invitation", { p_organization_id: orgId, p_email: person.email, p_role: role, ...extra }), `invite ${role}`);
  await must((await signedIn(person.email)).rpc("accept_invitation", { p_token: token }), `accept ${role}`);
}

// 4. KPIs (one disabled, to show how disabled KPIs appear in history).
const kpis = await must(owner.from("metric_definitions").insert([
  { organization_id: orgId, key: "activations", name: "Activations", value_type: "count", direction: "higher_is_better", display_order: 1, is_active: true },
  { organization_id: orgId, key: "accessory_attach", name: "Accessory attach", value_type: "percent", direction: "higher_is_better", display_order: 2, is_active: true },
  { organization_id: orgId, key: "protection_attach", name: "Device protection", value_type: "percent", direction: "higher_is_better", display_order: 3, is_active: true },
  { organization_id: orgId, key: "returns", name: "Returns", value_type: "count", direction: "lower_is_better", display_order: 4, is_active: true },
  { organization_id: orgId, key: "old_upsell", name: "Old upsell metric", value_type: "count", direction: "higher_is_better", display_order: 5, is_active: false },
]).select("id, key"), "create KPIs");
const kpi = Object.fromEntries(kpis.map((k) => [k.key, k.id]));

// 5. Six months of invented results, Jun-Nov 2026. Each person has a fixed
// profile so every status (At/Above Target, On Track, Needs Attention) shows.
const months = [["2026-06-01", "2026-06-30"], ["2026-07-01", "2026-07-31"], ["2026-08-01", "2026-08-31"],
  ["2026-09-01", "2026-09-30"], ["2026-10-01", "2026-10-31"], ["2026-11-01", "2026-11-30"]];
const targets = { activations: 40, accessory_attach: 35, protection_attach: 50, returns: 3 };
// Achievement level per person (1 = exactly on target) and monthly improvement.
const profiles = [
  ["Ava Rivera", "Main Street", 0.88, 0.02],
  ["Ben Carter", "Main Street", 1.08, 0.0],
  ["Chloe Nguyen", "Main Street", 0.78, 0.01],
  ["Diego Morales", "Main Street", 0.97, 0.01],
  ["Diego Morales", "Harbor Point", 0.9, 0.0], // also covered shifts at Harbor Point
  ["Finn Walsh", "Harbor Point", 1.02, 0.01],
  ["Grace Lee", "Harbor Point", 0.84, 0.02],
];
const wobble = [0.0, 0.04, -0.03, 0.06, -0.05, 0.03, -0.02]; // fixed, so re-runs match
const rows = [];
profiles.forEach(([name, storeName, level, trend], p) => {
  months.forEach(([start, end], m) => {
    if (name === "Ava Rivera" && m === 4) return; // October: no results (shows the history gap)
    if (storeName === "Harbor Point" && name === "Diego Morales" && m < 3) return;
    Object.entries(targets).forEach(([key, target], k) => {
      const factor = level + trend * m + wobble[(p + m + k) % wobble.length];
      const actual = key === "returns"
        ? Math.max(0, Math.round(target / Math.max(factor, 0.5)))
        : key === "activations" ? Math.round(target * factor) : Math.round(target * factor * 10) / 10;
      rows.push({ organization_id: orgId, employee_id: emp[name], store_id: store[storeName], metric_id: kpi[key],
        period_start: start, period_end: end, actual_value: actual, target_value: target });
    });
    if (m < 2 && storeName === "Main Street") {
      rows.push({ organization_id: orgId, employee_id: emp[name], store_id: store[storeName], metric_id: kpi.old_upsell,
        period_start: start, period_end: end, actual_value: 5 + p, target_value: 6 });
    }
  });
});
await must(admin.from("performance_records").insert(rows), "insert results");

console.log(`Demo business "Sunset Wireless (Demo)" created with ${rows.length} invented results.
Sign-ins (password = DEMO_PASSWORD):
  ${people.owner.email}     owner: both stores
  ${people.manager.email}   store manager: Main Street only
  ${people.employee.email}  employee: Ava Rivera's own results only`);
