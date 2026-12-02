"use client";

import { Reveal, Stagger } from "@/components/shared/motion";
import { FormField } from "@/components/shared/form-field";
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from "@/components/ui/card";
import { ProfileCountryField } from "@/components/shared/profile-country-field";
import { PhoneInput } from "@/components/shared/phone-input";

// Contact is stored on the User record; the profile header saves it together
// with the instructor fields.
export function ContactCard({
  country,
  phone,
  locked,
  onCountryChange,
  onPhoneChange,
}: {
  country: string;
  phone: string;
  locked: boolean;
  onCountryChange: (value: string) => void;
  onPhoneChange: (value: string) => void;
}) {
  return (
    <Reveal y={20} delay={0.09}>
      <Card>
        <CardHeader>
          <CardTitle className="text-base">Contact</CardTitle>
          <CardDescription>Used for account security Email reminders — not shown publicly.</CardDescription>
        </CardHeader>
        <CardContent className="space-y-4">
          <Stagger className="grid gap-4 sm:grid-cols-2" gap={0.05}>
            <ProfileCountryField
              value={country}
              onChange={onCountryChange}
              locked={locked}
            />
            <FormField label="Phone" hint="For SMS reminders">
              <PhoneInput country={country} value={phone} onChange={onPhoneChange} />
            </FormField>
          </Stagger>
        </CardContent>
      </Card>
    </Reveal>
  );
}
