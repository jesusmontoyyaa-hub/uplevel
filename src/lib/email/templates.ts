import { ROLE_LABELS, type AppRole } from "@/lib/auth/roles";

export type EmailMessage = { to: string; subject: string; text: string; html: string };

/** Escape text for safe use inside HTML (names and business names are user input). */
export function escapeHtml(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

/** Remove line breaks so user input cannot add extra lines to a subject. */
function singleLine(value: string): string {
  return value.replace(/[\r\n\t]+/g, " ").trim().slice(0, 120);
}

export function invitationEmail(input: {
  to: string;
  organizationName: string;
  inviterName: string | null;
  role: AppRole;
  link: string;
  expiresAt: Date;
}): EmailMessage {
  const org = singleLine(input.organizationName);
  const inviter = input.inviterName ? singleLine(input.inviterName) : null;
  const role = ROLE_LABELS[input.role];
  const expires = input.expiresAt.toUTCString();
  const who = inviter ? `${inviter} has invited you` : "You have been invited";

  const text = [
    `${who} to join ${org} on UPLEVEL as ${role}.`,
    "",
    `Accept the invitation: ${input.link}`,
    "",
    `This link works only for ${input.to} and expires on ${expires}.`,
    "If you weren't expecting this invitation, you can ignore this email.",
  ].join("\n");

  const html = `<!doctype html>
<html><body style="margin:0;background:#0a0b0b;font-family:Arial,Helvetica,sans-serif;color:#f5f7f6">
  <table role="presentation" width="100%" cellpadding="0" cellspacing="0"><tr><td align="center" style="padding:32px 16px">
    <table role="presentation" width="100%" style="max-width:520px;background:#141616;border:1px solid #2a2e2e;border-radius:12px">
      <tr><td style="padding:28px">
        <p style="margin:0 0 8px;color:#3ecf8e;font-size:12px;letter-spacing:2px">UPLEVEL</p>
        <h1 style="margin:0 0 16px;font-size:20px">${escapeHtml(who)} to join ${escapeHtml(org)}</h1>
        <p style="margin:0 0 24px;color:#c9d1ce">Your role: <strong>${escapeHtml(role)}</strong></p>
        <p style="margin:0 0 24px"><a href="${escapeHtml(input.link)}" style="display:inline-block;background:#3ecf8e;color:#0a0b0b;padding:12px 20px;border-radius:8px;text-decoration:none;font-weight:bold">Accept invitation</a></p>
        <p style="margin:0;color:#9aa3a0;font-size:13px">This link works only for ${escapeHtml(input.to)} and expires on ${escapeHtml(expires)}.
        If you weren't expecting this invitation, you can ignore this email.</p>
      </td></tr>
    </table>
  </td></tr></table>
</body></html>`;

  return { to: input.to, subject: `You're invited to ${org} on UPLEVEL`, text, html };
}
