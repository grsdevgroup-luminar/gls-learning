"use client";

import { useEffect, useState, type ComponentProps, type ReactNode } from "react";
import type { LucideIcon } from "lucide-react";
import { AlertCircle, KeyRound, Loader2 } from "lucide-react";
import { toast } from "sonner";
import { emailSchema, OTP_CODE_LENGTH, type RequestOtpInput } from "@grslearning/shared";
import { authApi } from "@/lib/api/auth";
import { ApiError } from "@/lib/api/errors";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Card } from "@/components/ui/card";
import { Logo } from "@/components/shared/logo";
import { Reveal } from "@/components/shared/motion";
import { cn } from "@/lib/utils";

/** Roomier field height/radius shared by inputs, buttons and the country picker. */
export const authControl = "h-11 rounded-xl text-[15px] md:text-[15px]";

/** Primary CTA: tall, aurora-tinted, soft glow. Pair with <Button className={authButton}>. */
export const authButton = cn(
  authControl,
  "sheen w-full font-semibold shadow-lg shadow-primary/25 bg-[linear-gradient(100deg,var(--primary),color-mix(in_oklch,var(--aurora-2)_80%,var(--aurora-3)))] transition-shadow hover:shadow-xl hover:shadow-primary/30",
);

/** Matching skins for controls that aren't plain inputs (select trigger, textarea, phone input wrapper). */
export const authSelect = "h-11 w-full rounded-xl bg-background/60 px-3.5 text-[15px] data-[size=default]:h-11 dark:bg-input/20";
export const authTextarea = "min-h-32 rounded-xl bg-background/60 px-3.5 py-3 text-[15px] md:text-[15px] dark:bg-input/20";
export const authPhone = "[&_input]:h-11 [&_input]:rounded-xl [&_input]:bg-background/60 [&_input]:text-[15px] [&_input]:md:text-[15px] [&_span]:rounded-xl [&_span]:px-3.5 dark:[&_input]:bg-input/20";

export function AuthCard({ children, logo = true }: { children: ReactNode; logo?: boolean }) {
  return (
    <Reveal y={20} delay={0.06}>
      {logo && (
        <div className="mb-8 flex justify-center lg:hidden">
          <Logo />
        </div>
      )}
      <Card className="gap-0 rounded-2xl border-border/70 p-6 shadow-xl shadow-primary/5 sm:p-9 dark:shadow-black/30">
        {children}
      </Card>
    </Reveal>
  );
}

export function AuthHeading({
  icon: Icon,
  tone = "primary",
  title,
  children,
}: {
  icon?: LucideIcon;
  tone?: "primary" | "success" | "destructive";
  title: ReactNode;
  children?: ReactNode;
}) {
  const tones = {
    primary: "bg-primary/10 text-primary ring-primary/15",
    success: "bg-success/10 text-success ring-success/15",
    destructive: "bg-destructive/10 text-destructive ring-destructive/15",
  };
  return (
    <div className="mb-7 flex flex-col items-center text-center">
      {Icon && (
        <span className={cn("mb-5 grid h-14 w-14 place-items-center rounded-2xl ring-1", tones[tone])}>
          <Icon className="h-6 w-6" />
        </span>
      )}
      <h1 className="font-heading text-[1.75rem] font-bold leading-tight tracking-tight">{title}</h1>
      {children && <p className="mt-2 text-[15px] leading-relaxed text-muted-foreground">{children}</p>}
    </div>
  );
}

/** Input with a leading icon and roomier sizing. */
export function AuthInput({
  icon: Icon,
  className,
  children,
  ...props
}: ComponentProps<typeof Input> & { icon: LucideIcon; children?: ReactNode }) {
  return (
    <div className="relative">
      <Icon className="pointer-events-none absolute left-3.5 top-1/2 size-4.5 -translate-y-1/2 text-muted-foreground" />
      <Input className={cn(authControl, "bg-background/60 pl-11 dark:bg-input/20", className)} {...props} />
      {children}
    </div>
  );
}

/**
 * Requests emailed one-time codes and tracks the resend countdown. `sentTo`
 * is the address the live code belongs to — once the email changes, the
 * caller should treat the code as not sent.
 */
export function useOtpSender(intent: RequestOtpInput["intent"]) {
  const [sentTo, setSentTo] = useState<string | null>(null);
  const [cooldown, setCooldown] = useState(0);
  const [sending, setSending] = useState(false);

  useEffect(() => {
    if (cooldown <= 0) return;
    const t = setTimeout(() => setCooldown((c) => c - 1), 1000);
    return () => clearTimeout(t);
  }, [cooldown]);

  /** Resolves to an error message, or null once the code is on its way. */
  async function send(email: string): Promise<string | null> {
    const parsed = emailSchema.safeParse(email);
    if (!parsed.success) return parsed.error.issues[0]?.message ?? "Enter a valid email address";
    setSending(true);
    try {
      const { resendAfter } = await authApi.requestOtp({ email, intent });
      setSentTo(email);
      setCooldown(resendAfter);
      toast.success("Code sent", { description: `Check ${email} for your 6-digit code.` });
      return null;
    } catch (err) {
      return err instanceof ApiError ? err.displayMessage : "Could not send the code";
    } finally {
      setSending(false);
    }
  }

  return { sentTo, cooldown, sending, send, reset: () => setSentTo(null) };
}

/** Digits-only, length-capped value for a code input. */
export const cleanOtp = (v: string) => v.replace(/\D/g, "").slice(0, OTP_CODE_LENGTH);

/** 6-digit code input with the platform's autofill hints. */
export function OtpInput(props: Omit<ComponentProps<typeof Input>, "type" | "onChange"> & { onValueChange: (v: string) => void }) {
  const { onValueChange, ...rest } = props;
  return (
    <AuthInput
      icon={KeyRound}
      inputMode="numeric"
      autoComplete="one-time-code"
      pattern="\d{6}"
      maxLength={OTP_CODE_LENGTH}
      placeholder="6-digit code"
      className="tracking-[0.3em]"
      {...rest}
      onChange={(e) => onValueChange(cleanOtp(e.target.value))}
    />
  );
}

/**
 * Email-verification step for signup forms: a "Send code" button beside the
 * code input. Proves the applicant owns the inbox; the code is then submitted
 * with the rest of the form.
 */
export function OtpField({
  id,
  email,
  value,
  onChange,
  onError,
  invalid,
  intent = "signup",
}: {
  id: string;
  email: string;
  value: string;
  onChange: (code: string) => void;
  onError: (message: string) => void;
  invalid?: boolean;
  /** "organization" makes the API refuse an email with an account or an
   *  application under review before it sends a code. */
  intent?: RequestOtpInput["intent"];
}) {
  const otp = useOtpSender(intent);
  const sent = !!email && otp.sentTo === email;
  return (
    <div className="space-y-1.5">
      <div className="flex gap-2">
        <div className="min-w-0 flex-1">
          <OtpInput id={id} value={value} onValueChange={onChange} disabled={!sent} aria-invalid={invalid || undefined} />
        </div>
        <Button
          type="button"
          variant="outline"
          className={cn(authControl, "shrink-0 px-4")}
          disabled={otp.sending || (sent && otp.cooldown > 0)}
          onClick={async () => {
            const error = await otp.send(email);
            if (error) onError(error);
          }}
        >
          {otp.sending && <Loader2 className="animate-spin" />}
          {sent ? (otp.cooldown > 0 ? `Resend in ${otp.cooldown}s` : "Resend code") : "Send code"}
        </Button>
      </div>
      <p className="text-xs text-muted-foreground">
        {sent
          ? `Enter the code we emailed to ${email}. It expires in 10 minutes.`
          : "We'll email you a one-time code to verify your address — no password needed."}
      </p>
    </div>
  );
}

export type FormError = { title?: string; message?: string } | null;

/** The one place auth forms surface errors: inline, right above the submit button. */
export function AuthError({ error }: { error: FormError }) {
  if (!error) return null;
  return (
    <div
      role="alert"
      className="mt-5 flex items-start gap-2.5 rounded-xl border border-destructive/25 bg-destructive/8 px-3.5 py-3 text-sm leading-snug text-destructive animate-in fade-in-0 slide-in-from-top-1"
    >
      <AlertCircle className="mt-px size-4 shrink-0" />
      <div className="min-w-0 break-words">
        {error.title && <p className="font-semibold">{error.title}</p>}
        {error.message && <p className={cn(error.title && "mt-0.5 text-destructive/90")}>{error.message}</p>}
      </div>
    </div>
  );
}

export function AuthDivider({ children }: { children?: ReactNode }) {
  return (
    <div className="my-6 flex items-center gap-3 text-xs text-muted-foreground">
      <span className="h-px flex-1 bg-border" />
      {children}
      {children && <span className="h-px flex-1 bg-border" />}
    </div>
  );
}

/** Numbered group header that breaks a long form into scannable steps. */
export function FormSection({
  step,
  title,
  hint,
  className,
  children,
}: {
  step: number;
  title: ReactNode;
  hint?: ReactNode;
  className?: string;
  children: ReactNode;
}) {
  return (
    <section className={cn("space-y-5", className)}>
      <div className="flex items-start gap-3">
        <span className="grid size-7 shrink-0 place-items-center rounded-full bg-primary/10 text-xs font-bold text-primary ring-1 ring-primary/15">
          {step}
        </span>
        <div className="min-w-0 pt-0.5">
          <h2 className="text-[15px] font-semibold leading-tight">{title}</h2>
          {hint && <p className="mt-1 text-xs text-muted-foreground">{hint}</p>}
        </div>
      </div>
      {children}
    </section>
  );
}

/** Banner for a long form's field errors, so they're never only off-screen above the submit button. */
export function fieldErrorSummary(errors: Record<string, string | undefined>): FormError {
  const n = Object.values(errors).filter(Boolean).length;
  return n ? { title: "Please fix the highlighted fields", message: `${n} field${n === 1 ? "" : "s"} need${n === 1 ? "s" : ""} attention.` } : null;
}

/** After a failed validation render, bring the first invalid field into view and focus it. */
export function revealFirstError(form: HTMLFormElement) {
  requestAnimationFrame(() => {
    const el = form.querySelector<HTMLElement>('[aria-invalid="true"], p.text-destructive');
    el?.scrollIntoView({ behavior: "smooth", block: "center" });
    if (el?.matches("input, textarea, button")) el.focus({ preventScroll: true });
  });
}
