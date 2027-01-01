import type { Metadata } from "next";
import { Suspense } from "react";
import OrganizationsClient from "./page-client";

export const metadata: Metadata = { title: "Organizations" };

export default function OrganizationsPage() {
  return (
    <Suspense>
      <OrganizationsClient />
    </Suspense>
  );
}
