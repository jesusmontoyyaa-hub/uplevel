import { describe, expect, it } from "vitest";
import { findLeakedSecretNames, parsePublicEnv, parseServerEnv } from "./schema";

const publicValues = {
  NEXT_PUBLIC_SUPABASE_URL: "http://127.0.0.1:54321",
  NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY: "sb_publishable_fictional_local_key_000",
};

describe("environment validation", () => {
  it("accepts valid public values", () => {
    expect(parsePublicEnv(publicValues).NEXT_PUBLIC_SUPABASE_URL).toBe("http://127.0.0.1:54321");
  });

  it("rejects a missing Supabase URL", () => {
    expect(() => parsePublicEnv({ ...publicValues, NEXT_PUBLIC_SUPABASE_URL: undefined })).toThrow();
  });

  it("flags secrets accidentally marked public", () => {
    expect(
      findLeakedSecretNames({ NEXT_PUBLIC_SUPABASE_SECRET_KEY: "x", NEXT_PUBLIC_OPENAI_API_KEY: "y" }),
    ).toEqual(["NEXT_PUBLIC_SUPABASE_SECRET_KEY", "NEXT_PUBLIC_OPENAI_API_KEY"]);
  });

  it("refuses to start the server when a secret is public", () => {
    expect(() =>
      parseServerEnv({
        ...publicValues,
        SUPABASE_SECRET_KEY: "sb_secret_fictional_local_key_0000000",
        NEXT_PUBLIC_SERVICE_ROLE_KEY: "oops",
      }),
    ).toThrow(/marked public/);
  });

  it("rejects the publishable key used as the secret key", () => {
    expect(() =>
      parseServerEnv({ ...publicValues, SUPABASE_SECRET_KEY: publicValues.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY }),
    ).toThrow();
  });

  it("treats an empty JOBS_SECRET as not configured and rejects a short one", () => {
    const base = { ...publicValues, SUPABASE_SECRET_KEY: "sb_secret_fictional_local_key_0000000" };
    expect(parseServerEnv({ ...base, JOBS_SECRET: "" }).JOBS_SECRET).toBeUndefined();
    expect(() => parseServerEnv({ ...base, JOBS_SECRET: "too-short" })).toThrow(/32 characters/);
    expect(parseServerEnv({ ...base, JOBS_SECRET: "f".repeat(32) }).JOBS_SECRET).toBe("f".repeat(32));
  });
});
