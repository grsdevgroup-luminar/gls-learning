"use client";

import { useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { authApi } from "@/lib/api/auth";
import { SESSION_QUERY_KEY } from "@/lib/api/session";
import { ApiError } from "@/lib/api/errors";
import { passwordSchema } from "@grslearning/shared";
import { destinationFor } from "@/lib/auth/destination";
import { Stagger, Magnetic } from "@/components/shared/motion";
import { FormField } from "@/components/shared/form-field";
import { PasswordRequirements } from "@/components/shared/password-requirements";
import { Button } from "@/components/ui/button";
import { KeyRound, Loader2, ShieldCheck } from "lucide-react";
import {
  AuthCard,
  AuthHeading,
  PasswordInput,
  AuthError,
  authButton,
  mismatchHint,
  type FormError,
} from "@/components/shared/auth-ui";
import { toast } from "sonner";

function ForcePasswordChangeForm() {
  const queryClient = useQueryClient();
  const [password, setPassword] = useState("");
  const [confirm, setConfirm] = useState("");
  const [isPending, setIsPending] = useState(false);
  const [error, setError] = useState<FormError>(null);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    const result = passwordSchema.safeParse(password);
    if (!result.success) {
      setError({ title: "Invalid password", message: result.error.issues[0]?.message });
      return;
    }
    if (password !== confirm) {
      setError({ title: "Passwords do not match" });
      return;
    }
    setError(null);
    setIsPending(true);
    try {
      await authApi.forcePasswordChange(password);
      const me = await authApi.me();
      queryClient.setQueryData(SESSION_QUERY_KEY, me);
      toast.success("Password set", { description: "You're all set." });
      window.location.href = destinationFor(me);
    } catch (err) {
      const message =
        err instanceof ApiError ? err.displayMessage : "Could not set password";
      setError({ title: "Something went wrong", message });
    } finally {
      setIsPending(false);
    }
  }

  return (
    <>
      <AuthHeading icon={ShieldCheck} title="Set your password">
        For your security, choose a new password before continuing.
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
            {isPending ? "Setting password…" : "Set password and continue"}
          </Button>
        </Magnetic>
      </form>
    </>
  );
}

export default function ForcePasswordChangePage() {
  return (
    <AuthCard>
      <ForcePasswordChangeForm />
    </AuthCard>
  );
}
