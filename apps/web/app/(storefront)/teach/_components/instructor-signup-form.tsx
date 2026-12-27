"use client";

import Link from "next/link";
import { useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { useRegisterInstructor } from "@/lib/api/session";
import { useCategories } from "@/lib/api/hooks";
import { ApiError } from "@/lib/api/errors";
import { Stagger, Magnetic } from "@/components/shared/motion";
import { FormField } from "@/components/shared/form-field";
import { LegalLinks } from "@/components/shared/legal-links";
import { CountryField } from "@/components/shared/country-field";
import { PhoneInput } from "@/components/shared/phone-input";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import {
  Select, SelectContent, SelectItem, SelectTrigger, SelectValue,
} from "@/components/ui/select";
import { ArrowRight, Briefcase, CloudUpload, FileText, Globe2, GraduationCap, Link2, Loader2, Mail, Trash2, User } from "lucide-react";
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
  authPhone,
  authSelect,
  authTextarea,
  fieldErrorSummary,
  revealFirstError,
  type FormError,
} from "@/components/shared/auth-ui";
import { toast } from "sonner";
import { instructorSignupSchema, MAX_INSTRUCTOR_ABOUT_LENGTH } from "@grslearning/shared";
import { ApplySocialLinks, type SocialLinkField } from "./apply-social-links";
import { PasswordRequirements } from "@/components/shared/password-requirements";

const OTHER_EXPERTISE = "__other__";
const CV_MAX_BYTES = 5 * 1024 * 1024;
const CV_ACCEPT = ".pdf,.doc,.docx";

type FieldErrors = Partial<Record<keyof ReturnType<typeof buildPayload>, string>>;

function buildPayload(fields: {
  name: string;
  email: string;
  password: string;
  country: string;
  phone: string;
  expertise: string;
  headline: string;
  bio: string;
  sampleUrl: string;
  linkedinUrl: string;
  twitterUrl: string;
  youtubeUrl: string;
  facebookUrl: string;
  otherUrl: string;
}) {
  return {
    name: fields.name.trim(),
    email: fields.email.trim(),
    password: fields.password,
    country: fields.country,
    phone: fields.phone.trim(),
    expertise: fields.expertise.trim(),
    headline: fields.headline.trim(),
    bio: fields.bio.trim(),
    sampleUrl: fields.sampleUrl.trim() || undefined,
    linkedinUrl: fields.linkedinUrl.trim() || undefined,
    twitterUrl: fields.twitterUrl.trim() || undefined,
    youtubeUrl: fields.youtubeUrl.trim() || undefined,
    facebookUrl: fields.facebookUrl.trim() || undefined,
    otherUrl: fields.otherUrl.trim() || undefined,
  };
}

/** The dedicated instructor journey: creates the account and submits the
 *  application in a single step, so applying to teach never requires first
 *  creating (or logging into) a separate student account. */
export function InstructorSignupForm() {
  const router = useRouter();
  const registerInstructor = useRegisterInstructor();
  const { data: categories = [] } = useCategories();

  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [country, setCountry] = useState("");
  const [phone, setPhone] = useState("");
  const [expertise, setExpertise] = useState("");
  const [customExpertise, setCustomExpertise] = useState("");
  const [headline, setHeadline] = useState("");
  const [bio, setBio] = useState("");
  const [sampleUrl, setSampleUrl] = useState("");
  const [linkedinUrl, setLinkedinUrl] = useState("");
  const [twitterUrl, setTwitterUrl] = useState("");
  const [youtubeUrl, setYoutubeUrl] = useState("");
  const [facebookUrl, setFacebookUrl] = useState("");
  const [otherUrl, setOtherUrl] = useState("");
  const [cvFile, setCvFile] = useState<File | null>(null);
  const [cvError, setCvError] = useState<string | null>(null);
  const cvInputRef = useRef<HTMLInputElement>(null);
  const [submitting, setSubmitting] = useState(false);
  const [fieldErrors, setFieldErrors] = useState<FieldErrors>({});
  const [apiError, setApiError] = useState<FormError>(null);
  const [existingAccount, setExistingAccount] = useState(false);
  const expertiseValue = expertise || categories[0] || "";
  const isCustomExpertise = expertise === OTHER_EXPERTISE;

  const socialSetters: Record<SocialLinkField, (value: string) => void> = {
    linkedinUrl: setLinkedinUrl,
    twitterUrl: setTwitterUrl,
    youtubeUrl: setYoutubeUrl,
    facebookUrl: setFacebookUrl,
    otherUrl: setOtherUrl,
  };

  function clearError(field: keyof FieldErrors) {
    setFieldErrors((prev) => {
      if (!(field in prev)) return prev;
      const next = { ...prev };
      delete next[field];
      return next;
    });
  }

  function selectCv(file: File | undefined) {
    if (!file) return;
    if (!/\.(pdf|doc|docx)$/i.test(file.name)) {
      setCvFile(null);
      setCvError("Choose a PDF, DOC, or DOCX file.");
      return;
    }
    if (file.size > CV_MAX_BYTES) {
      setCvFile(null);
      setCvError("CV must be 5 MB or smaller.");
      return;
    }
    setCvFile(file);
    setCvError(null);
  }

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (cvError) return;
    const form = e.currentTarget as HTMLFormElement;
    const payload = buildPayload({
      name, email, password, country, phone,
      expertise: isCustomExpertise ? customExpertise : expertiseValue,
      headline, bio, sampleUrl,
      linkedinUrl, twitterUrl, youtubeUrl, facebookUrl, otherUrl,
    });
    const result = instructorSignupSchema.safeParse(payload);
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
      setExistingAccount(false);
      const { cvUploadError } = await registerInstructor.mutateAsync({ input: result.data, cvFile });
      if (cvUploadError) {
        toast.warning("Application submitted, but the CV was not attached", {
          description: "Please contact support if you need the CV added to this application.",
        });
      } else {
        toast.success("Application submitted! 🎉", { description: "We'll review it within 1–2 business days." });
      }
      router.push("/instructor");
    } catch (err) {
      const message = err instanceof ApiError ? err.displayMessage : "Could not submit your application";
      const alreadyRegistered = err instanceof ApiError && err.status === 409 && message === "Email already registered";
      setExistingAccount(alreadyRegistered);
      setApiError(alreadyRegistered
        ? { title: "Account already exists", message: "Log in with this email to apply or reapply as an instructor." }
        : { title: "Could not submit your application", message });
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <AuthCard logo={false}>
      <AuthHeading icon={GraduationCap} title="Create your instructor account">
        One step: your account and your application. Approved instructors can publish courses immediately.
      </AuthHeading>

      <form onSubmit={submit} noValidate>
        <Stagger className="space-y-9" gap={0.04}>
          <FormSection step={1} title="Your account" hint="You'll use these details to sign in.">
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
                  onChange={(e) => { setEmail(e.target.value.toLowerCase()); setExistingAccount(false); setApiError(null); clearError("email"); }}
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
              {password && <div className="sm:col-span-2"><PasswordRequirements value={password} /></div>}
            </div>
            <FormField label={<>Phone <span className="text-destructive" aria-hidden="true">*</span></>} error={fieldErrors.phone} hint="Calling code follows your country">
              <PhoneInput className={cn(authPhone, fieldErrors.phone && "[&_input]:border-destructive [&_input]:ring-3 [&_input]:ring-destructive/20")} country={country} value={phone} onChange={(value) => { setPhone(value); clearError("phone"); }} />
            </FormField>
          </FormSection>

          <FormSection step={2} title="Your expertise" hint="Tell reviewers what you'd love to teach.">
            <div className="grid gap-5 sm:grid-cols-2">
              <FormField label={<>Professional headline <span className="text-destructive" aria-hidden="true">*</span></>} error={fieldErrors.headline}>
                <AuthInput
                  icon={Briefcase}
                  value={headline}
                  onChange={(e) => { setHeadline(e.target.value); clearError("headline"); }}
                  placeholder="e.g. Senior Data Scientist"
                  aria-invalid={!!fieldErrors.headline}
                />
              </FormField>
              <FormField label={<>Primary expertise <span className="text-destructive" aria-hidden="true">*</span></>} error={fieldErrors.expertise}>
                <Select
                  value={expertiseValue}
                  onValueChange={(v) => {
                    if (!v) return;
                    setExpertise(v);
                    clearError("expertise");
                  }}
                >
                  <SelectTrigger className={authSelect} aria-invalid={!!fieldErrors.expertise}><SelectValue /></SelectTrigger>
                  <SelectContent>
                    {categories.map((c) => <SelectItem key={c} value={c}>{c}</SelectItem>)}
                    <SelectItem value={OTHER_EXPERTISE}>Others</SelectItem>
                  </SelectContent>
                </Select>
                {isCustomExpertise && (
                  <Input
                    value={customExpertise}
                    onChange={(e) => {
                      setCustomExpertise(e.target.value);
                      clearError("expertise");
                    }}
                    placeholder="Enter your area of expertise"
                    maxLength={80}
                    aria-label="Custom primary expertise"
                    aria-invalid={!!fieldErrors.expertise}
                    className={cn(authControl, "mt-2 bg-background/60 dark:bg-input/20")}
                  />
                )}
              </FormField>
            </div>
            <FormField label="Teaching sample or portfolio" hint="optional" error={fieldErrors.sampleUrl}>
              <AuthInput
                icon={Link2}
                value={sampleUrl}
                onChange={(e) => { setSampleUrl(e.target.value); clearError("sampleUrl"); }}
                placeholder="https://…"
                aria-invalid={!!fieldErrors.sampleUrl}
              />
            </FormField>
            <FormField label={<>About <span className="text-destructive" aria-hidden="true">*</span></>} error={fieldErrors.bio}>
              <div className="relative">
                <Textarea
                  value={bio}
                  onChange={(e) => { setBio(e.target.value); clearError("bio"); }}
                  onPaste={(e) => {
                    const selected = e.currentTarget.selectionEnd - e.currentTarget.selectionStart;
                    if (bio.length - selected + e.clipboardData.getData("text").length > MAX_INSTRUCTOR_ABOUT_LENGTH) {
                      toast.error(`About is limited to ${MAX_INSTRUCTOR_ABOUT_LENGTH.toLocaleString()} characters.`, { id: "instructor-about-limit" });
                    }
                  }}
                  placeholder="Your background, experience, and what you'd love to teach…"
                  maxLength={MAX_INSTRUCTOR_ABOUT_LENGTH}
                  aria-describedby="signup-about-count"
                  className={cn(authTextarea, "field-sizing-fixed h-40 max-h-40 overflow-y-auto resize-none pt-8")}
                  aria-invalid={!!fieldErrors.bio}
                />
                <span id="signup-about-count" className="pointer-events-none absolute right-3 top-2 text-xs tabular-nums text-muted-foreground">
                  {bio.length.toLocaleString()}/{MAX_INSTRUCTOR_ABOUT_LENGTH.toLocaleString()} characters
                </span>
              </div>
            </FormField>
            <FormField label="Resume / CV" hint="optional" error={cvError ?? undefined}>
              <input
                ref={cvInputRef}
                type="file"
                accept={CV_ACCEPT}
                className="hidden"
                onChange={(e) => {
                  selectCv(e.target.files?.[0]);
                  e.target.value = "";
                }}
              />
              {cvFile ? (
                <div className="flex min-w-0 items-center gap-3 rounded-xl border bg-background/60 p-3 dark:bg-input/20">
                  <FileText className="size-5 shrink-0 text-primary" />
                  <span className="min-w-0 flex-1 truncate text-sm">{cvFile.name}</span>
                  <Button type="button" variant="ghost" size="sm" onClick={() => cvInputRef.current?.click()} disabled={submitting}>Replace</Button>
                  <Button type="button" variant="ghost" size="icon-sm" aria-label="Remove CV" onClick={() => setCvFile(null)} disabled={submitting}>
                    <Trash2 className="size-4" />
                  </Button>
                </div>
              ) : (
                <>
                  <button
                    type="button"
                    onClick={() => cvInputRef.current?.click()}
                    disabled={submitting}
                    className="flex w-full flex-col items-center gap-1.5 rounded-xl border border-dashed border-input bg-background/40 px-4 py-6 text-center transition-colors hover:border-primary/50 hover:bg-primary/5 focus-visible:outline-none focus-visible:ring-3 focus-visible:ring-ring/50 disabled:opacity-60 dark:bg-input/10"
                  >
                    <CloudUpload className="size-5 text-primary" />
                    <span className="text-sm font-medium">Select your CV</span>
                    <span className="text-xs text-muted-foreground">PDF, DOC, or DOCX — up to 5 MB</span>
                  </button>
                  {cvError && <Button type="button" variant="ghost" size="sm" onClick={() => setCvError(null)}>Continue without CV</Button>}
                </>
              )}
            </FormField>
          </FormSection>

          <ApplySocialLinks
            step={3}
            values={{ linkedinUrl, twitterUrl, youtubeUrl, facebookUrl, otherUrl }}
            errors={fieldErrors}
            onChange={(field, value) => {
              socialSetters[field](value);
              clearError(field);
            }}
          />
        </Stagger>

        <AuthError error={apiError ?? fieldErrorSummary(fieldErrors)} />
        {existingAccount && (
          <Link href="/login?next=/teach" className="mt-3 inline-block text-sm font-medium text-primary underline underline-offset-2">
            Log in and continue
          </Link>
        )}

        <Magnetic strength={0.15} className="mt-7 flex w-full">
          <Button type="submit" className={authButton} disabled={submitting}>
            {submitting && <Loader2 className="animate-spin" />}
            {submitting ? "Submitting…" : <>Create account &amp; apply <ArrowRight /></>}
          </Button>
        </Magnetic>
        <p className="mt-4 text-center text-xs leading-relaxed text-muted-foreground">
          By continuing you agree to our <LegalLinks />.
        </p>
      </form>
    </AuthCard>
  );
}
