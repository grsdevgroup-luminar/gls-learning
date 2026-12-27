import { Mail, MapPin, Phone } from "lucide-react";
import { CERTIFICATE_CONTACT_EMAIL } from "@/lib/certificate-config";
import { COMPANY_ADDRESS, COMPANY_PHONE } from "@/lib/company";
import { cn } from "@/lib/utils";

/** Head office address, phone and email, as on the About and Contact pages. */
export function ContactDetails({ className }: { className?: string }) {
  const icon = "mt-0.5 size-5 shrink-0 text-primary";
  const link = "text-muted-foreground hover:text-foreground hover:underline";
  return (
    <address className={cn("space-y-5 text-[15px] not-italic text-muted-foreground", className)}>
      <p className="flex gap-3">
        <MapPin aria-hidden className={icon} />
        <span>
          <span className="block font-medium text-foreground">Head office</span>
          {COMPANY_ADDRESS}
        </span>
      </p>
      <p className="flex gap-3">
        <Phone aria-hidden className={icon} />
        <span>
          <span className="block font-medium text-foreground">Phone</span>
          <a href={COMPANY_PHONE.href} className={link}>{COMPANY_PHONE.label}</a>
        </span>
      </p>
      <p className="flex gap-3">
        <Mail aria-hidden className={icon} />
        <span className="min-w-0">
          <span className="block font-medium text-foreground">Email</span>
          <a href={`mailto:${CERTIFICATE_CONTACT_EMAIL}`} className={cn(link, "break-all")}>{CERTIFICATE_CONTACT_EMAIL}</a>
        </span>
      </p>
    </address>
  );
}
