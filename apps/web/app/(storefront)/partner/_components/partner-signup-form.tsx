"use client";

import { useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { SESSION_QUERY_KEY, useRegisterDeliveryPartner } from "@/lib/api/session";
import { getApiErrorMessage } from "@/lib/api/errors";
import { DeliveryPartnerSignupSchema, ReapplyDeliveryPartnerSchema, type PartnerCustomField } from "@grslearning/shared";
import { api, type DeliveryPartnerApplicationDto } from "@/lib/api/endpoints";
import { Magnetic, Stagger } from "@/components/shared/motion";
import { FormField } from "@/components/shared/form-field";
import { LegalLinks } from "@/components/shared/legal-links";
import { CountryField } from "@/components/shared/country-field";
import { CustomFieldsEditor } from "@/components/shared/custom-fields-editor";
import { StagedDocumentPicker, type StagedDocument } from "@/components/shared/staged-document-picker";
import { Button } from "@/components/ui/button";
import { ArrowRight, Coins, Globe2, Handshake, Loader2, Mail, User } from "lucide-react";
import { cn } from "@/lib/utils";
import {
  AuthCard,
  AuthError,
  AuthHeading,
  AuthInput,
  FormSection,
  PasswordInput,
  authButton,
  authControl,
  fieldErrorSummary,
  revealFirstError,
  type FormError,
} from "@/components/shared/auth-ui";
import { toast } from "sonner";
import { PasswordRequirements } from "@/components/shared/password-requirements";

type FieldErrors = Partial<Record<"name" | "email" | "password" | "country" | "expectedCommissionPercent", string>>;

/** Shared delivery-partner form for initial signup and reapplication. */
export function PartnerSignupForm({ previous }: { previous?: DeliveryPartnerApplicationDto }) {
  const registerDeliveryPartner = useRegisterDeliveryPartner();
  const qc = useQueryClient();
  const reapplying = !!previous;

  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [country, setCountry] = useState(previous?.country ?? "");
  const [expectedCommission, setExpectedCommission] = useState(previous?.expectedCommissionPercent?.toString() ?? "");
  const [customFields, setCustomFields] = useState<PartnerCustomField[]>(previous?.customFields ?? []);
  const [documents, setDocuments] = useState<StagedDocument[]>([]);
  const [submitting, setSubmitting] = useState(false);
  const [fieldErrors, setFieldErrors] = useState<FieldErrors>({});
  const [apiError, setApiError] = useState<FormError>(null);

  function clearError(field: keyof FieldErrors) {
    setFieldErrors((prev) => {
      if (!(field in prev)) return prev;
      const next = { ...prev };
      delete next[field];
      return next;
    });
  }

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    const form = e.currentTarget as HTMLFormElement;
    const values = {
      country,
      expectedCommissionPercent: expectedCommission.trim() ? Number(expectedCommission) : undefined,
      customFields: customFields.filter((f) => f.label.trim() && f.value.trim()),
    };
    const result = reapplying
      ? ReapplyDeliveryPartnerSchema.safeParse(values)
      : DeliveryPartnerSignupSchema.safeParse({ ...values, name: name.trim(), email: email.trim(), password });
    if (!result.success) {
      const errors: FieldErrors = {};
      for (const issue of result.error.issues) {
        const key = issue.path[0] as keyof FieldErrors;
        if (key && !errors[key]) errors[key] = issue.message;
      }
      setFieldErrors(errors);
      revealFirstError(form);
      return;
    }
    setFieldErrors({});

    setApiError(null);
    setSubmitting(true);
    try {
      const failed: { title: string; message: string }[] = [];
      if (reapplying) {
        await api.reapplyDeliveryPartner(ReapplyDeliveryPartnerSchema.parse(result.data));
        for (const document of documents) {
          try {
            await api.uploadPartnerDocument(document.title, document.file);
          } catch (uploadError) {
            failed.push({ title: document.title, message: getApiErrorMessage(uploadError) });
          }
        }
        await qc.invalidateQueries({ queryKey: ["me", "delivery-partner", "application"] });
        void qc.invalidateQueries({ queryKey: SESSION_QUERY_KEY });
      } else {
        const signup = await registerDeliveryPartner.mutateAsync({
          input: DeliveryPartnerSignupSchema.parse(result.data), documents,
        });
        failed.push(...signup.failed);
      }
      if (failed.length) {
        toast.warning(`${reapplying ? "Reapplication" : "Application"} submitted, but ${failed.length} document(s) were not attached`, {
          description: `${failed.map((item) => item.title).join(", ")}: ${failed[0].message}. Retry from your application status page.`,
        });
      } else {
        toast.success(reapplying ? "Reapplication submitted for review" : "Application submitted! 🎉", {
          description: "We'll review it within 1–2 business days.",
        });
      }
    } catch (err) {
      setApiError({ title: "Could not submit your application", message: getApiErrorMessage(err) });
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <AuthCard logo={false}>
      <AuthHeading icon={Handshake} title={reapplying ? "Reapply as a delivery partner" : "Create your delivery partner account"}>
        {reapplying
          ? "Update your application below. Your previous application remains on record."
          : "One step: your account and your application. Approved partners can start referring immediately."}
      </AuthHeading>
      {reapplying && previous.note && (
        <p className="mb-6 rounded-lg bg-destructive/10 p-3 text-sm">Previous review: {previous.note}</p>
      )}

      <form onSubmit={submit} noValidate>
        <Stagger className="space-y-9" gap={0.04}>
          {!reapplying && <FormSection step={1} title="Your account" hint="You'll use these details to sign in.">
            <div className="grid gap-5 sm:grid-cols-2">
              <FormField label={<>Full name <span className="text-destructive" aria-hidden="true">*</span></>} error={fieldErrors.name}>
                <AuthInput
                  icon={User}
                  value={name}
                  onChange={(e) => { setName(e.target.value); clearError("name"); }}
                  placeholder="Alex Morgan"
                  autoComplete="name"
                  aria-invalid={!!fieldErrors.name}
                />
              </FormField>
              <FormField label={<>Email <span className="text-destructive" aria-hidden="true">*</span></>} error={fieldErrors.email}>
                <AuthInput
                  icon={Mail}
                  type="email"
                  value={email}
                  onChange={(e) => { setEmail(e.target.value.toLowerCase()); clearError("email"); }}
                  placeholder="you@example.com"
                  autoComplete="email"
                  aria-invalid={!!fieldErrors.email}
                />
              </FormField>
              <FormField label={<>Password <span className="text-destructive" aria-hidden="true">*</span></>} error={fieldErrors.password}>
                <PasswordInput
                  placeholder="Min 8 characters"
                  autoComplete="new-password"
                  value={password}
                  onChange={(e) => { setPassword(e.target.value); clearError("password"); }}
                  aria-invalid={!!fieldErrors.password}
                />
              </FormField>
              {password && <div className="sm:col-span-2"><PasswordRequirements value={password} /></div>}
            </div>
          </FormSection>}

          <FormSection step={reapplying ? 1 : 2} title="Your application" hint="Details that help us review you faster.">
            <FormField label={<>Country <span className="text-destructive" aria-hidden="true">*</span></>} error={fieldErrors.country} hint="Can't be changed later">
              <div className="relative">
                <Globe2 className="pointer-events-none absolute left-3.5 top-1/2 z-10 size-4.5 -translate-y-1/2 text-muted-foreground" />
                <CountryField
                  className={cn(authControl, "bg-background/60 pl-11 pr-3.5 dark:bg-input/20", fieldErrors.country && "border-destructive ring-3 ring-destructive/20")}
                  value={country}
                  onChange={(code) => { setCountry(code); clearError("country"); }}
                />
              </div>
            </FormField>
            <FormField
              label="Expected commission rate"
              error={fieldErrors.expectedCommissionPercent}
              hint="optional"
            >
              <AuthInput
                icon={Coins}
                type="number"
                inputMode="decimal"
                min={1}
                max={50}
                step="0.1"
                value={expectedCommission}
                onChange={(e) => { setExpectedCommission(e.target.value); clearError("expectedCommissionPercent"); }}
                placeholder="10"
                className="pr-10"
                aria-invalid={!!fieldErrors.expectedCommissionPercent}
              >
                <span className="pointer-events-none absolute right-3.5 top-1/2 -translate-y-1/2 text-sm text-muted-foreground">%</span>
              </AuthInput>
              <p className="text-xs leading-relaxed text-muted-foreground">
                A starting point for our review — the approved rate is confirmed when your application is reviewed.
              </p>
            </FormField>
            <FormField label="Anything else you'd like us to know?" hint={<span className="whitespace-nowrap">optional · {customFields.length}/10</span>}>
              <CustomFieldsEditor value={customFields} onChange={setCustomFields} />
            </FormField>
            <FormField label="Supporting documents" hint={<span className="whitespace-nowrap">optional · {documents.length}/5</span>}>
              <StagedDocumentPicker items={documents} onChange={setDocuments} />
            </FormField>
          </FormSection>
        </Stagger>

        <AuthError error={apiError ?? fieldErrorSummary(fieldErrors)} />

        <Magnetic strength={0.15} className="mt-7 flex w-full">
          <Button type="submit" className={authButton} disabled={submitting}>
            {submitting && <Loader2 className="animate-spin" />}
            {submitting ? "Submitting…" : <>{reapplying ? "Submit new application" : "Create account & apply"} <ArrowRight /></>}
          </Button>
        </Magnetic>
        {!reapplying && <p className="mt-4 text-center text-xs text-muted-foreground">
          By continuing you agree to our <LegalLinks />.
        </p>}
      </form>
    </AuthCard>
  );
}
