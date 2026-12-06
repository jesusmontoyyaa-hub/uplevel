import type { Metadata } from "next";
import { Card } from "@/components/ui/card";
import { PageTitle } from "@/components/org/app-header";
import { BusinessSettingsForm } from "@/components/settings/forms";
import { requireManagerPortal } from "@/lib/auth/dal";
import { isOrgAdmin } from "@/lib/auth/roles";
import { businessTypeLabel, COMMON_TIME_ZONES, CURRENCIES } from "@/lib/settings/business";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import { updateBusinessSettingsAction } from "@/server/actions/settings";

export const metadata: Metadata = { title: "Business settings" };

type OrgRow = {
  name: string;
  legal_name: string | null;
  business_type: string | null;
  timezone: string;
  currency_code: string;
  at_target_threshold_pct: number;
  on_track_threshold_pct: number;
};

export default async function BusinessSettingsPage({ params }: PageProps<"/[orgSlug]/manage/settings">) {
  const { orgSlug } = await params;
  const membership = await requireManagerPortal(orgSlug);
  const admin = isOrgAdmin(membership.role);
  const supabase = await createSupabaseServerClient();
  const { data: org } = await supabase
    .from("organizations")
    .select("name, legal_name, business_type, timezone, currency_code, at_target_threshold_pct, on_track_threshold_pct")
    .eq("id", membership.organization.id)
    .single<OrgRow>();
  if (!org) throw new Error("Could not load business settings");

  const timeZones = COMMON_TIME_ZONES.includes(org.timezone as (typeof COMMON_TIME_ZONES)[number])
    ? [...COMMON_TIME_ZONES]
    : [org.timezone, ...COMMON_TIME_ZONES];
  const currency = CURRENCIES.find((c) => c.code === org.currency_code)?.label ?? org.currency_code;

  return (
    <>
      <PageTitle
        title="Business settings"
        description={admin ? "Your business's details. Changes are recorded in the audit log." : "Your business's details. Only owners and administrators can change them."}
      />
      <div className="grid gap-6 lg:grid-cols-[1fr_340px]">
        <Card title="Business information">
          {admin ? (
            <BusinessSettingsForm
              action={updateBusinessSettingsAction.bind(null, orgSlug)}
              initial={{
                name: org.name,
                legalName: org.legal_name ?? "",
                businessType: org.business_type ?? "",
                timezone: org.timezone,
                currencyCode: org.currency_code,
              }}
              timeZones={timeZones}
            />
          ) : (
            <dl className="grid gap-3 text-sm sm:grid-cols-[180px_1fr]" data-testid="business-info">
              <dt className="text-muted">Display name</dt><dd>{org.name}</dd>
              <dt className="text-muted">Legal name</dt><dd>{org.legal_name ?? "Not set"}</dd>
              <dt className="text-muted">Business type</dt><dd>{businessTypeLabel(org.business_type)}</dd>
              <dt className="text-muted">Time zone</dt><dd>{org.timezone.replaceAll("_", " ")}</dd>
              <dt className="text-muted">Currency</dt><dd>{currency}</dd>
            </dl>
          )}
        </Card>
        <Card title="Performance thresholds" description="How results are classified for every KPI without its own thresholds.">
          <ul className="flex flex-col gap-2 text-sm">
            <li><span className="font-medium">At/Above Target:</span> {Number(org.at_target_threshold_pct)}% of target or more</li>
            <li><span className="font-medium">On Track:</span> {Number(org.on_track_threshold_pct)}% of target or more</li>
            <li><span className="font-medium">Needs Attention:</span> below {Number(org.on_track_threshold_pct)}% of target</li>
          </ul>
        </Card>
      </div>
    </>
  );
}
