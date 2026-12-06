import type { Metadata } from "next";
import Link from "next/link";
import { Card } from "@/components/ui/card";

export const metadata: Metadata = { title: "Check your email" };

export default function CheckEmailPage() {
  return (
    <Card title="Check your email">
      <div className="flex flex-col gap-3 text-sm text-muted">
        <p>
          If this email address can be used, we&apos;ve sent a confirmation link to it. Open the link to activate your
          account. It expires in 24 hours.
        </p>
        <p>Didn&apos;t get it? Check your spam folder, or wait a minute and register again.</p>
        <Link href="/login" className="text-accent hover:underline">
          Back to sign in
        </Link>
      </div>
    </Card>
  );
}
