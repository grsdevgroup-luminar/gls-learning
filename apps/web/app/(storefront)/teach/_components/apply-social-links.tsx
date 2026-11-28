import { Link2 } from "lucide-react";
import { FormField } from "@/components/shared/form-field";
import { AuthInput, FormSection } from "@/components/shared/auth-ui";

export type SocialLinkField = "linkedinUrl" | "twitterUrl" | "youtubeUrl" | "facebookUrl" | "otherUrl";

const fields: { key: SocialLinkField; label: string; placeholder: string; wide?: boolean }[] = [
  { key: "linkedinUrl", label: "LinkedIn", placeholder: "https://linkedin.com/in/username" },
  { key: "twitterUrl", label: "Twitter / X", placeholder: "https://x.com/username" },
  { key: "youtubeUrl", label: "YouTube", placeholder: "https://youtube.com/@username" },
  { key: "facebookUrl", label: "Facebook", placeholder: "https://facebook.com/username" },
  { key: "otherUrl", label: "Another link of your choice", placeholder: "https://yourwebsite.com", wide: true },
];

/** Must render inside a <Stagger> (its FormFields are stagger items). */
export function ApplySocialLinks({
  step,
  values,
  errors,
  onChange,
}: {
  step: number;
  values: Record<SocialLinkField, string>;
  errors: Partial<Record<SocialLinkField, string>>;
  onChange: (field: SocialLinkField, value: string) => void;
}) {
  return (
    <FormSection
      step={step}
      title="Social & portfolio links"
      hint="Optional — help learners and reviewers find you elsewhere."
    >
      <div className="grid gap-5 sm:grid-cols-2">
        {fields.map(({ key, label, placeholder, wide }) => (
          <FormField key={key} label={label} error={errors[key]} className={wide ? "sm:col-span-2" : undefined}>
            <AuthInput
              icon={Link2}
              type="url"
              inputMode="url"
              value={values[key]}
              onChange={(e) => onChange(key, e.target.value)}
              placeholder={placeholder}
              aria-invalid={!!errors[key]}
            />
          </FormField>
        ))}
      </div>
    </FormSection>
  );
}
