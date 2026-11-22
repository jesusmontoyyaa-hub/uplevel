import "server-only";
import nodemailer from "nodemailer";
import { getEmailConfig } from "@/lib/env/app-config";
import type { EmailMessage } from "./templates";

/**
 * Sends UPLEVEL's own emails (invitations). Sign-up confirmation and password
 * reset emails are sent by Supabase Auth itself.
 *
 *   EMAIL_TRANSPORT=smtp  any SMTP service. Locally this is Supabase's
 *                         Mailpit inbox (http://127.0.0.1:54324).
 *   EMAIL_TRANSPORT=log   development only: prints a notice to the server
 *                         console instead of sending. Refused in production.
 */
export async function sendEmail(message: EmailMessage): Promise<void> {
  const config = getEmailConfig();

  if (config.EMAIL_TRANSPORT === "log") {
    // Development convenience only. The link is printed so you can open it.
    console.info(`[email:log] to=${message.to} subject="${message.subject}"\n${message.text}`);
    return;
  }

  const transport = nodemailer.createTransport({
    host: config.SMTP_HOST,
    port: config.SMTP_PORT,
    secure: config.SMTP_SECURE === "true",
    auth: config.SMTP_USER ? { user: config.SMTP_USER, pass: config.SMTP_PASS } : undefined,
  });

  await transport.sendMail({
    from: config.EMAIL_FROM,
    to: message.to,
    subject: message.subject,
    text: message.text,
    html: message.html,
  });
}
