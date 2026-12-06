import Link from "next/link";
import { ROLE_LABELS, isManagerPortalRole } from "@/lib/auth/roles";
import type { Membership } from "@/lib/auth/dal";
import { logoutAction } from "@/server/actions/auth";

/**
 * Header for pages inside a business: business switcher, navigation for the
 * member's role, and sign out. The switcher works without JavaScript.
 */
export function AppHeader({
  current,
  memberships,
  userName,
}: {
  current: Membership;
  memberships: Membership[];
  userName: string;
}) {
  const slug = current.organization.slug;
  const managerNav = [
    { href: `/${slug}/manage`, label: "Overview" },
    { href: `/${slug}/manage/team`, label: "Team" },
    { href: `/${slug}/manage/employees`, label: "Employees" },
    { href: `/${slug}/manage/stores`, label: "Stores" },
    { href: `/${slug}/manage/goals`, label: "Goals" },
    { href: `/${slug}/manage/uploads`, label: "Uploads" },
    { href: `/${slug}/manage/settings`, label: "Settings" },
  ];
  const employeeNav = [{ href: `/${slug}/me`, label: "My dashboard" }];
  const nav = isManagerPortalRole(current.role) ? [...managerNav, { href: `/${slug}/me`, label: "My dashboard" }] : employeeNav;

  return (
    <header className="border-b border-border bg-surface">
      <div className="mx-auto flex w-full max-w-6xl flex-wrap items-center gap-x-6 gap-y-3 px-4 py-3 sm:px-6">
        <Link href="/organizations" className="text-sm font-semibold tracking-widest text-accent uppercase">
          UPLEVEL
        </Link>

        <details className="relative" data-testid="org-switcher">
          <summary className="cursor-pointer list-none rounded-lg border border-border bg-surface-raised px-3 py-1.5 text-sm">
            <span className="font-medium">{current.organization.name}</span>
            <span className="ml-2 text-muted">{ROLE_LABELS[current.role]}</span>
            <span aria-hidden className="ml-2 text-muted">▾</span>
          </summary>
          <div className="absolute left-0 z-10 mt-2 w-72 rounded-lg border border-border bg-surface-raised p-2 shadow-xl">
            <p className="px-2 pb-1 text-xs text-muted">Switch business</p>
            <ul>
              {memberships.map((m) => (
                <li key={m.memberId}>
                  <Link
                    href={`/${m.organization.slug}`}
                    aria-current={m.organization.slug === slug ? "page" : undefined}
                    className="flex items-center justify-between rounded-md px-2 py-1.5 text-sm hover:bg-surface aria-[current=page]:text-accent"
                  >
                    <span>{m.organization.name}</span>
                    <span className="text-xs text-muted">{ROLE_LABELS[m.role]}</span>
                  </Link>
                </li>
              ))}
            </ul>
            <Link href="/onboarding" className="mt-1 block rounded-md px-2 py-1.5 text-sm text-muted hover:bg-surface">
              + Create another business
            </Link>
          </div>
        </details>

        {/* Wide screens: links in a row. */}
        <nav aria-label="Main" className="hidden flex-1 flex-wrap gap-4 text-sm md:flex">
          {nav.map((item) => (
            <Link key={item.href} href={item.href} className="text-muted hover:text-foreground">
              {item.label}
            </Link>
          ))}
        </nav>

        {/* Phones and small tablets: a menu button. <details> needs no JavaScript. */}
        <details className="relative ml-auto md:hidden" data-testid="mobile-menu">
          <summary className="cursor-pointer list-none rounded-lg border border-border bg-surface-raised px-3 py-1.5 text-sm">
            Menu <span aria-hidden className="text-muted">☰</span>
          </summary>
          <nav aria-label="Main" className="absolute right-0 z-10 mt-2 w-56 rounded-lg border border-border bg-surface-raised p-2 shadow-xl">
            <ul>
              {nav.map((item) => (
                <li key={item.href}>
                  <Link href={item.href} className="block rounded-md px-3 py-2 text-sm hover:bg-surface">
                    {item.label}
                  </Link>
                </li>
              ))}
            </ul>
          </nav>
        </details>

        <div className="flex items-center gap-3 text-sm">
          <Link href="/account" className="text-muted hover:text-foreground">
            {userName || "Account"}
          </Link>
          <form action={logoutAction}>
            <button type="submit" className="text-muted hover:text-foreground">
              Sign out
            </button>
          </form>
        </div>
      </div>
    </header>
  );
}

export function PageTitle({ title, description }: { title: string; description?: string }) {
  return (
    <div className="flex flex-col gap-1">
      <h1 className="text-2xl font-semibold tracking-tight">{title}</h1>
      {description ? <p className="text-sm text-muted">{description}</p> : null}
    </div>
  );
}

export function StatTile({ label, value, hint }: { label: string; value: string | number; hint?: string }) {
  return (
    <div className="rounded-xl border border-border bg-surface p-4" data-testid="stat-tile">
      <p className="text-xs tracking-wide text-muted uppercase">{label}</p>
      <p className="mt-1 text-2xl font-semibold tabular-nums" data-testid="stat-value">{value}</p>
      {hint ? <p className="mt-1 text-xs text-muted">{hint}</p> : null}
    </div>
  );
}
