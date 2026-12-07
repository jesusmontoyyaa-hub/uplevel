import { createHash } from "node:crypto";

/**
 * Limits on repeated attempts. Supabase Auth also has its own per-IP limits
 * (see supabase/config.toml); these add per-account and per-action limits.
 */
export const RATE_LIMITS = {
  // Failed logins for one email address: locks that address for 15 minutes.
  loginFailuresPerEmail: { max: 5, windowSeconds: 15 * 60 },
  // All login attempts from one IP address.
  loginAttemptsPerIp: { max: 30, windowSeconds: 15 * 60 },
  signupsPerIp: { max: 10, windowSeconds: 60 * 60 },
  signupsPerEmail: { max: 3, windowSeconds: 60 * 60 },
  passwordResetsPerEmail: { max: 3, windowSeconds: 60 * 60 },
  passwordResetsPerIp: { max: 10, windowSeconds: 60 * 60 },
  invitationsPerUser: { max: 20, windowSeconds: 60 * 60 },
  // Failed invitation acceptances (wrong account, expired link...) per user.
  inviteAcceptFailuresPerUser: { max: 10, windowSeconds: 60 * 60 },
  // Opening invitation links from one IP address (stops token guessing).
  invitePreviewsPerIp: { max: 60, windowSeconds: 15 * 60 },
  // Spreadsheet uploads per user (each is read and checked on the server).
  uploadsPerUser: { max: 30, windowSeconds: 60 * 60 },
} as const;

export type RateLimitRule = (typeof RATE_LIMITS)[keyof typeof RATE_LIMITS];

/**
 * Build a counter key. The identifying value (email, IP, user id) is hashed
 * so the database never stores raw email or IP addresses for this purpose.
 */
export function rateLimitKey(kind: string, value: string): string {
  const digest = createHash("sha256").update(value.trim().toLowerCase()).digest("hex");
  return `${kind}:${digest}`;
}

/**
 * The visitor's IP address, as reported by the hosting platform. Vercel sets
 * x-forwarded-for itself, so its first entry is the real client. Behind any
 * other proxy, make sure that proxy overwrites (not appends to) this header.
 */
export function clientIpFrom(headers: { get(name: string): string | null }): string {
  const forwarded = headers.get("x-forwarded-for");
  const first = forwarded?.split(",")[0]?.trim();
  if (first && first.length <= 64) return first;
  const realIp = headers.get("x-real-ip")?.trim();
  if (realIp && realIp.length <= 64) return realIp;
  return "unknown";
}
