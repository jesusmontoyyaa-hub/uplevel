"use server";

import { headers } from "next/headers";
import { redirect } from "next/navigation";
import { authErrorMessage, formatRetryAfter, GENERIC_ERROR } from "@/lib/auth/errors";
import { requireUser } from "@/lib/auth/dal";
import { safeNextPath } from "@/lib/auth/redirect";
import { getSiteUrl } from "@/lib/env/app-config";
import { formString, type FormState } from "@/lib/forms";
import { consumeRateLimit } from "@/lib/security/rate-limit";
import { clientIpFrom, RATE_LIMITS } from "@/lib/security/rate-limit-rules";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import {
  fieldErrorsOf,
  forgotPasswordSchema,
  loginSchema,
  registerSchema,
  resetPasswordSchema,
} from "@/lib/validation/forms";

/**
 * Sign-in server actions. Every action validates its input on the server,
 * applies rate limits, and returns messages that never reveal whether an
 * email address has an account.
 */

function tooMany(retryAfterSeconds: number): FormState {
  return {
    status: "error",
    message: `Too many attempts. Please try again in ${formatRetryAfter(retryAfterSeconds)}.`,
  };
}

async function requestIp(): Promise<string> {
  return clientIpFrom(await headers());
}

export async function loginAction(_prev: FormState, formData: FormData): Promise<FormState> {
  const email = formString(formData, "email");
  const parsed = loginSchema.safeParse({
    email,
    password: formString(formData, "password"),
    next: formString(formData, "next") || undefined,
  });
  if (!parsed.success) {
    return { status: "error", message: "Enter your email and password.", fieldErrors: fieldErrorsOf(parsed.error), values: { email } };
  }
  const siteUrl = getSiteUrl();

  const ipLimit = await consumeRateLimit("login:ip", await requestIp(), RATE_LIMITS.loginAttemptsPerIp);
  if (!ipLimit.allowed) return { ...tooMany(ipLimit.retryAfterSeconds), values: { email } };

  // Check (without counting) whether this email is locked after failures.
  const emailLimit = await consumeRateLimit("login:email-failures", parsed.data.email, RATE_LIMITS.loginFailuresPerEmail, 0);
  if (!emailLimit.allowed) return { ...tooMany(emailLimit.retryAfterSeconds), values: { email } };

  const supabase = await createSupabaseServerClient();
  const { error } = await supabase.auth.signInWithPassword({
    email: parsed.data.email,
    password: parsed.data.password,
  });

  if (error) {
    if (error.code === "invalid_credentials") {
      await consumeRateLimit("login:email-failures", parsed.data.email, RATE_LIMITS.loginFailuresPerEmail, 1);
    }
    return { status: "error", message: authErrorMessage(error.code), values: { email } };
  }

  redirect(safeNextPath(parsed.data.next, siteUrl));
}

export async function registerAction(_prev: FormState, formData: FormData): Promise<FormState> {
  const values = { fullName: formString(formData, "fullName"), email: formString(formData, "email") };
  const parsed = registerSchema.safeParse({
    ...values,
    password: formString(formData, "password"),
    confirmPassword: formString(formData, "confirmPassword"),
    next: formString(formData, "next") || undefined,
  });
  if (!parsed.success) {
    return { status: "error", message: "Please fix the highlighted fields.", fieldErrors: fieldErrorsOf(parsed.error), values };
  }
  const siteUrl = getSiteUrl();

  const ipLimit = await consumeRateLimit("signup:ip", await requestIp(), RATE_LIMITS.signupsPerIp);
  if (!ipLimit.allowed) return { ...tooMany(ipLimit.retryAfterSeconds), values };
  const emailLimit = await consumeRateLimit("signup:email", parsed.data.email, RATE_LIMITS.signupsPerEmail);
  if (!emailLimit.allowed) return { ...tooMany(emailLimit.retryAfterSeconds), values };

  // After confirming their email, owners go to onboarding; invited people go
  // back to their invitation.
  const nextPath = safeNextPath(parsed.data.next, siteUrl, "/onboarding");

  const supabase = await createSupabaseServerClient();
  const { error } = await supabase.auth.signUp({
    email: parsed.data.email,
    password: parsed.data.password,
    options: {
      emailRedirectTo: `${siteUrl}${nextPath}`,
      data: { full_name: parsed.data.fullName },
    },
  });

  // Supabase deliberately reports success for an email that is already
  // registered, so the response never reveals who has an account.
  if (error) {
    if (error.code === "weak_password" || error.code?.startsWith("over_")) {
      return { status: "error", message: authErrorMessage(error.code), values };
    }
    console.error("sign-up failed", error.code);
    return { status: "error", message: GENERIC_ERROR, values };
  }

  redirect("/check-email?reason=confirm");
}

export async function forgotPasswordAction(_prev: FormState, formData: FormData): Promise<FormState> {
  const email = formString(formData, "email");
  const parsed = forgotPasswordSchema.safeParse({ email });
  if (!parsed.success) {
    return { status: "error", message: "Enter a valid email address.", fieldErrors: fieldErrorsOf(parsed.error), values: { email } };
  }
  const siteUrl = getSiteUrl();

  const ipLimit = await consumeRateLimit("reset:ip", await requestIp(), RATE_LIMITS.passwordResetsPerIp);
  if (!ipLimit.allowed) return { ...tooMany(ipLimit.retryAfterSeconds), values: { email } };
  const emailLimit = await consumeRateLimit("reset:email", parsed.data.email, RATE_LIMITS.passwordResetsPerEmail);

  // Even when this email is rate limited, give the same answer as success,
  // so the response does not reveal anything about the address.
  if (emailLimit.allowed) {
    const supabase = await createSupabaseServerClient();
    const { error } = await supabase.auth.resetPasswordForEmail(parsed.data.email, {
      redirectTo: `${siteUrl}/reset-password`,
    });
    if (error && !error.code?.startsWith("over_")) console.error("password reset request failed", error.code);
  }

  return {
    status: "success",
    message: "If an account exists for that email, we've sent a link to reset the password. It expires in 1 hour.",
  };
}

export async function resetPasswordAction(_prev: FormState, formData: FormData): Promise<FormState> {
  // The reset link signs the person in with a short-lived recovery session.
  await requireUser("/forgot-password");
  const parsed = resetPasswordSchema.safeParse({
    password: formString(formData, "password"),
    confirmPassword: formString(formData, "confirmPassword"),
  });
  if (!parsed.success) {
    return { status: "error", message: "Please fix the highlighted fields.", fieldErrors: fieldErrorsOf(parsed.error) };
  }

  const supabase = await createSupabaseServerClient();
  const { error } = await supabase.auth.updateUser({ password: parsed.data.password });
  if (error) return { status: "error", message: authErrorMessage(error.code) };

  // A password is often reset because an account may be compromised: end
  // every OTHER session (other browsers and devices) so an attacker who had
  // the old password is signed out. This browser stays signed in.
  const { error: signOutError } = await supabase.auth.signOut({ scope: "others" });
  if (signOutError) console.error("signing out other sessions failed", signOutError.code);

  redirect("/organizations?notice=password-updated");
}

export async function logoutAction(): Promise<void> {
  const supabase = await createSupabaseServerClient();
  await supabase.auth.signOut();
  redirect("/login?notice=signed-out");
}
