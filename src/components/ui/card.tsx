import type { ReactNode } from "react";

export function Card({ title, description, children }: { title?: string; description?: ReactNode; children: ReactNode }) {
  return (
    <section className="rounded-xl border border-border bg-surface p-5 sm:p-6">
      {title ? <h2 className="text-lg font-semibold">{title}</h2> : null}
      {description ? <div className="mt-1 text-sm text-muted">{description}</div> : null}
      <div className={title || description ? "mt-4" : undefined}>{children}</div>
    </section>
  );
}
