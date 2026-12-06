import "server-only";
import { createClient } from "@supabase/supabase-js";
import { getServerEnv } from "@/lib/env/server";

/**
 * DANGER: this client uses the SECRET key and BYPASSES Row Level Security.
 *
 * Only use it for narrow, server-side jobs that cannot run as a user, such as
 * deleting expired upload files. Always check the caller's permissions in code
 * BEFORE using it. Never return its results to the browser unfiltered.
 */
export function createSupabaseAdminClient() {
  const env = getServerEnv();
  return createClient(env.NEXT_PUBLIC_SUPABASE_URL, env.SUPABASE_SECRET_KEY, {
    auth: { persistSession: false, autoRefreshToken: false },
  });
}
