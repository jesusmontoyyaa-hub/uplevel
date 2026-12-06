import type { Metadata } from "next";
import { Card } from "@/components/ui/card";
import { PageTitle } from "@/components/org/app-header";
import { MarketCreateForm, MarketEditForm, StoreMarketForm } from "@/components/settings/forms";
import { requireManagerPortal } from "@/lib/auth/dal";
import { isOrgAdmin } from "@/lib/auth/roles";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import {
  createMarketAction,
  deleteMarketAction,
  setStoreMarketAction,
  updateMarketAction,
} from "@/server/actions/settings";

export const metadata: Metadata = { title: "Markets" };

type MarketRow = { id: string; name: string; code: string | null; archived_at: string | null };
type StoreRow = { id: string; name: string; store_code: string | null; market_id: string | null };

/**
 * Markets group stores (one level). Row Level Security decides what each
 * person sees: admins every market; managers only markets that contain a
 * store they manage.
 */
export default async function MarketsPage({ params }: PageProps<"/[orgSlug]/manage/settings/markets">) {
  const { orgSlug } = await params;
  const membership = await requireManagerPortal(orgSlug);
  const orgId = membership.organization.id;
  const admin = isOrgAdmin(membership.role);
  const supabase = await createSupabaseServerClient();
  const [markets, stores] = await Promise.all([
    supabase.from("markets").select("id, name, code, archived_at").eq("organization_id", orgId).order("name").returns<MarketRow[]>(),
    supabase.from("stores").select("id, name, store_code, market_id").eq("organization_id", orgId).is("archived_at", null).order("name").returns<StoreRow[]>(),
  ]);
  const marketRows = markets.data ?? [];
  const storeRows = stores.data ?? [];
  const active = marketRows.filter((m) => !m.archived_at);
  const archived = marketRows.filter((m) => m.archived_at);
  const storesIn = (marketId: string | null) => storeRows.filter((s) => s.market_id === marketId);
  const unassigned = storesIn(null);

  return (
    <>
      <PageTitle
        title="Markets"
        description={admin ? "Group your stores into markets for reporting. A store belongs to at most one market." : "The markets that contain your stores."}
      />
      <div className="grid gap-6 lg:grid-cols-[1fr_340px]">
        <div className="flex flex-col gap-6">
          {active.length === 0 ? (
            <Card><p className="text-sm text-muted">{admin ? "No markets yet. Markets are optional." : "None of your stores is in a market."}</p></Card>
          ) : null}
          {active.map((market) => (
            <Card key={market.id} title={market.name} description={market.code ? `Code ${market.code}` : undefined}>
              <div className="flex flex-col gap-4" data-testid="market">
                <StoreList stores={storesIn(market.id)} markets={active} admin={admin} orgSlug={orgSlug} />
                {admin ? (
                  <details>
                    <summary className="cursor-pointer text-sm text-muted">Edit market</summary>
                    <div className="mt-3">
                      <MarketEditForm
                        action={updateMarketAction.bind(null, orgSlug)}
                        deleteAction={deleteMarketAction.bind(null, orgSlug)}
                        market={{ id: market.id, name: market.name, code: market.code, archived: false, storeCount: storesIn(market.id).length }}
                      />
                    </div>
                  </details>
                ) : null}
              </div>
            </Card>
          ))}
          {admin ? (
            <Card title="Stores without a market">
              {unassigned.length === 0 ? <p className="text-sm text-muted">Every store is in a market.</p> : (
                <StoreList stores={unassigned} markets={active} admin orgSlug={orgSlug} />
              )}
            </Card>
          ) : null}
          {admin && archived.length > 0 ? (
            <Card title="Archived markets" description="Hidden from store assignment. Restore one to use it again.">
              <ul className="flex flex-col gap-4">
                {archived.map((m) => (
                  <li key={m.id}>
                    <p className="mb-2 text-sm font-medium">{m.name}</p>
                    <MarketEditForm
                      action={updateMarketAction.bind(null, orgSlug)}
                      deleteAction={deleteMarketAction.bind(null, orgSlug)}
                      market={{ id: m.id, name: m.name, code: m.code, archived: true, storeCount: storesIn(m.id).length }}
                    />
                  </li>
                ))}
              </ul>
            </Card>
          ) : null}
        </div>
        {admin ? (
          <Card title="Add a market">
            <MarketCreateForm action={createMarketAction.bind(null, orgSlug)} />
          </Card>
        ) : null}
      </div>
    </>
  );
}

function StoreList({ stores, markets, admin, orgSlug }: { stores: StoreRow[]; markets: MarketRow[]; admin: boolean; orgSlug: string }) {
  if (stores.length === 0) return <p className="text-sm text-muted">No stores in this market yet.</p>;
  return (
    <ul className="divide-y divide-border">
      {stores.map((store) => (
        <li key={store.id} className="flex flex-col gap-2 py-2 sm:flex-row sm:items-center sm:justify-between" data-testid="market-store">
          <span className="text-sm">
            {store.name}
            {store.store_code ? <span className="ml-2 text-xs text-muted">{store.store_code}</span> : null}
          </span>
          {admin ? (
            <StoreMarketForm
              action={setStoreMarketAction.bind(null, orgSlug)}
              storeId={store.id}
              storeName={store.name}
              marketId={store.market_id}
              markets={markets.map((m) => ({ id: m.id, name: m.name }))}
            />
          ) : null}
        </li>
      ))}
    </ul>
  );
}
