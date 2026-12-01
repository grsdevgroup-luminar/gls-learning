"use client";

import { FormField } from "@/components/shared/form-field";
import { CountrySelect } from "@/components/shared/country-select";
import { Input } from "@/components/ui/input";
import { formatCountry } from "@/lib/countries";

/** Profile country: pickable while empty, read-only once set (it decides
 *  regional pricing; only admins can change it — the API enforces that). */
export function ProfileCountryField({
  value,
  onChange,
  locked,
}: {
  value: string;
  onChange: (code: string) => void;
  locked: boolean;
}) {
  if (locked) {
    return (
      <FormField
        label="Country"
        hint="Your country sets regional pricing and can't be changed. Contact support if it's wrong."
      >
        <Input value={formatCountry(value)} readOnly className="cursor-not-allowed opacity-60" />
      </FormField>
    );
  }
  return (
    <FormField label="Country" hint="Sets your phone's calling code and regional pricing">
      <CountrySelect value={value} onChange={onChange} />
    </FormField>
  );
}
