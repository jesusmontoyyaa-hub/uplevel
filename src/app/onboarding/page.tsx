import type { Metadata } from "next";
import { Card } from "@/components/ui/card";
import { OnboardingForm } from "@/components/org/forms";
import { requireUser } from "@/lib/auth/dal";

export const metadata: Metadata = { title: "Set up your business" };

export default async function OnboardingPage() {
  const user = await requireUser("/onboarding");
  return (
    <main className="mx-auto flex w-full max-w-lg flex-1 flex-col justify-center gap-6 px-4 py-12">
      <p className="text-sm font-medium tracking-widest text-accent uppercase">UPLEVEL</p>
      <Card
        title="Set up your business"
        description={`You'll be the owner${user.fullName ? `, ${user.fullName}` : ""}. You can invite administrators, store managers and employees next.`}
      >
        <OnboardingForm />
      </Card>
      <p className="text-xs text-muted">
        Joining someone else&apos;s business instead? Open the invitation link from your email.
      </p>
    </main>
  );
}
