import "server-only";
import { createSupabaseAdminClient } from "@/lib/supabase/admin";
import { rateLimitKey, type RateLimitRule } from "./rate-limit-rules";

export type RateLimitResult = { allowed: boolean; retryAfterSeconds: number };

/**
 * Count an attempt (cost 1) or just check the current count (cost 0).
 *
 * Fails CLOSED: if the counter cannot be reached, the attempt is refused
 * rather than allowed without limits.
 */
export async function consumeRateLimit(
  kind: string,
  value: string,
  rule: RateLimitRule,
  cost: 0 | 1 = 1,
): Promise<RateLimitResult> {
  try {
    const admin = createSupabaseAdminClient();
    const { data, error } = await admin.rpc("consume_rate_limit", {
      p_key: rateLimitKey(kind, value),
      p_max: rule.max,
      p_window_seconds: rule.windowSeconds,
      p_cost: cost,
    });
    if (error || !Array.isArray(data) || data.length === 0) {
      console.error("rate limit check failed", error?.code);
      return { allowed: false, retryAfterSeconds: 60 };
    }
    const row = data[0] as { allowed: boolean; retry_after_seconds: number };
    return { allowed: row.allowed, retryAfterSeconds: row.retry_after_seconds };
  } catch (err) {
    console.error("rate limit check failed", err instanceof Error ? err.name : "unknown");
    return { allowed: false, retryAfterSeconds: 60 };
  }
}
