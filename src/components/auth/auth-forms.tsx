"use client";

import Link from "next/link";
import { useActionState } from "react";
import { Field } from "@/components/ui/field";
import { FormAlert } from "@/components/ui/form-alert";
import { SubmitButton } from "@/components/ui/submit-button";
import { initialFormState } from "@/lib/forms";
import {
  forgotPasswordAction,
  loginAction,
  registerAction,
  resetPasswordAction,
} from "@/server/actions/auth";

export function LoginForm({ next }: { next?: string }) {
  const [state, action] = useActionState(loginAction, initialFormState);
  return (
    <form action={action} className="flex flex-col gap-4" noValidate>
      <FormAlert state={state} />
      <input type="hidden" name="next" value={next ?? ""} />
      <Field label="Email" name="email" type="email" autoComplete="email" required
        defaultValue={state.values?.email} errors={state.fieldErrors?.email} key={`e-${state.values?.email ?? ""}`} />
      <Field label="Password" name="password" type="password" autoComplete="current-password" required
        errors={state.fieldErrors?.password} />
      <div className="flex items-center justify-between gap-4">
        <SubmitButton pendingLabel="Signing in…">Sign in</SubmitButton>
        <Link href="/forgot-password" className="text-sm text-muted hover:text-foreground">
          Forgot password?
        </Link>
      </div>
    </form>
  );
}

export function RegisterForm({ next }: { next?: string }) {
  const [state, action] = useActionState(registerAction, initialFormState);
  return (
    <form action={action} className="flex flex-col gap-4" noValidate>
      <FormAlert state={state} />
      <input type="hidden" name="next" value={next ?? ""} />
      <Field label="Your name" name="fullName" autoComplete="name" required
        defaultValue={state.values?.fullName} errors={state.fieldErrors?.fullName} key={`n-${state.values?.fullName ?? ""}`} />
      <Field label="Work email" name="email" type="email" autoComplete="email" required
        defaultValue={state.values?.email} errors={state.fieldErrors?.email} key={`e-${state.values?.email ?? ""}`} />
      <Field label="Password" name="password" type="password" autoComplete="new-password" required
        hint="At least 12 characters, with letters and numbers." errors={state.fieldErrors?.password} />
      <Field label="Confirm password" name="confirmPassword" type="password" autoComplete="new-password" required
        errors={state.fieldErrors?.confirmPassword} />
      <SubmitButton pendingLabel="Creating account…">Create account</SubmitButton>
    </form>
  );
}

export function ForgotPasswordForm() {
  const [state, action] = useActionState(forgotPasswordAction, initialFormState);
  return (
    <form action={action} className="flex flex-col gap-4" noValidate>
      <FormAlert state={state} />
      <Field label="Email" name="email" type="email" autoComplete="email" required
        defaultValue={state.values?.email} errors={state.fieldErrors?.email} />
      <SubmitButton pendingLabel="Sending…">Send reset link</SubmitButton>
    </form>
  );
}

export function ResetPasswordForm() {
  const [state, action] = useActionState(resetPasswordAction, initialFormState);
  return (
    <form action={action} className="flex flex-col gap-4" noValidate>
      <FormAlert state={state} />
      <Field label="New password" name="password" type="password" autoComplete="new-password" required
        hint="At least 12 characters, with letters and numbers." errors={state.fieldErrors?.password} />
      <Field label="Confirm new password" name="confirmPassword" type="password" autoComplete="new-password" required
        errors={state.fieldErrors?.confirmPassword} />
      <SubmitButton pendingLabel="Saving…">Save new password</SubmitButton>
    </form>
  );
}
