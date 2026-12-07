import { Card } from "@/components/ui/card";
import { periodLabel } from "@/lib/dashboard";
import type { StoreSection } from "@/server/dashboard/views";
import { HistoryTable, KpiTable, PriorityList, StatusBadge, StrengthList } from "./parts";

/**
 * One person's results for a period, one block per store (D4): each store's
 * results are analysed on their own. Wording follows the audience.
 */
export function PersonSections({ sections, audience, showStoreHeading }: { sections: StoreSection[]; audience: "manager" | "employee"; showStoreHeading: boolean }) {
  const you = audience === "employee";
  return (
    <>
      {sections.map((section) => {
        const { analysis } = section.analysis;
        return (
          <div key={section.storeId} className="flex flex-col gap-4" data-testid="store-section">
            {showStoreHeading ? (
              <h2 className="text-lg font-semibold">
                {section.storeName}
                <span className="ml-2 text-sm font-normal text-muted">results at this store, analysed on their own</span>
              </h2>
            ) : null}
            <Card
              title={you ? "My results" : "Results"}
              description={
                <span className="flex flex-wrap items-center gap-2">
                  {!you ? <StatusBadge status={section.analysis.status} /> : null}
                  <span>Based on {section.analysis.basis.evaluated} of {section.analysis.basis.total} KPIs with a result and a target.</span>
                </span>
              }
            >
              <KpiTable evaluations={analysis.evaluations} audience={audience} />
            </Card>
            <div className="grid gap-4 lg:grid-cols-2">
              <Card title={you ? "Your strengths" : "Strengths"} description="At or above target, highest first.">
                <StrengthList strengths={analysis.strengths} audience={audience} />
              </Card>
              <Card
                title={you ? "Where to practise next" : "Coaching priorities"}
                description={you ? "Up to three KPIs to focus on. They show where the gaps are, not why." : "Up to three, chosen by how far each KPI is below target. They show where the gaps are, not why."}
              >
                <PriorityList priorities={analysis.coachingPriorities} audience={audience} />
              </Card>
            </div>
            <Card
              title={you ? "My progress" : "History"}
              description={`The last ${section.history.slots.length} periods like ${periodLabel(section.history.slots.at(-1)!)}. Periods without results are shown, not skipped.`}
            >
              <HistoryTable history={section.history} audience={audience} />
            </Card>
          </div>
        );
      })}
    </>
  );
}
