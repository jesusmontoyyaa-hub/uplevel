import Link from "next/link";
import { StatTile } from "@/components/org/app-header";
import { Card } from "@/components/ui/card";
import { Notice } from "@/components/ui/form-alert";
import { formatAchievement, type Classification } from "@/lib/kpi";
import { periodKey, periodLabel } from "@/lib/dashboard";
import type { TeamDashboard } from "@/server/dashboard/views";
import { DashboardFilters, StatusBadge } from "./parts";

const COLUMNS: { key: Classification; label: string }[] = [
  { key: "at_or_above_target", label: "At/Above Target" },
  { key: "on_track", label: "On Track" },
  { key: "needs_attention", label: "Needs Attention" },
  { key: "insufficient_data", label: "Not enough data" },
];

/** The manager overview's team performance section (Milestone 6). */
export function TeamSection({ view, orgSlug }: { view: TeamDashboard; orgSlug: string }) {
  if (view.state === "settings_error") return <Notice tone="error">{view.message}</Notice>;
  const { period, rows, summary } = view;
  const profile = (employeeId: string) => `/${orgSlug}/manage/employees/${employeeId}${period ? `?period=${periodKey(period)}` : ""}`;
  const twoStores = new Set(rows.filter((r, i) => rows.findIndex((x) => x.employeeId === r.employeeId) !== i).map((r) => r.employeeId)).size;

  return (
    <section className="flex flex-col gap-4" aria-labelledby="team-performance">
      <div className="flex flex-col gap-1">
        <h2 id="team-performance" className="text-xl font-semibold tracking-tight">Team performance</h2>
        <p className="text-sm text-muted">
          {period ? `${periodLabel(period)} (${period.start} to ${period.end}). Targets are the ones saved with each result when it was imported.` : "Results appear here after a sales report is imported."}
        </p>
      </div>

      <Card>
        <DashboardFilters
          periods={view.periods}
          period={period}
          stores={view.stores.length > 1 ? view.stores.map((s) => ({ value: s.id, label: s.name })) : undefined}
          storeId={view.filters.storeId}
          markets={view.filters.showMarketFilter ? view.markets.map((m) => ({ value: m.id, label: m.name })) : undefined}
          marketId={view.filters.marketId}
        />
      </Card>

      {!period ? (
        <Card>
          <p className="text-sm text-muted">
            No results yet for these stores. <Link href={`/${orgSlug}/manage/uploads/new`} className="text-accent underline">Upload a sales report</Link> to see your team&apos;s performance.
          </p>
        </Card>
      ) : view.activeKpis === 0 ? (
        <Notice>No KPI is enabled, so there is nothing to analyse. An owner or admin can enable KPIs in Settings.</Notice>
      ) : (
        <>
          <div className="grid grid-cols-2 gap-3 md:grid-cols-5" data-testid="team-summary">
            <StatTile label="Analysed" value={summary.analysed} hint={twoStores ? `${twoStores} counted twice (two stores)` : "With results this period"} />
            <StatTile label="At/Above Target" value={summary.byStatus.at_or_above_target} />
            <StatTile label="On Track" value={summary.byStatus.on_track} />
            <StatTile label="Needs Attention" value={summary.byStatus.needs_attention} />
            <StatTile label="Not enough data" value={summary.byStatus.not_enough_data} />
          </div>
          <p className="text-xs text-muted">
            An employee&apos;s status comes only from enabled KPIs with a result and a saved target: Needs Attention if any of
            those KPIs needs attention, otherwise On Track if any is on track, otherwise At/Above Target. KPIs without a result or
            target count in &ldquo;x of y KPIs&rdquo; but don&apos;t decide the status. It is not a score, and people are never ranked.
          </p>

          <Card title="Results by KPI" description="How many people are in each status, for each enabled KPI.">
            <div className="-mx-5 overflow-x-auto px-5 sm:mx-0 sm:px-0">
              <table className="w-full min-w-[32rem] text-left text-sm" data-testid="kpi-breakdown">
                <thead className="text-xs text-muted uppercase">
                  <tr>
                    <th scope="col" className="py-2 pr-4 font-medium">KPI</th>
                    {COLUMNS.map((c) => <th key={c.key} scope="col" className="py-2 pr-4 font-medium">{c.label}</th>)}
                  </tr>
                </thead>
                <tbody className="divide-y divide-border">
                  {view.breakdown.map((b) => (
                    <tr key={b.metric.key}>
                      <th scope="row" className="py-2 pr-4 font-normal">{b.metric.name}</th>
                      {COLUMNS.map((c) => <td key={c.key} className="py-2 pr-4 tabular-nums">{b.counts[c.key]}</td>)}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </Card>

          <Card title="Team" description="Sorted by name. An employee with results at two stores is listed once per store.">
            <div className="-mx-5 overflow-x-auto px-5 sm:mx-0 sm:px-0">
              <table className="w-full min-w-[40rem] text-left text-sm" data-testid="team-table">
                <thead className="text-xs text-muted uppercase">
                  <tr>
                    <th scope="col" className="py-2 pr-4 font-medium">Employee</th>
                    <th scope="col" className="py-2 pr-4 font-medium">Store</th>
                    <th scope="col" className="py-2 pr-4 font-medium">Status</th>
                    {view.breakdown.map((b) => <th key={b.metric.key} scope="col" className="py-2 pr-4 font-medium">{b.metric.name}</th>)}
                    <th scope="col" className="py-2 font-medium">First priority</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-border">
                  {rows.map((row) => (
                    <tr key={`${row.employeeId}-${row.storeId}`} data-testid="team-row">
                      <th scope="row" className="py-2 pr-4 font-normal">
                        {row.onRoster ? <Link href={profile(row.employeeId)} className="hover:text-accent underline-offset-2 hover:underline">{row.employeeName}</Link> : <span className="text-muted">{row.employeeName}</span>}
                      </th>
                      <td className="py-2 pr-4 text-muted">{row.storeName}</td>
                      <td className="py-2 pr-4">
                        <StatusBadge status={row.status} />
                        <span className="mt-0.5 block text-xs text-muted">{row.basis.evaluated} of {row.basis.total} KPIs</span>
                      </td>
                      {row.analysis.evaluations.map((e) => (
                        <td key={e.metric.key} className="py-2 pr-4 tabular-nums">
                          {e.classification === "insufficient_data" ? <span className="text-muted">—</span> : formatAchievement(e).text}
                        </td>
                      ))}
                      <td className="py-2">{row.analysis.biggestOpportunity?.metric.name ?? <span className="text-muted">None</span>}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </Card>

          {view.withoutResults.length > 0 ? (
            <Card title="No results this period" description="Employees on your roster with no result for an enabled KPI in this period.">
              <ul className="flex flex-wrap gap-2 text-sm" data-testid="without-results">
                {view.withoutResults.map((e) => (
                  <li key={e.id}><Link href={`/${orgSlug}/manage/employees/${e.id}`} className="rounded-full border border-border px-3 py-1 hover:border-muted">{e.fullName}</Link></li>
                ))}
              </ul>
            </Card>
          ) : null}
        </>
      )}
    </section>
  );
}
