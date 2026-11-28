"use client";

import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { Suspense, useEffect, useState } from "react";
import { authApi } from "@/lib/api/auth";
import { ApiError } from "@/lib/api/errors";
import { passwordSchema } from "@grslearning/shared";
import { Stagger, Magnetic } from "@/components/shared/motion";
import { FormField } from "@/components/shared/form-field";
import { PasswordRequirements } from "@/components/shared/password-requirements";
import { Button } from "@/components/ui/button";
import { ArrowLeft, KeyRound, CheckCircle2, AlertTriangle, Loader2 } from "lucide-react";
import {
  AuthCard,
  AuthHeading,
  PasswordInput,
  AuthError,
  authButton,
  mismatchHint,
  type FormError,
} from "@/components/shared/auth-ui";

function ResetPasswordForm() {
  const router = useRouter();
  const params = useSearchParams();
  const token = params.get("token");

  const [password, setPassword] = useState("");
  const [confirm, setConfirm] = useState("");
  const [isPending, setIsPending] = useState(false);
  const [error, setError] = useState<FormError>(null);
  const [done, setDone] = useState(false);
  const [tokenStatus, setTokenStatus] = useState<"checking" | "valid" | "invalid">(
    token ? "checking" : "invalid",
  );

  useEffect(() => {
    if (!token) return;
    let cancelled = false;
    authApi
      .checkResetToken(token)
      .then((res) => {
        if (!cancelled) setTokenStatus(res.valid ? "valid" : "invalid");
      })
      .catch(() => {
        if (!cancelled) setTokenStatus("invalid");
      });
    return () => {
      cancelled = true;
    };
  }, [token]);

  if (tokenStatus === "checking") {
    return (
      <div className="flex flex-col items-center gap-4 py-8 text-center">
        <Loader2 className="h-6 w-6 animate-spin text-primary" />
        <p className="text-sm text-muted-foreground">Checking your reset link…</p>
      </div>
    );
  }

  if (tokenStatus === "invalid") {
    return (
      <div className="text-center">
        <AuthHeading icon={AlertTriangle} tone="destructive" title="Invalid or expired link">
          {token
            ? "This password reset link is invalid or has expired."
            : "This password reset link is missing or malformed."}
        </AuthHeading>
        <Button className={authButton} render={<Link href="/forgot-password" />}>
          Request a new reset link
        </Button>
      </div>
    );
  }

  if (done) {
    return (
      <div className="text-center">
        <AuthHeading icon={CheckCircle2} tone="success" title="Password updated">
          Your password has been reset. You can now sign in with your new credentials.
        </AuthHeading>
        <Button className={authButton} onClick={() => router.push("/login")}>
          Go to sign in
        </Button>
      </div>
    );
  }

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    const passwordResult = passwordSchema.safeParse(password);
    if (!passwordResult.success) {
      setError({ title: "Invalid password", message: passwordResult.error.issues[0]?.message });
      return;
    }
    if (password !== confirm) {
      setError({ title: "Passwords do not match" });
      return;
    }
    setError(null);
    setIsPending(true);
    try {
      await authApi.resetPassword(token!, password);
      setDone(true);
    } catch (err) {
      const message = err instanceof ApiError ? err.displayMessage : "Reset failed";
      setError({ title: "Could not reset password", message });
    } finally {
      setIsPending(false);
    }
  }

  return (
    <>
      <AuthHeading icon={KeyRound} title="Set new password">
        Choose a strong password you haven&apos;t used before.
      </AuthHeading>

      <form onSubmit={(e) => void submit(e)}>
        <Stagger className="space-y-5" gap={0.06}>
          <FormField label="New password" htmlFor="password">
            <PasswordInput
              id="password"
              placeholder="At least 8 characters"
              autoComplete="new-password"
              required
              minLength={8}
              value={password}
              onChange={(e) => {
                setPassword(e.target.value);
                setError(null);
              }}
            />
          </FormField>
          {password && <PasswordRequirements value={password} />}
          <FormField label="Confirm password" htmlFor="confirm" error={mismatchHint(password, confirm)}>
            <PasswordInput
              id="confirm"
              aria-invalid={!!mismatchHint(password, confirm) || undefined}
              toggleLabel="confirmation password"
              placeholder="Repeat your new password"
              autoComplete="new-password"
              required
              value={confirm}
              onChange={(e) => {
                setConfirm(e.target.value);
                setError(null);
              }}
            />
          </FormField>
        </Stagger>

        <AuthError error={error} />

        <Magnetic strength={0.15} className="mt-7 flex w-full">
          <Button type="submit" className={authButton} disabled={isPending}>
            {isPending ? <Loader2 className="h-4 w-4 animate-spin" /> : <KeyRound className="h-4 w-4" />}
            {isPending ? "Updating…" : "Update password"}
          </Button>
        </Magnetic>
      </form>
    </>
  );
}

function ResetPasswordPage() {
  return (
    <AuthCard>
      <ResetPasswordForm />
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

export default function ResetPasswordPageWrapper() {
  return (
    <Suspense fallback={<div className="mx-auto max-w-md px-4 py-16">Loading…</div>}>
      <ResetPasswordPage />
    </Suspense>
  );
}
