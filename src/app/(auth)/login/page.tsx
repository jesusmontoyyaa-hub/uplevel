import type { Metadata } from "next";
import Link from "next/link";
import { LoginForm } from "@/components/auth/auth-forms";
import { Notice } from "@/components/ui/form-alert";
import { Card } from "@/components/ui/card";

export const metadata: Metadata = { title: "Sign in" };

const NOTICES: Record<string, string> = {
  "signed-out": "You have been signed out.",
  "session-ended": "Your session has ended. Please sign in again.",
};

export default async function LoginPage({ searchParams }: PageProps<"/login">) {
  const params = await searchParams;
  const next = typeof params.next === "string" ? params.next : undefined;
  const notice = typeof params.notice === "string" ? NOTICES[params.notice] : undefined;
  return (
    <Card title="Sign in" description="Welcome back to UPLEVEL.">
      <div className="flex flex-col gap-4">
        {notice ? <Notice>{notice}</Notice> : null}
        <LoginForm next={next} />
        <p className="text-sm text-muted">
          New to UPLEVEL?{" "}
          <Link href={next ? `/register?next=${encodeURIComponent(next)}` : "/register"} className="text-accent hover:underline">
            Create an account
          </Link>
        </p>
      </div>
    </Card>
  );
}
