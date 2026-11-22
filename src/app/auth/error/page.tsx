import type { Metadata } from "next";
import Link from "next/link";
import { Card } from "@/components/ui/card";

export const metadata: Metadata = { title: "Link problem" };

export default function AuthErrorPage() {
  return (
    <main className="mx-auto flex w-full max-w-md flex-1 flex-col justify-center gap-6 px-4 py-12">
      <Card title="This link didn't work">
        <div className="flex flex-col gap-3 text-sm text-muted">
          <p>
            The link is invalid, was already used, or has expired. Links in our emails can only be used once and
            expire for your security.
          </p>
          <div className="flex flex-wrap gap-4">
            <Link href="/login" className="text-accent hover:underline">Sign in</Link>
            <Link href="/forgot-password" className="text-accent hover:underline">Request a new reset link</Link>
          </div>
        </div>
      </Card>
    </main>
  );
}
