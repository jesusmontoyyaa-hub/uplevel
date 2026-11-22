import type { Metadata } from "next";
import Link from "next/link";
import { ForgotPasswordForm } from "@/components/auth/auth-forms";
import { Card } from "@/components/ui/card";

export const metadata: Metadata = { title: "Reset password" };

export default function ForgotPasswordPage() {
  return (
    <Card title="Reset your password" description="We'll email you a link to choose a new password.">
      <div className="flex flex-col gap-4">
        <ForgotPasswordForm />
        <Link href="/login" className="text-sm text-muted hover:text-foreground">
          Back to sign in
        </Link>
      </div>
    </Card>
  );
}
