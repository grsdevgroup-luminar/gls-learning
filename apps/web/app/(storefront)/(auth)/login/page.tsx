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
import { Loader2, LogIn, Mail } from "lucide-react";
import { cn } from "@/lib/utils";
import {
  AuthCard,
  AuthDivider,
  AuthError,
  AuthHeading,
  AuthInput,
  PasswordInput,
  authButton,
  authControl,
  type FormError,
} from "@/components/shared/auth-ui";
import { toast } from "sonner";
import { loginSchema } from "@grslearning/shared";
import { destinationFor } from "@/lib/auth/destination";

function LoginForm() {
  const login = useLogin();
  const queryClient = useQueryClient();
  const params = useSearchParams();
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [validationError, setValidationError] = useState<FormError>(null);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    const result = loginSchema.safeParse({ email, password });
    if (!result.success) {
      setValidationError({ message: result.error.issues[0]?.message ?? "Enter valid credentials" });
      return;
    }
    setValidationError(null);
    try {
      await login.mutateAsync(result.data);
      const me = await authApi.me();
      // Keep client session consumers (header/store/portal controls) aligned
      // with the identity that was just authenticated before navigation.
      queryClient.setQueryData(SESSION_QUERY_KEY, me);
      // An admin-provisioned account (temp password) must set its own
      // password before it can do anything else — every other API call would
      // 403 anyway, so route straight there instead of the normal destination.
      if (me.mustChangePassword) {
        window.location.href = "/force-password-change";
        return;
      }
      toast.success("Welcome back!", { description: `Signed in as ${me.name}` });
      // Hard navigation, not router.push: the destination route may already be
      // sitting in Next's client router cache from a pre-login prefetch (e.g. a
      // visible nav link to /admin or /dashboard), which would serve the stale
      // "redirect to /login" response instead of re-checking the fresh session.
      window.location.href = destinationFor(me, params.get("next"));
    } catch (err) {
      const message = err instanceof ApiError ? err.displayMessage : "Login failed";
      setValidationError({ title: "Could not sign in", message });
    }
  }

  return (
    <AuthCard>
      <AuthHeading title="Welcome back">Sign in to continue learning</AuthHeading>

      <form onSubmit={(e) => void submit(e)}>
        <Stagger className="space-y-5" gap={0.06}>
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
          <FormField
            label="Password"
            htmlFor="password"
            hint={
              <Link href="/forgot-password" className="font-medium text-primary hover:underline">
                Forgot password?
              </Link>
            }
          >
            <PasswordInput
              id="password"
              placeholder="Your password"
              autoComplete="current-password"
              required
              aria-invalid={!!validationError || undefined}
              value={password}
              onChange={(e) => {
                setPassword(e.target.value);
                setValidationError(null);
              }}
            />
          </FormField>
        </Stagger>

        <AuthError error={validationError} />

        <Magnetic strength={0.15} className="mt-7 flex w-full">
          <Button type="submit" className={authButton} disabled={login.isPending}>
            {login.isPending ? <Loader2 className="h-4 w-4 animate-spin" /> : <LogIn className="h-4 w-4" />}
            {login.isPending ? "Signing in…" : "Sign in"}
          </Button>
        </Magnetic>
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
