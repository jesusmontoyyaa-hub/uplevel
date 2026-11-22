/**
 * Convert errors from Supabase Auth and the database into short, friendly
 * messages. Messages never reveal whether an email address has an account,
 * and never include internal details.
 */

export const GENERIC_ERROR = "Something went wrong. Please try again.";

export function authErrorMessage(code: string | undefined | null): string {
  switch (code) {
    case "invalid_credentials":
      return "Email or password is incorrect.";
    case "email_not_confirmed":
      return "Please confirm your email address first. Check your inbox for the link.";
    case "weak_password":
      return "Choose a stronger password: at least 12 characters with letters and numbers.";
    case "same_password":
      return "Choose a password you haven't used here before.";
    case "over_request_rate_limit":
    case "over_email_send_rate_limit":
      return "Too many attempts. Please wait a few minutes and try again.";
    case "otp_expired":
    case "flow_state_expired":
    case "flow_state_not_found":
    case "bad_code_verifier":
      return "This link is invalid or has expired. Please request a new one.";
    case "session_not_found":
    case "refresh_token_not_found":
      return "Your session has ended. Please sign in again.";
    case "signup_disabled":
      return "New sign-ups are currently disabled.";
    default:
      return GENERIC_ERROR;
  }
}

/** Errors raised by UPLEVEL's own database functions (see migrations). */
export function databaseErrorMessage(error: { code?: string; message?: string } | null | undefined): string {
  if (!error) return GENERIC_ERROR;
  switch (error.code) {
    case "UL429":
      // Our own limit messages are written for end users.
      return error.message ?? "Too many attempts. Please try again later.";
    case "42501":
      return "You don't have permission to do that.";
    case "22023":
    case "23514":
      // Our validation messages are written for end users; fall back if not.
      return error.message && error.message.length < 200 ? error.message : "Please check the details and try again.";
    case "23505":
      return error.message?.includes("organizations_slug_key")
        ? "That web address is already taken. Try another."
        : (error.message && error.message.length < 200 && !error.message.includes("duplicate key")
            ? error.message
            : "That already exists.");
    case "23P01":
      return "That overlaps with an existing entry.";
    default:
      return GENERIC_ERROR;
  }
}

export function formatRetryAfter(seconds: number): string {
  if (seconds <= 60) return "a minute";
  const minutes = Math.ceil(seconds / 60);
  if (minutes < 60) return `${minutes} minutes`;
  const hours = Math.ceil(minutes / 60);
  return hours === 1 ? "an hour" : `${hours} hours`;
}
