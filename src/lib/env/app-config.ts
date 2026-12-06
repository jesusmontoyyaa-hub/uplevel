import "server-only";
import { z } from "zod";

/**
 * Server-only application settings.
 *
 * SITE_URL is used to build links in emails. It must come from configuration,
 * never from the incoming request's Host header, otherwise an attacker could
 * make UPLEVEL email links that point to their own website.
 *
 * Email settings are validated separately, only when an email is sent, so a
 * mistake there cannot break sign-in.
 */
const siteSchema = z.object({
  SITE_URL: z.url().transform((value) => value.replace(/\/+$/, "")),
});

export const emailConfigSchema = z
  .object({
    EMAIL_TRANSPORT: z.enum(["log", "smtp"]).default("log"),
    EMAIL_FROM: z.string().min(3).default("UPLEVEL <no-reply@example.com>"),
    SMTP_HOST: z.string().optional(),
    SMTP_PORT: z.coerce.number().int().positive().optional(),
    SMTP_USER: z.string().optional(),
    SMTP_PASS: z.string().optional(),
    SMTP_SECURE: z.enum(["true", "false"]).default("false"),
    NODE_ENV: z.string().optional(),
    UPLEVEL_ALLOW_LOG_EMAIL: z.string().optional(),
  })
  .superRefine((value, ctx) => {
    if (value.EMAIL_TRANSPORT === "smtp" && (!value.SMTP_HOST || !value.SMTP_PORT)) {
      ctx.addIssue({ code: "custom", message: "SMTP_HOST and SMTP_PORT are required for smtp email" });
    }
    if (value.EMAIL_TRANSPORT === "log" && value.NODE_ENV === "production" && value.UPLEVEL_ALLOW_LOG_EMAIL !== "1") {
      ctx.addIssue({ code: "custom", message: "The log email transport is for development only" });
    }
  });

export type EmailConfig = z.infer<typeof emailConfigSchema>;

export function getSiteUrl(): string {
  return siteSchema.parse(process.env).SITE_URL;
}

export function getEmailConfig(): EmailConfig {
  return emailConfigSchema.parse(process.env);
}
