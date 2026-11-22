import type { Metadata } from "next";
import Link from "next/link";
import { Card } from "@/components/ui/card";
import { AccountForm } from "@/components/org/forms";
import { getMyMemberships, requireUser } from "@/lib/auth/dal";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import { ROLE_LABELS } from "@/lib/auth/roles";

export const metadata: Metadata = { title: "Your account" };

export default async function AccountPage() {
  const user = await requireUser("/account");
  const supabase = await createSupabaseServerClient();
  const { data: profile } = await supabase.from("profiles").select("full_name").eq("id", user.id).maybeSingle();
  const memberships = await getMyMemberships();
  return (
    <main className="mx-auto flex w-full max-w-lg flex-1 flex-col gap-6 px-4 py-12">
      <Link href="/organizations" className="text-sm font-medium tracking-widest text-accent uppercase">UPLEVEL</Link>
      <Card title="Your account" description={user.email}>
        <AccountForm fullName={profile?.full_name ?? user.fullName} />
      </Card>
      <Card title="Your businesses" description="Your role in each business is set by its owners and administrators. Nobody can change their own role.">
        <ul className="flex flex-col gap-1 text-sm">
          {memberships.map((m) => (
            <li key={m.memberId} className="flex justify-between">
              <Link href={`/${m.organization.slug}`} className="hover:text-accent">{m.organization.name}</Link>
              <span className="text-muted">{ROLE_LABELS[m.role]}</span>
            </li>
          ))}
        </ul>
      </Card>
      <Link href="/forgot-password" className="text-sm text-muted hover:text-foreground">Change password</Link>
    </main>
  );
}
