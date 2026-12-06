import { describe, expect, it } from "vitest";
import { emailConfigSchema } from "@/lib/env/app-config";

describe("email configuration", () => {
  it("refuses the development-only log transport in production", () => {
    expect(emailConfigSchema.safeParse({ EMAIL_TRANSPORT: "log", NODE_ENV: "production" }).success).toBe(false);
    expect(emailConfigSchema.safeParse({ EMAIL_TRANSPORT: "log", NODE_ENV: "development" }).success).toBe(true);
  });

  it("requires a host and port for SMTP", () => {
    expect(emailConfigSchema.safeParse({ EMAIL_TRANSPORT: "smtp" }).success).toBe(false);
    expect(emailConfigSchema.safeParse({ EMAIL_TRANSPORT: "smtp", SMTP_HOST: "127.0.0.1", SMTP_PORT: "54325" }).success).toBe(true);
  });
});
