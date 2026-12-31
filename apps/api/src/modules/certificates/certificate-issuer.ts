import type { CertificateIssuerDto } from "@grslearning/shared";

/** The course a certificate is for: through the enrollment, or directly when
 *  it was issued without an account. A DB constraint requires one of them. */
export function certificateCourse<C>(cert: { enrollment: { course: C } | null; course: C | null }): C {
  return (cert.enrollment?.course ?? cert.course)!;
}

/** Prisma select for a certificate's branding version (null = GRS template). */
export const ISSUER_BRANDING_SELECT = {
  select: {
    issuerName: true,
    logo: true,
    logoAlignment: true,
    signature: true,
    signatureAlignment: true,
    footerAlignment: true,
    signatoryName: true,
    signatoryTitle: true,
    address: true,
    phone: true,
    email: true,
    website: true,
    fontPreset: true,
    alignment: true,
    accentColor: true,
    textColor: true,
    paperColor: true,
    border: true,
    watermark: true,
    watermarkImage: true,
  },
} as const;

type BrandingRow = {
  issuerName: string;
  logo: string;
  logoAlignment: string;
  signature: string;
  signatureAlignment: string;
  footerAlignment: string;
  signatoryName: string;
  signatoryTitle: string;
  address: string;
  phone: string;
  email: string;
  website: string;
  fontPreset: string;
  alignment: string;
  accentColor: string;
  textColor: string;
  paperColor: string;
  border: string;
  watermark: string;
  watermarkImage: string;
} | null | undefined;

export function toIssuer(branding: BrandingRow): CertificateIssuerDto | null {
  if (!branding) return null;
  const { issuerName, ...rest } = branding;
  return { name: issuerName, ...rest };
}
