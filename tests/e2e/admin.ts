import { createClient } from "@supabase/supabase-js";

/**
 * Test-only access to the LOCAL Supabase started in CI, used to insert
 * fictional performance results (the import screens arrive in Milestone 3).
 * Never point these variables at a hosted project.
 */
export function localAdminClient() {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const key = process.env.SUPABASE_SECRET_KEY;
  if (!url || !key) throw new Error("NEXT_PUBLIC_SUPABASE_URL and SUPABASE_SECRET_KEY are required");
  if (!/^http:\/\/(127\.0\.0\.1|localhost)(:\d+)?$/.test(url)) {
    throw new Error("Refusing to write test data to a non-local Supabase");
  }
  return createClient(url, key, { auth: { persistSession: false, autoRefreshToken: false } });
}
