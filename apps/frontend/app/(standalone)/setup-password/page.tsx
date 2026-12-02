import type { Metadata } from "next";
import { Suspense } from "react";
import BrandTextLoading from "@/components/Loading/BrandTextLoading";
import { SetupPasswordForm } from "@/features/auth/SetupPasswordForm";

export const metadata: Metadata = { title: "Set Up Password | Heritage" };

export default function SetupPasswordPage() {
  return (
    <Suspense fallback={<BrandTextLoading label="Loading account setup…" />}>
      <SetupPasswordForm />
    </Suspense>
  );
}
