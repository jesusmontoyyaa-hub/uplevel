import type { FormState } from "@/lib/forms";

export function FormAlert({ state }: { state: FormState }) {
  if (state.status === "idle" || !state.message) return null;
  const isError = state.status === "error";
  return (
    <div
      role={isError ? "alert" : "status"}
      className={`rounded-lg border px-3 py-2 text-sm ${
        isError ? "border-critical/50 bg-critical/10 text-critical" : "border-accent/50 bg-accent/10 text-accent"
      }`}
    >
      {state.message}
    </div>
  );
}

export function Notice({ tone = "info", children }: { tone?: "info" | "success" | "error"; children: React.ReactNode }) {
  const styles = {
    info: "border-border bg-surface-raised text-muted",
    success: "border-accent/50 bg-accent/10 text-accent",
    error: "border-critical/50 bg-critical/10 text-critical",
  }[tone];
  return (
    <div role={tone === "error" ? "alert" : "status"} className={`rounded-lg border px-3 py-2 text-sm ${styles}`}>
      {children}
    </div>
  );
}
