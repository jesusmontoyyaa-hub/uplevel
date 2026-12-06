import { dateInTimeZone } from "@/lib/settings/business";

/** Time helpers for server queries (kept out of components so renders stay pure). */
export function isoNow(): string {
  return new Date().toISOString();
}

export function isoDaysAgo(days: number): string {
  return new Date(Date.now() - days * 24 * 60 * 60 * 1000).toISOString();
}

/** Today's date (YYYY-MM-DD) in a business's time zone. */
export function todayInTimeZone(timeZone: string): string {
  return dateInTimeZone(new Date(), timeZone);
}
