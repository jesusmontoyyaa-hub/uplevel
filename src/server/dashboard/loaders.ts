import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import { distinctPeriods, type DashboardMetric, type Period, type ResultRecord } from "@/lib/dashboard";
import { KpiConfigurationError, type Thresholds } from "@/lib/kpi";
import { organizationThresholds, toMetricConfig, type MetricDefinitionRow } from "@/lib/settings/mapping";
import { fetchAll } from "@/server/import/service";

/**
 * Data for the dashboards (Milestone 6). Every query uses the SIGNED-IN
 * USER's client, so Row Level Security decides what comes back: managers get
 * their assigned stores, employees their own results, nobody another
 * business. The filters below only narrow what RLS already allows; they are
 * never what keeps data private. Coaching conversations are never loaded.
 */

type Db = SupabaseClient;

/** At most this many periods are offered in the period picker. */
export const MAX_PERIODS = 24;

export type DashboardContext =
  | { ok: true; metrics: DashboardMetric[]; thresholds: Thresholds }
  | { ok: false; message: string };

export async function loadDashboardContext(db: Db, orgId: string): Promise<DashboardContext> {
  const [metricRows, org] = await Promise.all([
    fetchAll<MetricDefinitionRow>((from, to) => db.from("metric_definitions")
      .select("id, key, name, value_type, direction, at_target_threshold_pct, on_track_threshold_pct, display_order, is_active, allow_negative, priority_weight")
      .eq("organization_id", orgId).order("display_order").order("name").range(from, to)),
    db.from("organizations").select("at_target_threshold_pct, on_track_threshold_pct").eq("id", orgId).single(),
  ]);
  if (org.error || !org.data) return { ok: false, message: "The business settings could not be loaded." };
  try {
    return {
      ok: true,
      thresholds: organizationThresholds(org.data),
      metrics: metricRows.map((row) => ({ id: row.id, isActive: row.is_active, config: toMetricConfig(row) })),
    };
  } catch (error) {
    if (error instanceof KpiConfigurationError) return { ok: false, message: `A KPI setting needs fixing before results can be analysed: ${error.message}.` };
    throw error;
  }
}

export type RecordFilter = { storeIds?: readonly string[]; employeeId?: string };

type RecordRow = { employee_id: string; store_id: string; metric_id: string; period_start: string; period_end: string; actual_value: number | string | null; target_value: number | string | null };

const RECORD_COLUMNS = "employee_id, store_id, metric_id, period_start, period_end, actual_value, target_value";

function recordsQuery(db: Db, orgId: string, columns: string, filter: RecordFilter) {
  let query = db.from("performance_records").select(columns).eq("organization_id", orgId);
  if (filter.storeIds) query = query.in("store_id", [...filter.storeIds]);
  if (filter.employeeId) query = query.eq("employee_id", filter.employeeId);
  return query;
}

const toRecord = (r: RecordRow): ResultRecord => ({
  employeeId: r.employee_id, storeId: r.store_id, metricId: r.metric_id,
  periodStart: r.period_start, periodEnd: r.period_end, actual: r.actual_value, target: r.target_value,
});

/**
 * The distinct reporting periods the caller can see, newest first. PostgREST
 * has no DISTINCT, so this reads pages of period columns newest first and,
 * after each page, continues strictly before the oldest period seen: every
 * query adds at least one new period, and no result rows are read.
 */
export async function listPeriods(db: Db, orgId: string, filter: RecordFilter = {}, max = MAX_PERIODS): Promise<Period[]> {
  if (filter.storeIds && filter.storeIds.length === 0) return [];
  const found: Period[] = [];
  let before: Period | null = null;
  while (found.length < max) {
    let query = recordsQuery(db, orgId, "period_start, period_end", filter);
    if (before) {
      query = query.or(`period_end.lt.${before.end},and(period_end.eq.${before.end},period_start.lt.${before.start})`);
    }
    const { data, error } = await query.order("period_end", { ascending: false }).order("period_start", { ascending: false }).limit(200);
    if (error) throw new Error(`Could not load periods: ${error.message}`);
    if (!data || data.length === 0) break;
    const rows = data as unknown as { period_start: string; period_end: string }[];
    const page = distinctPeriods(rows.map((r) => ({ start: r.period_start, end: r.period_end })));
    found.push(...page);
    before = page[page.length - 1];
    if (data.length < 200) break;
  }
  return distinctPeriods(found).slice(0, max);
}

/** Every result in one exact period that the caller can see (paginated). */
export async function loadPeriodRecords(db: Db, orgId: string, period: Period, filter: RecordFilter = {}): Promise<ResultRecord[]> {
  if (filter.storeIds && filter.storeIds.length === 0) return [];
  const rows = await fetchAll<RecordRow>((from, to) =>
    recordsQuery(db, orgId, RECORD_COLUMNS, filter)
      .eq("period_start", period.start).eq("period_end", period.end)
      .order("id").range(from, to)
      .returns<RecordRow[]>());
  return rows.map(toRecord);
}

/** One employee's results between two dates (inclusive), for the history table. */
export async function loadEmployeeRecords(db: Db, orgId: string, employeeId: string, from: string, to: string): Promise<ResultRecord[]> {
  const rows = await fetchAll<RecordRow>((start, end) =>
    db.from("performance_records").select(RECORD_COLUMNS).eq("organization_id", orgId).eq("employee_id", employeeId)
      .gte("period_start", from).lte("period_end", to)
      .order("id").range(start, end));
  return rows.map(toRecord);
}

export type StoreRow = { id: string; name: string; marketId: string | null; archived: boolean };
export type MarketRow = { id: string; name: string };
export type EmployeeRow = { id: string; fullName: string; storeId: string | null; archived: boolean; hasAccount: boolean };

/** Stores, markets and roster the caller can see (RLS). */
export async function loadDirectory(db: Db, orgId: string): Promise<{ stores: StoreRow[]; markets: MarketRow[]; employees: EmployeeRow[] }> {
  const [stores, markets, employees] = await Promise.all([
    fetchAll<{ id: string; name: string; market_id: string | null; archived_at: string | null }>((from, to) =>
      db.from("stores").select("id, name, market_id, archived_at").eq("organization_id", orgId).order("name").range(from, to)),
    fetchAll<{ id: string; name: string }>((from, to) =>
      db.from("markets").select("id, name").eq("organization_id", orgId).order("name").range(from, to)),
    fetchAll<{ id: string; full_name: string; store_id: string | null; archived_at: string | null; user_id: string | null }>((from, to) =>
      db.from("employees").select("id, full_name, store_id, archived_at, user_id").eq("organization_id", orgId).order("full_name").range(from, to)),
  ]);
  return {
    stores: stores.map((s) => ({ id: s.id, name: s.name, marketId: s.market_id, archived: s.archived_at !== null })),
    markets,
    employees: employees.map((e) => ({ id: e.id, fullName: e.full_name, storeId: e.store_id, archived: e.archived_at !== null, hasAccount: e.user_id !== null })),
  };
}

/** One roster employee, or null when the caller may not see them (RLS). */
export async function loadEmployee(db: Db, orgId: string, employeeId: string): Promise<{ id: string; fullName: string; storeId: string | null; storeName: string | null; archived: boolean } | null> {
  const { data } = await db.from("employees").select("id, full_name, store_id, archived_at, stores(name)")
    .eq("organization_id", orgId).eq("id", employeeId)
    .maybeSingle<{ id: string; full_name: string; store_id: string | null; archived_at: string | null; stores: { name: string } | null }>();
  return data ? { id: data.id, fullName: data.full_name, storeId: data.store_id, storeName: data.stores?.name ?? null, archived: data.archived_at !== null } : null;
}

/** The signed-in user's own roster entry in this business, if any. */
export async function loadOwnEmployee(db: Db, orgId: string, userId: string) {
  const { data } = await db.from("employees").select("id, full_name, store_id, stores(name)")
    .eq("organization_id", orgId).eq("user_id", userId)
    .maybeSingle<{ id: string; full_name: string; store_id: string | null; stores: { name: string } | null }>();
  return data ? { id: data.id, fullName: data.full_name, storeId: data.store_id, storeName: data.stores?.name ?? null } : null;
}

export type CoachingSummary = { id: string; status: string; focusTopic: string | null; progressSummary: string | null; completedAt: string | null; createdAt: string };

/** Coaching session SUMMARIES (never messages), newest first. */
export async function loadCoachingSummaries(db: Db, orgId: string, employeeId: string, limit = 10): Promise<CoachingSummary[]> {
  const { data } = await db.from("coaching_sessions").select("id, status, focus_topic, progress_summary, completed_at, created_at")
    .eq("organization_id", orgId).eq("employee_id", employeeId).order("created_at", { ascending: false }).limit(limit);
  return (data ?? []).map((s) => ({ id: s.id, status: s.status, focusTopic: s.focus_topic, progressSummary: s.progress_summary, completedAt: s.completed_at, createdAt: s.created_at }));
}
