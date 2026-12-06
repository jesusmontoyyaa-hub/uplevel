import "server-only";
import { createHash, timingSafeEqual } from "node:crypto";

/**
 * Background jobs (such as deleting expired upload files) are started by a
 * scheduler, not a person, so they can't use a sign-in session. Instead the
 * scheduler sends a long random secret: `Authorization: Bearer <JOBS_SECRET>`.
 *
 * - With no JOBS_SECRET configured, jobs cannot be started over the web at all.
 * - The comparison takes the same time whether or not the secret is close,
 *   so it can't be guessed character by character.
 */
export function isAuthorizedJobRequest(authorization: string | null, secret: string | undefined): boolean {
  if (!secret || !authorization) return false;
  const match = /^Bearer (.+)$/.exec(authorization);
  if (!match) return false;
  const given = createHash("sha256").update(match[1]).digest();
  const expected = createHash("sha256").update(secret).digest();
  return timingSafeEqual(given, expected);
}
