import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";
import { Card } from "@/components/ui/card";
import { Notice } from "@/components/ui/form-alert";
import { getMyMemberships, requireUser } from "@/lib/auth/dal";
import { homePathFor, ROLE_LABELS } from "@/lib/auth/roles";
import { logoutAction } from "@/server/actions/auth";

export const metadata: Metadata = { title: "Your businesses" };

export default async function OrganizationsPage({ searchParams }: PageProps<"/organizations">) {
  await requireUser("/organizations");
  const params = await searchParams;
  const memberships = await getMyMemberships();
  const passwordUpdated = params.notice === "password-updated";

  if (memberships.length === 0) redirect("/onboarding");
  if (memberships.length === 1 && !passwordUpdated) {
    const only = memberships[0];
    redirect(homePathFor(only.organization.slug, only.role));
  }

  return (
    <main className="mx-auto flex w-full max-w-lg flex-1 flex-col justify-center gap-6 px-4 py-12">
      <p className="text-sm font-medium tracking-widest text-accent uppercase">UPLEVEL</p>
      {passwordUpdated ? <Notice tone="success">Your password has been updated.</Notice> : null}
      <Card title="Choose a business" description="You belong to more than one business. Each one's data is kept completely separate.">
        <ul className="flex flex-col gap-2">
          {memberships.map((m) => (
            <li key={m.memberId}>
              <Link
                href={homePathFor(m.organization.slug, m.role)}
                className="flex items-center justify-between rounded-lg border border-border bg-surface-raised px-4 py-3 hover:border-accent"
              >
                <span className="font-medium">{m.organization.name}</span>
                <span className="text-sm text-muted">{ROLE_LABELS[m.role]}</span>
              </Link>
            </li>
          ))}
        </ul>
        <div className="mt-4 flex items-center justify-between text-sm">
          <Link href="/onboarding" className="text-accent hover:underline">+ Create another business</Link>
          <form action={logoutAction}><button className="text-muted hover:text-foreground" type="submit">Sign out</button></form>
        </div>
      </Card>
    </main>
  );
}
