import Link from "next/link";

/** Tabs for the settings section. Plain links, so they work without JavaScript. */
export default async function SettingsLayout({ children, params }: LayoutProps<"/[orgSlug]/manage/settings">) {
  const { orgSlug } = await params;
  const tabs = [
    { href: `/${orgSlug}/manage/settings`, label: "Business" },
    { href: `/${orgSlug}/manage/settings/markets`, label: "Markets" },
    { href: `/${orgSlug}/manage/settings/kpis`, label: "KPIs" },
    { href: `/${orgSlug}/manage/goals`, label: "Goals" },
  ];
  return (
    <>
      <nav aria-label="Settings" className="-mx-4 overflow-x-auto px-4 sm:mx-0 sm:px-0">
        <ul className="flex gap-2 text-sm">
          {tabs.map((t) => (
            <li key={t.href}>
              <Link href={t.href} className="block rounded-full border border-border px-3 py-1.5 whitespace-nowrap text-muted hover:text-foreground">
                {t.label}
              </Link>
            </li>
          ))}
        </ul>
      </nav>
      {children}
    </>
  );
}
