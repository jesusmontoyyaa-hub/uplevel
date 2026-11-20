import { parsePublicEnv } from "./schema";

// Next.js only inlines NEXT_PUBLIC_ values when they are referenced by their
// full name, so list them explicitly instead of passing process.env.
export function getPublicEnv() {
  return parsePublicEnv({
    NEXT_PUBLIC_SUPABASE_URL: process.env.NEXT_PUBLIC_SUPABASE_URL,
    NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY: process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY,
  });
}
