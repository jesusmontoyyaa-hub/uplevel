import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import {
  analyzeByEmployeeAndStore,
  buildHistory,
  choosePeriod,
  employeesWithoutResults,
  historySlots,
  kpiBreakdown,
  sortByNames,
  summarizeTeam,
  type EmployeeStoreAnalysis,
  type History,
  type KpiBreakdown,
  type Period,
  type TeamSummary,
} from "@/lib/dashboard";
import type { ExplanationAudience } from "@/lib/kpi";
import { isOrgAdmin } from "@/lib/auth/roles";
import type { Membership } from "@/lib/auth/dal";
import { uuidSchema } from "@/lib/validation/forms";
import {
  listPeriods,
  loadCoachingSummaries,
  loadDashboardContext,
  loadDirectory,
  loadEmployeeRecords,
  loadPeriodRecords,
  type CoachingSummary,
  type MarketRow,
  type StoreRow,
} from "./loaders";

type Db = SupabaseClient;

/** Number of periods in the history table (D6). */
export const HISTORY_LENGTH = 6;

export type TeamRowView = EmployeeStoreAnalysis & {
  employeeName: string;
  storeName: string;
  /** False when RLS doesn't show this person (e.g. moved to a store you don't manage): no profile link. */
  onRoster: boolean;
};

export type TeamDashboard =
  | { state: "settings_error"; message: string }
  | {
      state: "ready";
      periods: Period[];
      period: Period | null;
      stores: StoreRow[];
      markets: MarketRow[];
      filters: { storeId: string | null; marketId: string | null; showMarketFilter: boolean };
      rows: TeamRowView[];
      summary: TeamSummary;
      breakdown: KpiBreakdown[];
      withoutResults: { id: string; fullName: string }[];
      activeKpis: number;
    };

const one = (value: string | string[] | undefined) => (typeof value === "string" ? value : undefined);

/**
 * The manager overview's team section. Filters from the page address are
 * checked against what the caller can see; anything else is ignored.
 */
export async function loadTeamDashboard(db: Db, membership: Membership, query: Record<string, string | string[] | undefined>): Promise<TeamDashboard> {
  const orgId = membership.organization.id;
  const [context, directory] = await Promise.all([loadDashboardContext(db, orgId), loadDirectory(db, orgId)]);
  if (!context.ok) return { state: "settings_error", message: context.message };

  const admin = isOrgAdmin(membership.role);
  const stores = directory.stores.filter((s) => !s.archived);
  const requestedStore = one(query.store);
  const requestedMarket = admin ? one(query.market) : undefined;
  const storeId = requestedStore && uuidSchema.safeParse(requestedStore).success && stores.some((s) => s.id === requestedStore) ? requestedStore : null;
  const marketId = !storeId && requestedMarket && directory.markets.some((m) => m.id === requestedMarket) ? requestedMarket : null;

  // Which stores to show. Admins with no filter: everything (including
  // results recorded at stores archived since). Managers: RLS already limits
  // results to their assigned stores.
  const storeIds = storeId ? [storeId] : marketId ? stores.filter((s) => s.marketId === marketId).map((s) => s.id) : undefined;
  const filter = { storeIds };
  const periods = await listPeriods(db, orgId, filter);
  const period = choosePeriod(one(query.period), periods);
  const records = period ? await loadPeriodRecords(db, orgId, period, filter) : [];

  const analysed = period ? analyzeByEmployeeAndStore(records, period, { metrics: context.metrics, thresholds: context.thresholds, audience: "manager" }) : [];
  const employeeById = new Map(directory.employees.map((e) => [e.id, e]));
  const storeById = new Map(directory.stores.map((s) => [s.id, s]));
  const employeeName = (id: string) => employeeById.get(id)?.fullName ?? "Not on your roster";
  const storeName = (id: string) => storeById.get(id)?.name ?? "Store";
  const rows = sortByNames(analysed, employeeName, storeName).map((row) => ({
    ...row,
    employeeName: employeeName(row.employeeId),
    storeName: storeName(row.storeId),
    onRoster: employeeById.has(row.employeeId),
  }));

  const inScope = (storeIdOfEmployee: string | null) => storeIdOfEmployee !== null && (storeIds ? storeIds.includes(storeIdOfEmployee) : true);
  const roster = directory.employees.filter((e) => !e.archived && inScope(e.storeId));
  const withoutResults = period
    ? employeesWithoutResults(roster.map((e) => e.id), rows).map((id) => ({ id, fullName: employeeName(id) }))
    : [];

  return {
    state: "ready",
    periods,
    period,
    stores,
    markets: directory.markets,
    filters: { storeId, marketId, showMarketFilter: admin && directory.markets.length > 0 },
    rows,
    summary: summarizeTeam(rows),
    breakdown: kpiBreakdown(rows, context.metrics),
    withoutResults,
    activeKpis: context.metrics.filter((m) => m.isActive).length,
  };
}

export type StoreSection = { storeId: string; storeName: string; analysis: EmployeeStoreAnalysis; history: History };

export type PersonDashboard =
  | { state: "settings_error"; message: string }
  | { state: "ready"; periods: Period[]; period: Period | null; sections: StoreSection[]; coaching: CoachingSummary[]; activeKpis: number };

/**
 * One person's analysis for the chosen period, one section per store (D4),
 * each with its own six-period history (D6). Used by the manager's employee
 * profile (audience "manager") and by the employee's own dashboard
 * ("employee"); RLS decides which results either can see.
 */
export async function loadPersonDashboard(
  db: Db,
  orgId: string,
  employeeId: string,
  query: Record<string, string | string[] | undefined>,
  audience: ExplanationAudience,
): Promise<PersonDashboard> {
  const [context, coaching, stores] = await Promise.all([
    loadDashboardContext(db, orgId),
    loadCoachingSummaries(db, orgId, employeeId),
    db.from("stores").select("id, name").eq("organization_id", orgId),
  ]);
  if (!context.ok) return { state: "settings_error", message: context.message };
  const periods = await listPeriods(db, orgId, { employeeId });
  const period = choosePeriod(one(query.period), periods);
  if (!period) return { state: "ready", periods, period, sections: [], coaching, activeKpis: context.metrics.filter((m) => m.isActive).length };

  const slots = historySlots(period, HISTORY_LENGTH);
  const records = await loadEmployeeRecords(db, orgId, employeeId, slots[0].start, period.end);
  const options = { metrics: context.metrics, thresholds: context.thresholds };
  const storeNames = new Map((stores.data ?? []).map((s) => [s.id as string, s.name as string]));
  const sections = analyzeByEmployeeAndStore(records, period, { ...options, audience })
    .map((analysis) => ({
      storeId: analysis.storeId,
      storeName: storeNames.get(analysis.storeId) ?? "Store",
      analysis,
      history: buildHistory(records.filter((r) => r.storeId === analysis.storeId), period, { ...options, count: HISTORY_LENGTH }),
    }))
    .sort((a, b) => a.storeName.localeCompare(b.storeName));
  return { state: "ready", periods, period, sections, coaching, activeKpis: context.metrics.filter((m) => m.isActive).length };
}
