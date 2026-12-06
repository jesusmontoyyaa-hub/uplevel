import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { ResetPasswordForm } from "@/components/auth/auth-forms";
import { Card } from "@/components/ui/card";
import { getCurrentUser } from "@/lib/auth/dal";

export const metadata: Metadata = { title: "Choose a new password" };

export default async function ResetPasswordPage() {
  // Only reachable through the emailed link, which signs the person in with a
  // short-lived recovery session.
  const user = await getCurrentUser();
  if (!user) redirect("/auth/error?reason=link");
  return (
    <Card title="Choose a new password" description={`For ${user.email}`}>
      <ResetPasswordForm />
    </Card>
  );
}
