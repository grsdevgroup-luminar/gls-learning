"use client";

import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { Suspense, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { authApi } from "@/lib/api/auth";
import { SESSION_QUERY_KEY, useLogin } from "@/lib/api/session";
import { ApiError } from "@/lib/api/errors";
import { Stagger, Magnetic } from "@/components/shared/motion";
import { FormField } from "@/components/shared/form-field";
import { Button } from "@/components/ui/button";
import { ArrowLeft, Loader2, LogIn, Mail } from "lucide-react";
import { cn } from "@/lib/utils";
import {
  AuthCard,
  AuthDivider,
  AuthError,
  AuthHeading,
  AuthInput,
  OtpInput,
  authButton,
  authControl,
  useOtpSender,
  type FormError,
} from "@/components/shared/auth-ui";
import { toast } from "sonner";
import { loginSchema } from "@grslearning/shared";
import { destinationFor } from "@/lib/auth/destination";

/** Passwordless: step 1 emails a code to the address, step 2 signs in with it. */
function LoginForm() {
  const login = useLogin();
  const queryClient = useQueryClient();
  const params = useSearchParams();
  const otp = useOtpSender("login");
  const [email, setEmail] = useState("");
  const [code, setCode] = useState("");
  const [validationError, setValidationError] = useState<FormError>(null);
  const codeStep = !!otp.sentTo && otp.sentTo === email;

  async function sendCode() {
    const error = await otp.send(email);
    setValidationError(error ? { title: "Could not send code", message: error } : null);
  }

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (!codeStep) return sendCode();
    const result = loginSchema.safeParse({ email, code });
    if (!result.success) {
      setValidationError({ message: result.error.issues[0]?.message ?? "Enter the code from your email" });
      return;
    }
    setValidationError(null);
    try {
      await login.mutateAsync(result.data);
      const me = await authApi.me();
      // Keep client session consumers (header/store/portal controls) aligned
      // with the identity that was just authenticated before navigation.
      queryClient.setQueryData(SESSION_QUERY_KEY, me);
      toast.success("Welcome back!", { description: `Signed in as ${me.name}` });
      // Hard navigation, not router.push: the destination route may already be
      // sitting in Next's client router cache from a pre-login prefetch (e.g. a
      // visible nav link to /admin or /dashboard), which would serve the stale
      // "redirect to /login" response instead of re-checking the fresh session.
      window.location.href = destinationFor(me, params.get("next"));
    } catch (err) {
      setCode("");
      const message = err instanceof ApiError ? err.displayMessage : "Login failed";
      setValidationError({ title: "Could not sign in", message });
    }
  }

  const busy = otp.sending || login.isPending;

  return (
    <AuthCard>
      <AuthHeading title={codeStep ? "Check your email" : "Welcome back"}>
        {codeStep ? <>We sent a 6-digit code to <span className="font-medium text-foreground">{email}</span></> : "Sign in with a one-time code — no password needed"}
      </AuthHeading>

      <form onSubmit={(e) => void submit(e)}>
        <Stagger className="space-y-5" gap={0.06}>
          {codeStep ? (
            <FormField
              label="Sign-in code"
              htmlFor="code"
              hint={
                <button
                  type="button"
                  className="font-medium text-primary hover:underline disabled:pointer-events-none disabled:text-muted-foreground disabled:no-underline"
                  disabled={otp.cooldown > 0 || otp.sending}
                  onClick={() => void sendCode()}
                >
                  {otp.cooldown > 0 ? `Resend in ${otp.cooldown}s` : "Resend code"}
                </button>
              }
            >
              <OtpInput
                id="code"
                autoFocus
                required
                aria-invalid={!!validationError || undefined}
                value={code}
                onValueChange={(v) => {
                  setCode(v);
                  setValidationError(null);
                }}
              />
            </FormField>
          ) : (
            <FormField label="Email" htmlFor="email">
              <AuthInput
                icon={Mail}
                id="email"
                type="email"
                placeholder="you@example.com"
                autoComplete="email"
                autoCapitalize="none"
                autoCorrect="off"
                spellCheck={false}
                required
                aria-invalid={!!validationError || undefined}
                value={email}
                onChange={(e) => {
                  setEmail(e.target.value.toLowerCase());
                  setValidationError(null);
                }}
              />
            </FormField>
          )}
        </Stagger>

        <AuthError error={validationError} />

        <Magnetic strength={0.15} className="mt-7 flex w-full">
          <Button type="submit" className={authButton} disabled={busy}>
            {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : codeStep ? <LogIn className="h-4 w-4" /> : <Mail className="h-4 w-4" />}
            {codeStep ? (login.isPending ? "Signing in…" : "Sign in") : otp.sending ? "Sending code…" : "Email me a code"}
          </Button>
        </Magnetic>
        {codeStep && (
          <button
            type="button"
            className="mx-auto mt-4 flex items-center gap-1.5 text-sm text-muted-foreground hover:text-foreground"
            onClick={() => {
              otp.reset();
              setCode("");
              setValidationError(null);
            }}
          >
            <ArrowLeft className="size-3.5" /> Use a different email
          </button>
        )}
      </form>

      <AuthDivider>New to GRS Learning?</AuthDivider>
      <div className="grid gap-3 sm:grid-cols-2">
        <Button variant="outline" className={cn(authControl, "w-full")} render={<Link href="/signup" />}>
          Create an account
        </Button>
        <Button variant="outline" className={cn(authControl, "w-full")} render={<Link href="/teach" />}>
          Become an instructor
        </Button>
      </div>
    </AuthCard>
  );
}

export default function LoginPage() {
  return (
    <Suspense fallback={<div className="mx-auto max-w-md px-4 py-16">Loading…</div>}>
      <LoginForm />
    </Suspense>
  );
}
