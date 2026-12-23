import type { Metadata } from "next";
import OrgBillingClient from "./page-client";

export const metadata: Metadata = { title: "Billing" };

export default function OrganizationBillingPage() {
  return <OrgBillingClient />;
}
