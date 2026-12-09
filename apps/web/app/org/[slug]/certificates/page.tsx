import type { Metadata } from "next";
import OrgCertificatesClient from "./page-client";

export const metadata: Metadata = { title: "Certificate branding" };

export default function OrgCertificatesPage() {
  return <OrgCertificatesClient />;
}
