/**
 * Business information choices (Milestone 4). Carrier-agnostic: nothing here
 * assumes a particular carrier, brand or market.
 */

export const BUSINESS_TYPES = [
  { value: "carrier_corporate_store", label: "Carrier corporate store" },
  { value: "authorized_dealer", label: "Authorized dealer" },
  { value: "independent_retailer", label: "Independent retailer" },
  { value: "multi_carrier_retailer", label: "Multi-carrier retailer" },
  { value: "other", label: "Other" },
] as const;

export type BusinessType = (typeof BUSINESS_TYPES)[number]["value"];

export function businessTypeLabel(value: string | null | undefined): string {
  return BUSINESS_TYPES.find((t) => t.value === value)?.label ?? "Not set";
}

/** Shown first in the time zone list. Any valid IANA name is accepted. */
export const COMMON_TIME_ZONES = [
  "America/New_York",
  "America/Chicago",
  "America/Denver",
  "America/Phoenix",
  "America/Los_Angeles",
  "America/Anchorage",
  "Pacific/Honolulu",
  "America/Puerto_Rico",
  "America/Toronto",
  "America/Vancouver",
  "America/Mexico_City",
  "UTC",
] as const;

/** Currencies offered in the settings form (ISO 4217). */
export const CURRENCIES = [
  { code: "USD", label: "US dollar (USD)" },
  { code: "CAD", label: "Canadian dollar (CAD)" },
  { code: "MXN", label: "Mexican peso (MXN)" },
  { code: "EUR", label: "Euro (EUR)" },
  { code: "GBP", label: "British pound (GBP)" },
  { code: "AUD", label: "Australian dollar (AUD)" },
] as const;

/** True when the runtime knows this IANA time zone name. */
export function isValidTimeZone(name: string): boolean {
  if (typeof name !== "string" || name.trim() === "" || name.length > 64) return false;
  try {
    new Intl.DateTimeFormat("en-US", { timeZone: name });
    return true;
  } catch {
    return false;
  }
}

/**
 * The calendar date (YYYY-MM-DD) at instant `now` in a time zone. Pure: the
 * caller passes the instant.
 */
export function dateInTimeZone(now: Date, timeZone: string): string {
  const parts = new Intl.DateTimeFormat("en-CA", { timeZone, year: "numeric", month: "2-digit", day: "2-digit" }).formatToParts(now);
  const get = (type: string) => parts.find((p) => p.type === type)?.value ?? "";
  return `${get("year")}-${get("month")}-${get("day")}`;
}
