import type { EmailOtpType } from "@supabase/supabase-js";
import { redirect } from "next/navigation";
import type { NextRequest } from "next/server";
import { safeNextPath } from "@/lib/auth/redirect";
import { getAppConfig } from "@/lib/env/app-config";
import { createSupabaseServerClient } from "@/lib/supabase/server";

/**
 * Every link in a Supabase Auth email (confirm sign-up, reset password) lands
 * here. The one-time token is checked with Supabase, which then signs the
 * person in, and they are sent on to a page on OUR site only.
 */
const ALLOWED_TYPES: EmailOtpType[] = ["email", "signup", "recovery", "email_change", "invite", "magiclink"];

export async function GET(request: NextRequest) {
  const { searchParams } = request.nextUrl;
  const tokenHash = searchParams.get("token_hash");
  const type = searchParams.get("type") as EmailOtpType | null;
  const code = searchParams.get("code");
  const siteUrl = getAppConfig().SITE_URL;
  const fallback = type === "recovery" ? "/reset-password" : "/organizations";
  const next = safeNextPath(searchParams.get("next"), siteUrl, fallback);

  const supabase = await createSupabaseServerClient();

  if (tokenHash && type && ALLOWED_TYPES.includes(type)) {
    const { error } = await supabase.auth.verifyOtp({ type, token_hash: tokenHash });
    if (!error) redirect(type === "recovery" ? "/reset-password" : next);
    redirect("/auth/error?reason=link");
  }

  if (code) {
    const { error } = await supabase.auth.exchangeCodeForSession(code);
    if (!error) redirect(next);
    redirect("/auth/error?reason=link");
  }

  redirect("/auth/error?reason=link");
}
