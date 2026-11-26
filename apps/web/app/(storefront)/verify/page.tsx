import type { Metadata } from "next";
import VerifySearch from "./verify-search";

export const metadata: Metadata = { title: "Verify a certificate" };

export default function VerifyPage() {
  return <VerifySearch />;
}
