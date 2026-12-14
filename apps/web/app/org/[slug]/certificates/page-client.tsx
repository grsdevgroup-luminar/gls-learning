"use client";

import { useEffect, useRef, useState, type CSSProperties, type ReactNode } from "react";
import { useParams } from "next/navigation";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import {
  CERTIFICATE_BRANDING_LIMITS,
  CERTIFICATE_DEFAULT_ACCENT,
  CERTIFICATE_DEFAULT_TEXT,
  CERTIFICATE_DEFAULT_PAPER,
  CERTIFICATE_MIN_ACCENT_CONTRAST,
  CERTIFICATE_MIN_PAPER_CONTRAST,
  certificateAccentContrast,
  certificatePaperContrast,
  type CertificateAlignment,
  type CertificateBorder,
  type CertificateFontPreset,
  type CertificatePosition,
  type CertificateWatermark,
  OrgCertificateBrandingSchema,
  type OrgCertificateBrandingInput,
  type OrgCertificateBrandingStateDto,
} from "@grslearning/shared";
import { orgApi } from "@/lib/api/endpoints";
import { getApiErrorMessage } from "@/lib/api/errors";
import { CertificateTemplate } from "@/components/shared/certificate-template";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Skeleton } from "@/components/ui/skeleton";
import { Award, ImageUp, Loader2, Lock, Trash2 } from "lucide-react";
import { encodeCertificateImage } from "./image-encode";

const EMPTY: OrgCertificateBrandingInput = {
  issuerName: "",
  logo: "",
  signature: "",
  signatoryName: "",
  signatoryTitle: "",
  address: "",
  phone: "",
  email: "",
  website: "",
  fontPreset: "classic",
  alignment: "left",
  logoAlignment: "center",
  signatureAlignment: "left",
  footerAlignment: "left",
  accentColor: CERTIFICATE_DEFAULT_ACCENT,
  textColor: CERTIFICATE_DEFAULT_TEXT,
  paperColor: CERTIFICATE_DEFAULT_PAPER,
  border: "double",
  watermark: "none",
  watermarkImage: "",
};

type TextField = "issuerName" | "signatoryName" | "signatoryTitle" | "address" | "phone" | "email" | "website";

const FONT_OPTIONS: { value: CertificateFontPreset; label: string; sample: string }[] = [
  { value: "classic", label: "Classic", sample: '"Times New Roman", serif' },
  { value: "modern", label: "Modern", sample: '"Montserrat", sans-serif' },
  { value: "elegant", label: "Elegant", sample: '"Playfair Display", serif' },
  { value: "formal", label: "Formal", sample: '"EB Garamond", serif' },
];

const ALIGN_OPTIONS: { value: CertificateAlignment; label: string }[] = [
  { value: "left", label: "Left" },
  { value: "center", label: "Centered" },
];

const POSITION_OPTIONS: { value: CertificatePosition; label: string }[] = [
  { value: "left", label: "Left" },
  { value: "center", label: "Centre" },
  { value: "right", label: "Right" },
];

const BORDER_OPTIONS: { value: CertificateBorder; label: string; hint: string }[] = [
  { value: "double", label: "Double", hint: "Two lines" },
  { value: "simple", label: "Simple", hint: "One fine line" },
  { value: "none", label: "None", hint: "No frame" },
];

const WATERMARK_OPTIONS: { value: CertificateWatermark; label: string; hint: string }[] = [
  { value: "logo", label: "Our logo", hint: "Your logo, faded" },
  { value: "custom", label: "Custom image", hint: "Upload a watermark" },
  { value: "none", label: "None", hint: "Plain paper" },
];

/** Tested accent colours (readable on every page swatch). */
const ACCENT_SWATCHES = ["#303030", "#1f3a93", "#0f5132", "#7a1f1f", "#5b2bd6", "#8a5a00"];
/** Pale page colours: GRS grey, white, ivory, cream, mist, sage, blush. */
const PAPER_SWATCHES = ["#e9e9e9", "#ffffff", "#fbf7ee", "#f5eedc", "#eef3f8", "#eef5ef", "#f8eeee"];

const isHex = (v: string) => /^#[0-9a-f]{6}$/i.test(v);

const TEXT_FIELDS: { key: TextField; label: string; placeholder: string; optional?: boolean }[] = [
  { key: "issuerName", label: "Organization name", placeholder: "Acme Safety Institute" },
  { key: "signatoryName", label: "Signatory name", placeholder: "Jane Doe" },
  { key: "signatoryTitle", label: "Signatory title", placeholder: "Head of Training" },
  { key: "address", label: "Address", placeholder: "Level 2, 10 Example Street, City, Country", optional: true },
  { key: "phone", label: "Phone", placeholder: "+61 1300 000 000", optional: true },
  { key: "email", label: "Email", placeholder: "training@example.com", optional: true },
  { key: "website", label: "Website", placeholder: "example.com", optional: true },
];

export default function OrgCertificatesClient() {
  const { slug } = useParams<{ slug: string }>();
  const { data, isLoading } = useQuery({
    queryKey: ["org", slug, "certificate-branding"],
    queryFn: () => orgApi.certificateBranding(slug),
    enabled: !!slug,
  });

  if (isLoading || !data) {
    return (
      <div className="space-y-4 p-6 md:p-8">
        <Skeleton className="h-8 w-64" />
        <Skeleton className="h-96 w-full" />
      </div>
    );
  }

  if (!data.enabled) {
    return (
      <div className="p-6 md:p-8">
        <Card>
          <CardContent className="flex flex-col items-center gap-3 py-12 text-center">
            <Lock className="h-8 w-8 text-muted-foreground" />
            <h1 className="text-lg font-semibold">Custom certificates aren&apos;t enabled</h1>
            <p className="max-w-md text-sm text-muted-foreground">
              Contact GRS Learning to issue certificates with your organization&apos;s logo and details.
            </p>
          </CardContent>
        </Card>
      </div>
    );
  }

  return <BrandingEditor slug={slug} state={data} />;
}

function BrandingEditor({ slug, state }: { slug: string; state: OrgCertificateBrandingStateDto }) {
  const qc = useQueryClient();
  // Seeded once from the saved version (or blank).
  const [form, setForm] = useState<OrgCertificateBrandingInput>(() => {
    if (!state.current) return EMPTY;
    const { id: _id, createdAt: _createdAt, ...saved } = state.current;
    return saved;
  });
  const [errors, setErrors] = useState<Partial<Record<keyof OrgCertificateBrandingInput, string>>>({});

  const save = useMutation({
    mutationFn: (body: OrgCertificateBrandingInput) => orgApi.saveCertificateBranding(slug, body),
    onSuccess: (next) => {
      qc.setQueryData(["org", slug, "certificate-branding"], next);
      toast.success("Certificate branding saved. New certificates will use it.");
    },
    onError: (err) => toast.error(getApiErrorMessage(err)),
  });

  const set =<K extends keyof OrgCertificateBrandingInput>(key: K, value: OrgCertificateBrandingInput[K]) => {
    setForm((f) => (f ? { ...f, [key]: value } : f));
    setErrors((e) => ({ ...e, [key]: undefined }));
  };

  const submit = () => {
    const parsed = OrgCertificateBrandingSchema.safeParse(form);
    if (!parsed.success) {
      const next: Partial<Record<keyof OrgCertificateBrandingInput, string>> = {};
      for (const issue of parsed.error.issues) {
        const key = issue.path[0] as keyof OrgCertificateBrandingInput;
        next[key] ??= issue.message;
      }
      setErrors(next);
      toast.error("Please fix the highlighted fields.");
      return;
    }
    save.mutate(parsed.data);
  };

  return (
    <div className="space-y-6 p-6 md:p-8">
      <div>
        <h1 className="flex items-center gap-2 text-2xl font-bold tracking-tight">
          <Award className="h-6 w-6" /> Certificate branding
        </h1>
        <p className="mt-1 text-sm text-muted-foreground">
          Certificates for your organization&apos;s own courses show this logo, signatory and contact
          details, with no GRS Learning logo, watermark, link or QR code. Changes apply to
          certificates issued after you save; earlier certificates keep the branding they were issued with.
        </p>
        <p className="mt-1 text-sm text-muted-foreground">
          The &ldquo;certified by &hellip; for Training of &hellip;&rdquo; line comes from each course&apos;s
          Certificate fields in the course builder. New courses start with your organization&apos;s name as
          &ldquo;Certified by&rdquo;; change it if a course is accredited by another body.
        </p>
        {!state.current && (
          <p className="mt-2 text-sm text-warning">
            Until you save, your courses keep issuing the standard GRS Learning certificate.
          </p>
        )}
      </div>

      <div className="grid gap-6 xl:grid-cols-[minmax(0,1fr)_minmax(0,1fr)]">
        <Card>
          <CardHeader>
            <CardTitle className="text-base">Details</CardTitle>
          </CardHeader>
          <CardContent className="space-y-4">
            <div className="grid gap-4 sm:grid-cols-2">
              <ImageField
                id="cert-logo"
                label="Logo"
                hint="Optional. A transparent PNG or SVG works best."
                value={form.logo}
                error={errors.logo}
                onChange={(v) => set("logo", v)}
              />
              <ImageField
                id="cert-signature"
                label="Signature"
                hint="Optional. Sign on white paper or use a transparent image."
                removeWhite
                value={form.signature}
                error={errors.signature}
                onChange={(v) => set("signature", v)}
              />
            </div>
            <div className="grid gap-4 sm:grid-cols-2">
              <ChoiceGroup label="Logo position" value={form.logoAlignment} onChange={(v) => set("logoAlignment", v)} columns={3}>
                {POSITION_OPTIONS.map((o) => ({ value: o.value, content: <span className="text-sm">{o.label}</span> }))}
              </ChoiceGroup>
              <ChoiceGroup label="Signature position" value={form.signatureAlignment} onChange={(v) => set("signatureAlignment", v)} columns={3}>
                {POSITION_OPTIONS.map((o) => ({ value: o.value, content: <span className="text-sm">{o.label}</span> }))}
              </ChoiceGroup>
              <ChoiceGroup label="Footer position" value={form.footerAlignment} onChange={(v) => set("footerAlignment", v)} columns={3}>
                {POSITION_OPTIONS.map((o) => ({ value: o.value, content: <span className="text-sm">{o.label}</span> }))}
              </ChoiceGroup>
            </div>

            {TEXT_FIELDS.map((f) => (
              <div key={f.key} className="space-y-1.5">
                <div className="flex items-baseline justify-between gap-2">
                  <Label htmlFor={`cert-${f.key}`}>
                    {f.label}
                    {f.optional && <span className="ml-1 text-xs font-normal text-muted-foreground">(optional)</span>}
                  </Label>
                  <span className="text-xs text-muted-foreground">
                    {form[f.key].length}/{CERTIFICATE_BRANDING_LIMITS[f.key]}
                  </span>
                </div>
                <Input
                  id={`cert-${f.key}`}
                  value={form[f.key]}
                  maxLength={CERTIFICATE_BRANDING_LIMITS[f.key]}
                  placeholder={f.placeholder}
                  aria-invalid={!!errors[f.key]}
                  onChange={(e) => set(f.key, e.target.value)}
                />
                {errors[f.key] && <p className="text-xs text-destructive">{errors[f.key]}</p>}
              </div>
            ))}

            <div className="space-y-4 border-t pt-4">
              <h2 className="text-sm font-semibold">Style</h2>

              <ChoiceGroup label="Font" value={form.fontPreset} onChange={(v) => set("fontPreset", v)} columns={4}>
                {FONT_OPTIONS.map((o) => ({
                  value: o.value,
                  content: (
                    <>
                      <span className="block text-2xl leading-none" style={{ fontFamily: o.sample }}>Aa</span>
                      <span className="mt-1 block text-xs">{o.label}</span>
                    </>
                  ),
                }))}
              </ChoiceGroup>

              <ChoiceGroup label="Text alignment" value={form.alignment} onChange={(v) => set("alignment", v)} columns={2}>
                {ALIGN_OPTIONS.map((o) => ({ value: o.value, content: <span className="text-sm">{o.label}</span> }))}
              </ChoiceGroup>

              <ColourField
                id="cert-paper"
                label="Page colour"
                hint="The certificate's background. Pale colours keep the text easy to read."
                value={form.paperColor}
                swatches={PAPER_SWATCHES}
                fallback={CERTIFICATE_DEFAULT_PAPER}
                error={errors.paperColor}
                problem={
                  isHex(form.paperColor) && certificatePaperContrast(form.paperColor) < CERTIFICATE_MIN_PAPER_CONTRAST
                    ? "That page colour is too dark for the text. Pick a lighter one."
                    : null
                }
                onChange={(v) => set("paperColor", v)}
              />

              <ColourField
                id="cert-accent"
                label="Accent colour"
                hint="The heading, the learner's name, the course title and the frame."
                value={form.accentColor}
                swatches={ACCENT_SWATCHES}
                fallback={CERTIFICATE_DEFAULT_ACCENT}
                error={errors.accentColor}
                problem={
                  isHex(form.accentColor) &&
                  certificateAccentContrast(
                    form.accentColor,
                    isHex(form.paperColor) ? form.paperColor : CERTIFICATE_DEFAULT_PAPER,
                  ) < CERTIFICATE_MIN_ACCENT_CONTRAST
                    ? "That colour is too light to read on this page colour. Pick a darker one."
                    : null
                }
                onChange={(v) => set("accentColor", v)}
              />

              <ColourField
                id="cert-text"
                label="Text colour"
                hint="All other details: the intro lines, certificate details, signatory and footer."
                value={form.textColor}
                swatches={ACCENT_SWATCHES}
                fallback={CERTIFICATE_DEFAULT_TEXT}
                error={errors.textColor}
                problem={
                  isHex(form.textColor) &&
                  certificateAccentContrast(
                    form.textColor,
                    isHex(form.paperColor) ? form.paperColor : CERTIFICATE_DEFAULT_PAPER,
                  ) < CERTIFICATE_MIN_ACCENT_CONTRAST
                    ? "That text colour is too light to read on this page colour. Pick a darker one."
                    : null
                }
                onChange={(v) => set("textColor", v)}
              />

              <ChoiceGroup label="Frame" value={form.border} onChange={(v) => set("border", v)} columns={3}>
                {BORDER_OPTIONS.map((o) => ({
                  value: o.value,
                  content: (
                    <>
                      <span className="block text-sm">{o.label}</span>
                      <span className="block text-[11px] text-muted-foreground">{o.hint}</span>
                    </>
                  ),
                }))}
              </ChoiceGroup>

              <ChoiceGroup label="Watermark" value={form.watermark} onChange={(v) => set("watermark", v)} columns={3}>
                {WATERMARK_OPTIONS.map((o) => ({
                  value: o.value,
                  content: (
                    <>
                      <span className="block text-sm">{o.label}</span>
                      <span className="block text-[11px] text-muted-foreground">{o.hint}</span>
                    </>
                  ),
                }))}
              </ChoiceGroup>
              {form.watermark === "logo" && !form.logo && (
                <p className="text-xs text-warning">Upload your logo above to use it as the watermark.</p>
              )}
              {form.watermark === "custom" && (
                <ImageField
                  id="cert-watermark"
                  label="Watermark image"
                  hint="Shown large and faded behind the text. Simple shapes work best."
                  value={form.watermarkImage}
                  error={errors.watermarkImage}
                  onChange={(v) => set("watermarkImage", v)}
                />
              )}
            </div>

            <div className="flex justify-end">
              <Button onClick={submit} disabled={save.isPending}>
                {save.isPending && <Loader2 className="animate-spin" />}
                {save.isPending ? "Saving…" : "Save branding"}
              </Button>
            </div>
          </CardContent>
        </Card>

        <Card className="self-start xl:sticky xl:top-4">
          <CardHeader>
            <CardTitle className="text-base">Preview</CardTitle>
          </CardHeader>
          <CardContent>
            <BrandingPreview branding={form} />
          </CardContent>
        </Card>
      </div>
    </div>
  );
}

/** Single-choice card buttons (a radio group). */
function ChoiceGroup<T extends string>({
  label,
  value,
  onChange,
  columns,
  children,
}: {
  label: string;
  value: T;
  onChange: (value: T) => void;
  columns: 2 | 3 | 4;
  children: { value: T; content: ReactNode }[];
}) {
  return (
    <div className="space-y-1.5">
      <Label>{label}</Label>
      <div
        role="radiogroup"
        aria-label={label}
        className={
          columns === 4
            ? "grid grid-cols-2 gap-2 sm:grid-cols-4"
            : columns === 3
              ? "grid grid-cols-3 gap-2"
              : "grid grid-cols-2 gap-2"
        }
      >
        {children.map((o) => {
          const selected = o.value === value;
          return (
            <button
              key={o.value}
              type="button"
              role="radio"
              aria-checked={selected}
              onClick={() => onChange(o.value)}
              className={`rounded-lg border p-2.5 text-center transition ${
                selected ? "border-primary bg-primary/5 ring-1 ring-primary" : "hover:border-primary/50"
              }`}
            >
              {o.content}
            </button>
          );
        })}
      </div>
    </div>
  );
}

/** Swatches plus a free colour picker; unreadable colours are flagged live. */
function ColourField({
  id,
  label,
  hint,
  value,
  swatches,
  fallback,
  error,
  problem,
  onChange,
}: {
  id: string;
  label: string;
  hint: string;
  value: string;
  swatches: string[];
  fallback: string;
  error?: string;
  problem: string | null;
  onChange: (value: string) => void;
}) {
  const message = error ?? problem;
  return (
    <div className="space-y-1.5">
      <Label htmlFor={id}>{label}</Label>
      <p className="text-xs text-muted-foreground">{hint}</p>
      <div className="flex flex-wrap items-center gap-2">
        {swatches.map((c) => (
          <button
            key={c}
            type="button"
            aria-label={`Use ${c}`}
            aria-pressed={value.toLowerCase() === c}
            onClick={() => onChange(c)}
            className={`size-7 rounded-full border-2 shadow-[inset_0_0_0_1px_rgb(0_0_0/0.12)] transition ${
              value.toLowerCase() === c ? "border-foreground" : "border-transparent"
            }`}
            style={{ backgroundColor: c }}
          />
        ))}
        <input
          id={id}
          type="color"
          value={isHex(value) ? value : fallback}
          onChange={(e) => onChange(e.target.value)}
          className="h-8 w-10 cursor-pointer rounded border bg-transparent"
          aria-label={`Pick a custom ${label.toLowerCase()}`}
        />
        <Input
          value={value}
          maxLength={7}
          onChange={(e) => onChange(e.target.value.trim())}
          className="h-8 w-28 font-mono text-xs"
          aria-label={`${label} hex`}
          aria-invalid={!!message}
        />
      </div>
      {message && <p className="text-xs text-destructive">{message}</p>}
    </div>
  );
}

function ImageField({
  id,
  label,
  hint,
  value,
  error,
  removeWhite = false,
  onChange,
}: {
  id: string;
  label: string;
  hint: string;
  value: string;
  error?: string;
  removeWhite?: boolean;
  onChange: (value: string) => void;
}) {
  const inputRef = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState(false);

  const pick = async (file: File | undefined) => {
    if (!file) return;
    setBusy(true);
    try {
      onChange(await encodeCertificateImage(file, { removeWhite }));
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Couldn't read that image.");
    } finally {
      setBusy(false);
      if (inputRef.current) inputRef.current.value = "";
    }
  };

  return (
    <div className="space-y-1.5">
      <Label htmlFor={id}>{label}</Label>
      <button
        type="button"
        onClick={() => inputRef.current?.click()}
        className="flex h-44 w-full items-center justify-center overflow-hidden rounded-lg border border-dashed bg-[#efefef] p-3 transition hover:border-primary"
        aria-describedby={`${id}-hint`}
      >
        {busy ? (
          <Loader2 className="h-5 w-5 animate-spin text-muted-foreground" />
        ) : value ? (
          // eslint-disable-next-line @next/next/no-img-element -- data URL preview
          <img src={value} alt={`${label} preview`} className="h-full w-full object-contain" />
        ) : (
          <span className="flex flex-col items-center gap-1 text-xs text-muted-foreground">
            <ImageUp className="h-5 w-5" /> Upload {label.toLowerCase()}
          </span>
        )}
      </button>
      <input
        ref={inputRef}
        id={id}
        type="file"
        accept="image/png,image/jpeg,image/webp,image/svg+xml"
        className="sr-only"
        onChange={(e) => void pick(e.target.files?.[0])}
      />
      {value && !busy && (
        <div className="flex gap-1">
          <Button type="button" variant="ghost" size="sm" onClick={() => inputRef.current?.click()}>
            Replace
          </Button>
          <Button
            type="button"
            variant="ghost"
            size="sm"
            className="text-destructive hover:text-destructive"
            onClick={() => onChange("")}
          >
            <Trash2 /> Remove
          </Button>
        </div>
      )}
      <p id={`${id}-hint`} className="text-xs leading-relaxed text-muted-foreground">{hint}</p>
      {error && <p className="text-xs text-destructive">{error}</p>}
    </div>
  );
}

/** Sample learner data on the real template, scaled to the card width. */
function BrandingPreview({ branding }: { branding: OrgCertificateBrandingInput }) {
  const frameRef = useRef<HTMLDivElement>(null);
  const [scale, setScale] = useState(0.5);

  useEffect(() => {
    const frame = frameRef.current;
    if (!frame) return;
    const resize = () => setScale(Math.min(1, frame.clientWidth / 793.7));
    resize();
    const observer = new ResizeObserver(resize);
    observer.observe(frame);
    return () => observer.disconnect();
  }, []);

  const style = { "--certificate-card-scale": scale, height: `${1122.5 * scale}px` } as CSSProperties;

  return (
    <div ref={frameRef} className="certificate-dialog-frame" style={style}>
      <CertificateTemplate
        variant="small"
        data={{
          studentName: "Sample Learner",
          courseName: "Your Course Title",
          certificateNumber: "CERT-XXXXXXXXXXXX",
          uniqueId: "XXXXXXXX",
          courseNumber: "C-0000",
          courseStartDate: "01/01/2027",
          courseEndDate: "01/05/2027",
          issueDate: "01/06/2027",
          verificationUrl: "https://grslearning.com/verify",
          // Real certificates take these from each course's Certificate fields.
          certifiedBy: "Certifying Body",
          certifiedFor: "Your Course's Training Area",
          issuer: {
            name: branding.issuerName || "Organization name",
            logo: branding.logo,
            logoAlignment: branding.logoAlignment,
            signature: branding.signature,
            signatureAlignment: branding.signatureAlignment,
            footerAlignment: branding.footerAlignment,
            signatoryName: branding.signatoryName || "Signatory name",
            signatoryTitle: branding.signatoryTitle || "Signatory title",
            address: branding.address,
            phone: branding.phone,
            email: branding.email,
            website: branding.website,
            fontPreset: branding.fontPreset,
            alignment: branding.alignment,
            // Preview the last readable colour while an invalid one is typed.
            accentColor: isHex(branding.accentColor) ? branding.accentColor : CERTIFICATE_DEFAULT_ACCENT,
            textColor: isHex(branding.textColor) ? branding.textColor : CERTIFICATE_DEFAULT_TEXT,
            paperColor: isHex(branding.paperColor) ? branding.paperColor : CERTIFICATE_DEFAULT_PAPER,
            border: branding.border,
            watermark: branding.watermark,
            watermarkImage: branding.watermarkImage,
          },
        }}
      />
    </div>
  );
}
