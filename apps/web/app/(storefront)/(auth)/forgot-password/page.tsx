"use client";

import Link from "next/link";
import { useState } from "react";
import { authApi } from "@/lib/api/auth";
import { ApiError } from "@/lib/api/errors";
import { Stagger, Magnetic } from "@/components/shared/motion";
import { FormField } from "@/components/shared/form-field";
import { Button } from "@/components/ui/button";
import { ArrowLeft, Mail, CheckCircle2, KeyRound, Loader2 } from "lucide-react";
import {
  AuthCard,
  AuthHeading,
  AuthInput,
  AuthError,
  authButton,
  type FormError,
} from "@/components/shared/auth-ui";

export default function ForgotPasswordPage() {
  const [email, setEmail] = useState("");
  const [isPending, setIsPending] = useState(false);
  const [submitted, setSubmitted] = useState(false);
  const [error, setError] = useState<FormError>(null);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    setIsPending(true);
    try {
      await authApi.forgotPassword(email);
      setSubmitted(true);
    } catch (err) {
      const message = err instanceof ApiError ? err.displayMessage : "Something went wrong";
      setError({ title: "Request failed", message });
    } finally {
      setIsPending(false);
    }
  }

  return (
    <AuthCard>
      {submitted ? (
        <div className="text-center">
          <AuthHeading icon={CheckCircle2} tone="success" title="Check your inbox">
            We sent a reset link to{" "}
            <span className="break-all font-medium text-foreground">{email}</span>. It should
            arrive within a few minutes.
          </AuthHeading>
          <p className="rounded-xl bg-muted/50 px-4 py-3 text-xs text-muted-foreground">
            Didn&apos;t get the email? Check your spam folder or{" "}
            <button
              className="font-medium text-primary hover:underline"
              onClick={() => setSubmitted(false)}
            >
              try again
            </button>
            .
          </p>
        </div>
      ) : (
        <>
          <AuthHeading icon={KeyRound} title="Forgot your password?">
            Enter your email and we&apos;ll send you a reset link.
          </AuthHeading>

          <form onSubmit={(e) => void submit(e)}>
            <Stagger className="space-y-5" gap={0.06}>
              <FormField label="Email" htmlFor="email">
                <AuthInput
                  icon={Mail}
                  id="email"
                  type="email"
                  placeholder="you@example.com"
                  autoComplete="email"
                  required
                  value={email}
                  onChange={(e) => {
                    setEmail(e.target.value);
                    setError(null);
                  }}
                />
              </FormField>
            </Stagger>

            <AuthError error={error} />

            <Magnetic strength={0.15} className="mt-7 flex w-full">
              <Button type="submit" className={authButton} disabled={isPending}>
                {isPending ? <Loader2 className="h-4 w-4 animate-spin" /> : <Mail className="h-4 w-4" />}
                {isPending ? "Sending…" : "Send reset link"}
              </Button>
            </Magnetic>
          </form>
        </>
      )}

      <Link
        href="/login"
        className="mt-6 flex items-center justify-center gap-1.5 text-sm font-medium text-muted-foreground transition-colors hover:text-foreground"
      >
        <ArrowLeft className="h-3.5 w-3.5" />
        Back to sign in
      </Link>
    </AuthCard>
  );
}
