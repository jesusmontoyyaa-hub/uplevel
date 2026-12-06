import { z } from "zod";

/**
 * Environment variables are checked when the app starts so that a missing
 * or misnamed value fails loudly instead of causing confusing bugs later.
 *
 * Public values (safe to send to the browser) and server-only secrets are
 * kept in separate schemas so a secret can never be bundled by accident.
 */
export const publicEnvSchema = z.object({
  NEXT_PUBLIC_SUPABASE_URL: z.url(),
  NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY: z.string().min(20),
});

export const serverEnvSchema = publicEnvSchema.extend({
  SUPABASE_SECRET_KEY: z
    .string()
    .min(20)
    .refine((value) => !value.startsWith("sb_publishable_"), {
      message: "SUPABASE_SECRET_KEY must be the secret key, not the publishable key",
    }),
  OPENAI_API_KEY: z.string().min(20).optional(),
  /** Starts background jobs over the web (see src/server/jobs/authorize.ts). Leave unset to disable. */
  // An empty value (as copied from .env.example) means "not configured".
  JOBS_SECRET: z.preprocess((v) => (v === "" ? undefined : v), z.string().min(32, "JOBS_SECRET must be at least 32 characters").optional()),
});

export type PublicEnv = z.infer<typeof publicEnvSchema>;
export type ServerEnv = z.infer<typeof serverEnvSchema>;

/** Reject any NEXT_PUBLIC_ variable whose name looks like it holds a secret. */
export function findLeakedSecretNames(env: Record<string, string | undefined>): string[] {
  return Object.keys(env).filter(
    (name) =>
      name.startsWith("NEXT_PUBLIC_") &&
      /(SECRET|SERVICE_ROLE|PRIVATE|OPENAI|PASSWORD)/i.test(name),
  );
}

export function parsePublicEnv(env: Record<string, string | undefined>): PublicEnv {
  return publicEnvSchema.parse(env);
}

export function parseServerEnv(env: Record<string, string | undefined>): ServerEnv {
  const leaked = findLeakedSecretNames(env);
  if (leaked.length > 0) {
    throw new Error(
      `These variables look like secrets but are marked public: ${leaked.join(", ")}`,
    );
  }
  return serverEnvSchema.parse(env);
}
