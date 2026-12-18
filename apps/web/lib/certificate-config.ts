/**
 * Certificate branding is intentionally centralized here so the temporary
 * GRS Learning values can be replaced without editing the certificate layout.
 * Set these in the web app environment when the final domain and mailbox are
 * approved.
 */
const configuredBaseUrl =
  process.env.NEXT_PUBLIC_CERTIFICATE_BASE_URL?.trim();
const configuredWebsite =
  process.env.NEXT_PUBLIC_CERTIFICATE_WEBSITE?.trim();

// Use the public site for production certificates, including server-rendered PDFs.
// Keep local development links on localhost unless explicitly configured.
const productionVerificationBaseUrl =
  "https://grslearning.com";

export const CERTIFICATE_WEBSITE = configuredWebsite || "https://grslearning.com";
export const CERTIFICATE_CONTACT_EMAIL =
  process.env.NEXT_PUBLIC_CERTIFICATE_CONTACT_EMAIL?.trim() ||
  "training@grslearning.com";

export function certificateVerificationUrl(serial: string): string {
  const baseUrl =
    configuredBaseUrl ||
    (process.env.NODE_ENV === "development"
      ? (typeof window !== "undefined" ? window.location.origin : "http://localhost:3001")
      : productionVerificationBaseUrl);
  return `${baseUrl.replace(/\/+$/, "")}/verify/${encodeURIComponent(serial)}`;
}
