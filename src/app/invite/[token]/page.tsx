import type { Metadata } from "next";
import { headers } from "next/headers";
import Link from "next/link";
import { Card } from "@/components/ui/card";
import { Notice } from "@/components/ui/form-alert";
import { AcceptInvitationForm } from "@/components/org/forms";
import { getCurrentUser } from "@/lib/auth/dal";
import { ROLE_LABELS, type AppRole } from "@/lib/auth/roles";
import { consumeRateLimit } from "@/lib/security/rate-limit";
import { clientIpFrom, RATE_LIMITS } from "@/lib/security/rate-limit-rules";
import { createSupabaseAdminClient } from "@/lib/supabase/admin";
import { acceptInvitationAction } from "@/server/actions/organization";
import { logoutAction } from "@/server/actions/auth";

export const metadata: Metadata = { title: "Invitation", referrer: "no-referrer" };

type Preview = {
  is_valid: boolean;
  organization_name: string | null;
  role: AppRole | null;
  email_hint: string | null;
  expires_at: string | null;
  viewer_is_recipient: boolean | null;
};

export default async function InvitePage({ params }: PageProps<"/invite/[token]">) {
  const { token } = await params;
  const shell = (body: React.ReactNode) => (
    <main className="mx-auto flex w-full max-w-md flex-1 flex-col justify-center gap-6 px-4 py-12">
      <p className="text-sm font-medium tracking-widest text-accent uppercase">UPLEVEL</p>
      {body}
    </main>
  );

  const invalid = shell(
    <Card title="This invitation isn't valid">
      <p className="text-sm text-muted">
        It may have expired, been replaced by a newer invitation, been cancelled, or already been used. Ask the person
        who invited you to send a new one.
      </p>
    </Card>,
  );

  if (typeof token !== "string" || token.length < 32 || token.length > 128) return invalid;

  // Limit how fast one IP address can try invitation links.
  const limit = await consumeRateLimit("invite-preview:ip", clientIpFrom(await headers()), RATE_LIMITS.invitePreviewsPerIp);
  if (!limit.allowed) {
    return shell(<Notice tone="error">Too many attempts. Please wait a few minutes and try again.</Notice>);
  }

  const user = await getCurrentUser();
  // The preview needs the server key: a signed-out visitor cannot read
  // invitations. It only returns the business name, role and a masked email.
  const admin = createSupabaseAdminClient();
  const { data } = await admin.rpc("get_invitation_preview", { p_token: token, p_viewer_email: user?.email ?? null });
  const preview = (Array.isArray(data) ? data[0] : null) as Preview | null;
  if (!preview?.is_valid || !preview.role || !preview.organization_name) return invalid;

  const next = `/invite/${token}`;
  const title = `Join ${preview.organization_name}`;
  const description = (
    <>You&apos;ve been invited as <strong className="text-foreground">{ROLE_LABELS[preview.role]}</strong>. This invitation is for {preview.email_hint} and expires {new Date(preview.expires_at!).toUTCString()}.</>
  );

  if (!user) {
    return shell(
      <Card title={title} description={description}>
        <div className="flex flex-col gap-3 text-sm">
          <p className="text-muted">Sign in or create an account with the invited email address to accept.</p>
          <div className="flex gap-3">
            <Link href={`/register?next=${encodeURIComponent(next)}`} className="rounded-lg bg-accent px-4 py-2 font-semibold text-background">Create account</Link>
            <Link href={`/login?next=${encodeURIComponent(next)}`} className="rounded-lg border border-border px-4 py-2">Sign in</Link>
          </div>
        </div>
      </Card>,
    );
  }

  if (!preview.viewer_is_recipient) {
    return shell(
      <Card title={title} description={description}>
        <div className="flex flex-col gap-3 text-sm">
          <Notice tone="error">
            You&apos;re signed in as {user.email}, but this invitation was sent to a different address. Sign out and
            use the invited email address.
          </Notice>
          <form action={logoutAction}><button type="submit" className="text-accent hover:underline">Sign out</button></form>
        </div>
      </Card>,
    );
  }

  return shell(
    <Card title={title} description={description}>
      <AcceptInvitationForm action={acceptInvitationAction.bind(null, token)} />
    </Card>,
  );
}
