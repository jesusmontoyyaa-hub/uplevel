import { createClient, type SupabaseClient } from "@supabase/supabase-js";

/** Helpers for tests against a real local Supabase. Fictional data only. */

function env(name: string): string {
  const value = process.env[name];
  if (!value) throw new Error(`${name} is required for integration tests (see .github/workflows/ci.yml)`);
  return value;
}

export const SUPABASE_URL = () => env("NEXT_PUBLIC_SUPABASE_URL");
const PUBLISHABLE_KEY = () => env("NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY");
const SECRET_KEY = () => env("SUPABASE_SECRET_KEY");

const options = { auth: { persistSession: false, autoRefreshToken: false } };

export function adminClient(): SupabaseClient {
  return createClient(SUPABASE_URL(), SECRET_KEY(), options);
}

export function anonClient(): SupabaseClient {
  return createClient(SUPABASE_URL(), PUBLISHABLE_KEY(), options);
}

export const RUN = `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
export const PASSWORD = "Fictional-pass-2026";

export function testEmail(name: string): string {
  return `it-${RUN}-${name}@example.com`;
}

export type TestUser = { id: string; email: string; client: SupabaseClient };

/** Create a confirmed fictional user and return a client signed in as them. */
export async function createUser(name: string, options_: { confirmed?: boolean } = {}): Promise<TestUser> {
  const email = testEmail(name);
  const admin = adminClient();
  const { data, error } = await admin.auth.admin.createUser({
    email,
    password: PASSWORD,
    email_confirm: options_.confirmed ?? true,
    user_metadata: { full_name: `Test ${name}` },
  });
  if (error || !data.user) throw new Error(`createUser ${name}: ${error?.message}`);
  const client = anonClient();
  if (options_.confirmed ?? true) {
    const { error: signInError } = await client.auth.signInWithPassword({ email, password: PASSWORD });
    if (signInError) throw new Error(`signIn ${name}: ${signInError.message}`);
  }
  return { id: data.user.id, email, client };
}

/** Await a Supabase write that must succeed (it may return no data). */
export async function mustSucceed(promise: PromiseLike<{ error: { message: string } | null }>, label: string): Promise<void> {
  const { error } = await promise;
  if (error) throw new Error(`${label}: ${error.message}`);
}

/** Await a Supabase call that must succeed and return data. */
export async function must<T>(
  promise: PromiseLike<{ data: T; error: { message: string } | null }>,
  label: string,
): Promise<NonNullable<T>> {
  const { data, error } = await promise;
  if (error) throw new Error(`${label}: ${error.message}`);
  if (data === null || data === undefined) throw new Error(`${label}: no data returned`);
  return data as NonNullable<T>;
}
