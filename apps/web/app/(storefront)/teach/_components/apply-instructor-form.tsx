"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useRef, useState } from "react";
import { api } from "@/lib/api/endpoints";
import { getApiErrorMessage } from "@/lib/api/errors";
import { useSession } from "@/lib/api/session";
import { useCategories } from "@/lib/api/hooks";
import { Stagger, Magnetic } from "@/components/shared/motion";
import { FormField } from "@/components/shared/form-field";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import {
  Select, SelectContent, SelectItem, SelectTrigger, SelectValue,
} from "@/components/ui/select";
import {
  ArrowRight, Briefcase, CloudUpload, FileText, GraduationCap, Link2, Loader2, Mail, Trash2, Upload, User,
} from "lucide-react";
import { cn } from "@/lib/utils";
import {
  AuthCard,
  AuthError,
  AuthHeading,
  AuthInput,
  FormSection,
  authButton,
  authControl,
  authSelect,
  authTextarea,
  fieldErrorSummary,
  revealFirstError,
  type FormError,
} from "@/components/shared/auth-ui";
import { toast } from "sonner";
import { applyInstructorSchema, MAX_INSTRUCTOR_ABOUT_LENGTH, type InstructorCvUploadDto } from "@grslearning/shared";
import { ApplySocialLinks, type SocialLinkField } from "./apply-social-links";

const OTHER_EXPERTISE = "__other__";
const CV_MAX_BYTES = 5 * 1024 * 1024;
const CV_ACCEPT = ".pdf,.doc,.docx";

type FieldErrors = Partial<Record<keyof ReturnType<typeof buildPayload>, string>>;

function buildPayload(fields: {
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

export function ApplyInstructorForm({ isReapplication = false, rejectionReason }: { isReapplication?: boolean; rejectionReason?: string | null }) {
  const { user } = useSession();
  const router = useRouter();
  const { data: categories = [] } = useCategories();

  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  // Categories load async, so hold "" and fall back to the first one on render.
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
  const [cv, setCv] = useState<InstructorCvUploadDto | null>(null);
  const [uploadingCv, setUploadingCv] = useState(false);
  const cvInputRef = useRef<HTMLInputElement>(null);
  const [submitting, setSubmitting] = useState(false);
  const [fieldErrors, setFieldErrors] = useState<FieldErrors>({});
  const [apiError, setApiError] = useState<FormError>(null);
  const [cvError, setCvError] = useState<string | null>(null);
  const expertiseValue = expertise || categories[0] || "";
  const isCustomExpertise = expertise === OTHER_EXPERTISE;

  const socialSetters: Record<SocialLinkField, (value: string) => void> = {
    linkedinUrl: setLinkedinUrl,
    twitterUrl: setTwitterUrl,
    youtubeUrl: setYoutubeUrl,
    facebookUrl: setFacebookUrl,
    otherUrl: setOtherUrl,
  };

  async function handleCvPicked(file: File | undefined) {
    if (!file) return;
    setCvError(null);
    if (file.size > CV_MAX_BYTES) {
      setCvError(`CV must be under ${Math.floor(CV_MAX_BYTES / (1024 * 1024))} MB`);
      return;
    }
    setUploadingCv(true);
    try {
      const uploaded = await api.uploadInstructorCv(file);
      setCv(uploaded);
    } catch (err) {
      setCvError(getApiErrorMessage(err));
    } finally {
      setUploadingCv(false);
    }
  }

  function handleRemoveCv() {
    if (!cv) return;
    const key = cv.key;
    setCv(null);
    // Best-effort: the form already dropped the reference either way, so a
    // failed cleanup call shouldn't block or alarm the applicant.
    api.deleteInstructorCv(key).catch(() => undefined);
  }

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
    if (!user) {
      toast.error("Please log in first — your application is linked to your account.");
      router.push("/login?next=/teach");
      return;
    }

    const payload = {
      ...buildPayload({
        expertise: isCustomExpertise ? customExpertise : expertiseValue,
        headline,
        bio,
        sampleUrl,
        linkedinUrl,
        twitterUrl,
        youtubeUrl,
        facebookUrl,
        otherUrl,
      }),
      ...(cv ? { cvKey: cv.key, cvName: cv.name, cvSizeLabel: cv.sizeLabel } : {}),
    };
    const result = applyInstructorSchema.safeParse(payload);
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
      await api.applyInstructor(result.data);
      toast.success("Application submitted! 🎉", { description: "We'll review it within 1–2 business days." });
      router.push("/instructor");
    } catch (err) {
      setApiError({ title: "Could not submit your application", message: getApiErrorMessage(err) });
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <AuthCard logo={false}>
      <AuthHeading icon={GraduationCap} title="Apply to teach">
        Approved instructors can publish courses immediately.
      </AuthHeading>

      <form onSubmit={submit} noValidate>
        <Stagger className="space-y-9" gap={0.04}>
          <FormSection step={1} title="Your account" hint="Your application is linked to the account you're signed in with.">
            <div className="grid gap-5 sm:grid-cols-2">
              <FormField label="Full name">
                <AuthInput
                  icon={User}
                  value={user ? user.name : name}
                  onChange={(e) => setName(e.target.value)}
                  placeholder="Alex Morgan"
                  readOnly={!!user}
                  className={user ? "bg-muted/50 text-muted-foreground dark:bg-muted/30" : undefined}
                />
              </FormField>
              <FormField label="Email">
                <AuthInput
                  icon={Mail}
                  type="email"
                  value={user ? user.email : email}
                  onChange={(e) => setEmail(e.target.value)}
                  placeholder="you@example.com"
                  readOnly={!!user}
                  className={user ? "bg-muted/50 text-muted-foreground dark:bg-muted/30" : undefined}
                />
              </FormField>
            </div>
          </FormSection>

          <FormSection step={2} title="Your expertise" hint="Tell reviewers what you'd love to teach.">
            <div className="grid gap-5 sm:grid-cols-2">
              <FormField label="Professional headline" error={fieldErrors.headline}>
                <AuthInput
                  icon={Briefcase}
                  value={headline}
                  onChange={(e) => { setHeadline(e.target.value); clearError("headline"); }}
                  placeholder="e.g. Senior Data Scientist"
                  aria-invalid={!!fieldErrors.headline}
                />
              </FormField>
              <FormField label="Primary expertise" error={fieldErrors.expertise}>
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
            <FormField label="About" error={fieldErrors.bio}>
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
                  aria-describedby="apply-about-count"
                  className={cn(authTextarea, "field-sizing-fixed h-40 max-h-40 overflow-y-auto resize-none pt-8")}
                  aria-invalid={!!fieldErrors.bio}
                />
                <span id="apply-about-count" className="pointer-events-none absolute right-3 top-2 text-xs tabular-nums text-muted-foreground">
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
                  handleCvPicked(e.target.files?.[0]);
                  e.target.value = "";
                }}
              />
              {cv ? (
                <div className="flex flex-wrap items-center gap-3 rounded-xl border bg-background/60 p-3 dark:bg-input/20">
                  <span className="grid size-10 shrink-0 place-items-center rounded-lg bg-primary/10 text-primary">
                    <FileText className="size-5" />
                  </span>
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-sm font-medium">{cv.name}</span>
                    <span className="block text-xs text-muted-foreground">{cv.sizeLabel}</span>
                  </span>
                  <span className="flex gap-1">
                    <Button type="button" variant="ghost" size="sm" disabled={uploadingCv} onClick={() => cvInputRef.current?.click()}>
                      <Upload className="size-4" /> {uploadingCv ? "Uploading…" : "Replace"}
                    </Button>
                    <Button type="button" variant="ghost" size="sm" className="text-destructive hover:text-destructive" onClick={handleRemoveCv}>
                      <Trash2 className="size-4" /> Remove
                    </Button>
                  </span>
                </div>
              ) : (
                <button
                  type="button"
                  disabled={uploadingCv}
                  onClick={() => cvInputRef.current?.click()}
                  className="flex w-full flex-col items-center gap-1.5 rounded-xl border border-dashed border-input bg-background/40 px-4 py-6 text-center transition-colors hover:border-primary/50 hover:bg-primary/5 focus-visible:outline-none focus-visible:ring-3 focus-visible:ring-ring/50 disabled:opacity-60 dark:bg-input/10"
                >
                  <span className="grid size-10 place-items-center rounded-full bg-primary/10 text-primary">
                    <CloudUpload className="size-5" />
                  </span>
                  <span className="text-sm font-medium">{uploadingCv ? "Uploading…" : "Upload your CV"}</span>
                  <span className="text-xs text-muted-foreground">PDF, DOC, or DOCX — up to 5 MB</span>
                </button>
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

        <Magnetic strength={0.15} className="mt-7 flex w-full">
          <Button type="submit" className={authButton} disabled={submitting}>
            {submitting && <Loader2 className="animate-spin" />}
            {submitting ? "Submitting…" : <>Submit application <ArrowRight /></>}
          </Button>
        </Magnetic>
        <p className="mt-4 text-center text-sm text-muted-foreground">
          Already applied?{" "}
          <Link href="/instructor" className="font-semibold text-primary hover:underline">Check your status</Link>
        </p>
      </form>
    </AuthCard>
  );
}
