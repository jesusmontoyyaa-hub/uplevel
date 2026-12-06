import type { Metadata } from "next";
import Link from "next/link";
import { RegisterForm } from "@/components/auth/auth-forms";
import { Card } from "@/components/ui/card";

export const metadata: Metadata = { title: "Create account" };

export default async function RegisterPage({ searchParams }: PageProps<"/register">) {
  const params = await searchParams;
  const next = typeof params.next === "string" ? params.next : undefined;
  const invited = Boolean(next?.startsWith("/invite/"));
  return (
    <Card
      title={invited ? "Create your account" : "Register your business"}
      description={
        invited
          ? "Use the email address your invitation was sent to."
          : "Create your owner account first. You'll set up your business after confirming your email."
      }
    >
      <div className="flex flex-col gap-4">
        <RegisterForm next={next} />
        <p className="text-sm text-muted">
          Already have an account?{" "}
          <Link href={next ? `/login?next=${encodeURIComponent(next)}` : "/login"} className="text-accent hover:underline">
            Sign in
          </Link>
        </p>
      </div>
    </Card>
  );
}
