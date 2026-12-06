import Link from "next/link";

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
      <div className="flex flex-wrap gap-3">
        <Link href="/register" className="rounded-lg bg-accent px-5 py-2.5 font-semibold text-background hover:bg-accent-strong">
          Register your business
        </Link>
        <Link href="/login" className="rounded-lg border border-border px-5 py-2.5 font-semibold hover:border-muted">
          Sign in
        </Link>
      </div>
      <p className="text-xs text-muted">Development build. All data is fictional.</p>
    </main>
  );
}
