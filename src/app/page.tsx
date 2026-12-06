export default function HomePage() {
  return (
    <main className="mx-auto flex w-full max-w-3xl flex-1 flex-col justify-center gap-6 px-4 py-16 sm:px-6">
      <p className="text-sm font-medium tracking-widest text-accent uppercase">UPLEVEL</p>
      <h1 className="text-4xl font-semibold tracking-tight text-balance sm:text-5xl">
        Turn performance gaps into progress.
      </h1>
      <p className="max-w-xl text-lg text-muted">
        AI-powered sales performance and coaching for wireless retail teams.
      </p>
      <div className="rounded-xl border border-border bg-surface p-4 text-sm text-muted">
        Development build. Sign-in and dashboards arrive in Milestone 2.
      </div>
    </main>
  );
}
