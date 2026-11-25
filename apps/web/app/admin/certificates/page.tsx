import type { Metadata } from "next";
import CertificatesImport from "./page-client";

export const metadata: Metadata = { title: "Legacy certificates" };

export default function CertificatesPage() {
  return <CertificatesImport />;
}
