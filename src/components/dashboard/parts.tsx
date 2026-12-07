import {
  classificationLabel,
  describeInsufficientReasons,
  formatAchievement,
  formatKpiValue,
  type Classification,
  type CoachingPriority,
  type KpiEvaluation,
} from "@/lib/kpi";
import { EMPLOYEE_STATUS_LABELS, periodKey, periodLabel, type EmployeeStatus, type History, type Period } from "@/lib/dashboard";

/**
 * Dashboard building blocks (server components, no browser JavaScript).
 * Colour is never the only signal: every status is also written out, and
 * bars are decorative next to the number they show.
 */

type Audience = "manager" | "employee";

const TONE: Record<Classification, string> = {
  at_or_above_target: "border-accent/50 bg-accent/10 text-accent",
  on_track: "border-border bg-surface-raised text-foreground",
  needs_attention: "border-warning/50 bg-warning/10 text-warning",
  insufficient_data: "border-border bg-transparent text-muted",
};

const STATUS_TONE: Record<EmployeeStatus, string> = {
  at_or_above_target: TONE.at_or_above_target,
  on_track: TONE.on_track,
  needs_attention: TONE.needs_attention,
  not_enough_data: TONE.insufficient_data,
};

const BAR: Record<Classification, string> = {
  at_or_above_target: "bg-accent",
  on_track: "bg-foreground/70",
  needs_attention: "bg-warning",
  insufficient_data: "bg-transparent",
};

function Pill({ tone, children, testId }: { tone: string; children: React.ReactNode; testId?: string }) {
  return <span data-testid={testId} className={`inline-flex items-center rounded-full border px-2 py-0.5 text-xs font-medium whitespace-nowrap ${tone}`}>{children}</span>;
}

export function ClassificationBadge({ classification, audience = "manager" }: { classification: Classification; audience?: Audience }) {
  return <Pill tone={TONE[classification]} testId="kpi-status">{classificationLabel(classification, audience)}</Pill>;
}

export function StatusBadge({ status }: { status: EmployeeStatus }) {
  return <Pill tone={STATUS_TONE[status]} testId="employee-status">{EMPLOYEE_STATUS_LABELS[status]}</Pill>;
}

export function AchievementBar({ evaluation }: { evaluation: KpiEvaluation }) {
  const shown = formatAchievement(evaluation);
  const width = shown.value === null ? 0 : Math.max(2, Math.min(100, shown.value));
  return (
    <div className="flex min-w-32 items-center gap-2">
      <div aria-hidden className="h-1.5 w-20 overflow-hidden rounded-full bg-surface-raised">
        <div className={`h-full rounded-full ${BAR[evaluation.classification]}`} style={{ width: `${width}%` }} />
      </div>
      <span className="text-xs tabular-nums">{shown.text}</span>
    </div>
  );
}

/** Every enabled KPI for one person and period. */
export function KpiTable({ evaluations, audience }: { evaluations: KpiEvaluation[]; audience: Audience }) {
  return (
    <div className="-mx-5 overflow-x-auto px-5 sm:mx-0 sm:px-0">
      <table className="w-full min-w-[34rem] text-left text-sm" data-testid="kpi-table">
        <thead className="text-xs text-muted uppercase">
          <tr>
            <th scope="col" className="py-2 pr-4 font-medium">KPI</th>
            <th scope="col" className="py-2 pr-4 font-medium">Actual</th>
            <th scope="col" className="py-2 pr-4 font-medium">Target</th>
            <th scope="col" className="py-2 pr-4 font-medium">Achievement</th>
            <th scope="col" className="py-2 font-medium">Status</th>
          </tr>
        </thead>
        <tbody className="divide-y divide-border">
          {evaluations.map((e) => (
            <tr key={e.metric.key} data-testid="kpi-row">
              <th scope="row" className="py-2 pr-4 font-normal">
                {e.metric.name}
                {e.metric.direction === "lower_is_better" ? <span className="block text-xs text-muted">Lower is better</span> : null}
              </th>
              <td className="py-2 pr-4 tabular-nums">{formatKpiValue(e.actual, e.metric.valueType)}</td>
              <td className="py-2 pr-4 tabular-nums">{e.target === null ? <span className="text-muted">No target</span> : formatKpiValue(e.target, e.metric.valueType)}</td>
              <td className="py-2 pr-4">{e.classification === "insufficient_data" ? <span className="text-xs text-muted">{describeInsufficientReasons(e.insufficientReasons)}</span> : <AchievementBar evaluation={e} />}</td>
              <td className="py-2"><ClassificationBadge classification={e.classification} audience={audience} /></td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

/** Coaching priorities (at most 3) with the engine's factual explanation. */
export function PriorityList({ priorities, audience }: { priorities: CoachingPriority[]; audience: Audience }) {
  if (priorities.length === 0) {
    return (
      <p className="text-sm text-muted">
        {audience === "employee"
          ? "Nothing stands out for this period: none of your KPIs is far enough below target to suggest a focus."
          : "No coaching priority for this period: no KPI is far enough below target (or there isn't enough data)."}
      </p>
    );
  }
  return (
    <ol className="flex flex-col gap-3" data-testid="priority-list">
      {priorities.map((p) => (
        <li key={p.metric.key} className="rounded-lg border border-border bg-surface-raised p-3" data-testid="priority">
          <p className="text-sm font-semibold">{p.rank}. {p.metric.name}</p>
          <p className="mt-1 text-sm text-muted">{p.explanation}</p>
        </li>
      ))}
    </ol>
  );
}

/** KPIs at or above target, highest first. */
export function StrengthList({ strengths, audience }: { strengths: KpiEvaluation[]; audience: Audience }) {
  if (strengths.length === 0) {
    return <p className="text-sm text-muted">{audience === "employee" ? "No KPI reached its target in this period yet." : "No KPI at or above target in this period."}</p>;
  }
  return (
    <ul className="flex flex-col gap-2" data-testid="strength-list">
      {strengths.map((e) => (
        <li key={e.metric.key} className="flex flex-wrap items-center justify-between gap-2 text-sm">
          <span>{e.metric.name}</span>
          <span className="text-muted tabular-nums">{formatKpiValue(e.actual, e.metric.valueType)} of {formatKpiValue(e.target, e.metric.valueType)} · {formatAchievement(e).text}</span>
        </li>
      ))}
    </ul>
  );
}

/**
 * D6. Six periods, oldest first. A period with no results stays in the table
 * and says so, so the history never looks more continuous than it is.
 */
export function HistoryTable({ history, audience }: { history: History; audience: Audience }) {
  return (
    <div className="-mx-5 overflow-x-auto px-5 sm:mx-0 sm:px-0">
      <table className="w-full min-w-[40rem] text-left text-sm" data-testid="history-table">
        <caption className="sr-only">Results for the last {history.slots.length} periods, oldest first</caption>
        <thead className="text-xs text-muted">
          <tr>
            <th scope="col" className="py-2 pr-3 font-medium uppercase">KPI</th>
            {history.slots.map((slot, i) => (
              <th key={periodKey(slot)} scope="col" className="py-2 pr-3 align-bottom font-medium" data-testid="history-period">
                {periodLabel(slot)}
                {!history.slotHasResults[i] ? <span className="block font-normal italic" data-testid="history-missing">No results</span> : null}
              </th>
            ))}
          </tr>
        </thead>
        <tbody className="divide-y divide-border">
          {history.rows.map((row) => (
            <tr key={row.metric.key}>
              <th scope="row" className="py-2 pr-3 font-normal">
                {row.metric.name}
                {row.disabled ? <span className="block text-xs text-muted">Disabled KPI</span> : null}
              </th>
              {row.cells.map((cell, i) => (
                <td key={periodKey(history.slots[i])} className={`py-2 pr-3 align-top ${history.slotHasResults[i] ? "" : "bg-surface-raised/50"}`}>
                  {cell ? (
                    <>
                      <span className="block tabular-nums">{formatKpiValue(cell.evaluation.actual, row.metric.valueType)}</span>
                      <span className="block text-xs text-muted">
                        {row.disabled ? "Not analysed" : classificationLabel(cell.evaluation.classification, audience)}
                      </span>
                    </>
                  ) : (
                    <span className="text-muted" aria-label="No result">—</span>
                  )}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

type Option = { value: string; label: string };

/** Period (and optionally store and market) picker: a plain GET form. */
export function DashboardFilters({
  periods,
  period,
  stores,
  storeId,
  markets,
  marketId,
}: {
  periods: Period[];
  period: Period | null;
  stores?: Option[];
  storeId?: string | null;
  markets?: Option[];
  marketId?: string | null;
}) {
  const selectClass = "w-full rounded-lg border border-border bg-surface-raised px-3 py-2 text-sm";
  return (
    <form method="get" className="flex flex-col gap-3 sm:flex-row sm:flex-wrap sm:items-end" aria-label="Dashboard filters">
      <label className="flex min-w-0 flex-1 flex-col gap-1.5 text-sm font-medium">
        Reporting period
        <select name="period" defaultValue={period ? periodKey(period) : ""} className={selectClass} disabled={periods.length === 0}>
          {periods.map((p) => <option key={periodKey(p)} value={periodKey(p)}>{periodLabel(p)} ({p.start} to {p.end})</option>)}
        </select>
      </label>
      {stores ? (
        <label className="flex min-w-0 flex-1 flex-col gap-1.5 text-sm font-medium">
          Store
          <select name="store" defaultValue={storeId ?? ""} className={selectClass}>
            <option value="">All your stores</option>
            {stores.map((s) => <option key={s.value} value={s.value}>{s.label}</option>)}
          </select>
        </label>
      ) : null}
      {markets ? (
        <label className="flex min-w-0 flex-1 flex-col gap-1.5 text-sm font-medium">
          Market
          <select name="market" defaultValue={marketId ?? ""} className={selectClass}>
            <option value="">All markets</option>
            {markets.map((m) => <option key={m.value} value={m.value}>{m.label}</option>)}
          </select>
        </label>
      ) : null}
      <button type="submit" className="rounded-lg border border-border bg-surface-raised px-4 py-2 text-sm font-semibold hover:border-muted">Show</button>
    </form>
  );
}
