import { databaseErrorMessage } from "@/lib/auth/errors";

/**
 * Friendly messages for the configuration rules the database enforces
 * (migration 0009). `context` picks the wording for errors whose meaning
 * depends on what was being changed.
 */
export function configErrorMessage(
  error: { code?: string; message?: string } | null | undefined,
  context: "business" | "market" | "store" | "kpi" | "kpi_delete" | "goal" = "business",
): string {
  switch (error?.code) {
    case "UPK01":
      return "This KPI already has goals or results, so its value type and direction can't change. Create a new KPI instead and disable this one.";
    case "UPG01":
      return "This goal has already started, so its target can't be edited in place. Change the target from a date instead; past targets are kept.";
    case "UPG02":
      return error.message && error.message.length < 200 ? `${error.message}.` : "Past goal history can't be changed.";
    case "UPG03":
      return error.message && error.message.length < 200 ? `${error.message}.` : "Choose a start date of today or later.";
    case "23503":
      if (context === "kpi_delete") return "This KPI has goals or results, so it can't be deleted. Disable it instead.";
      if (context === "store") return "That market doesn't belong to this business.";
      return "That refers to something that no longer exists.";
    case "23505":
      if (context === "market") return "A market with that name or code already exists.";
      if (context === "kpi") return "A KPI with that key already exists.";
      return databaseErrorMessage(error);
    case "23P01":
      return "Another goal for this KPI and the same store, employee or business already covers some of those dates.";
    default:
      return databaseErrorMessage(error);
  }
}
