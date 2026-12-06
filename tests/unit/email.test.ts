import { describe, expect, it } from "vitest";
import { escapeHtml, invitationEmail } from "@/lib/email/templates";

describe("invitation email", () => {
  const base = {
    to: "nora.newuser@example.com",
    organizationName: "Northwind Wireless",
    inviterName: "Olivia Owner",
    role: "employee" as const,
    link: "http://127.0.0.1:3000/invite/abc",
    expiresAt: new Date("2026-12-01T12:00:00Z"),
  };

  it("includes the link, role, recipient and expiry", () => {
    const email = invitationEmail(base);
    expect(email.text).toContain(base.link);
    expect(email.text).toContain("Sales employee");
    expect(email.text).toContain("only for nora.newuser@example.com");
    expect(email.html).toContain("Tue, 01 Dec 2026");
  });

  it("escapes names typed by users so they cannot inject HTML", () => {
    const email = invitationEmail({ ...base, organizationName: '<img src=x onerror="alert(1)">', inviterName: "<b>Eve</b>" });
    expect(email.html).not.toContain("<img");
    expect(email.html).not.toContain("<b>Eve");
    expect(email.html).toContain("&lt;img");
  });

  it("keeps the subject on one line", () => {
    const email = invitationEmail({ ...base, organizationName: "Evil\r\nBcc: victim@example.com" });
    expect(email.subject).not.toMatch(/[\r\n]/);
  });

  it("escapes all HTML special characters", () => {
    expect(escapeHtml(`<>&"'`)).toBe("&lt;&gt;&amp;&quot;&#39;");
  });
});
