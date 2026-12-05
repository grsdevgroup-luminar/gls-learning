import type { Metadata } from "next";
import OrgAuthoringClient from "./page-client";

export const metadata: Metadata = { title: "My courses" };

export default function OrgAuthoringPage() {
  return <OrgAuthoringClient />;
}
