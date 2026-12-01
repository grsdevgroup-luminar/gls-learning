import type { Metadata } from "next";
import PartnerMembersClient from "./page-client";

export const metadata: Metadata = { title: "Members" };

export default async function PartnerMembersPage({
  searchParams,
}: {
  searchParams: Promise<{ tab?: string }>;
}) {
  const { tab } = await searchParams;
  return <PartnerMembersClient initialTab={tab === "direct-invites" ? "direct-invites" : "purchases"} />;
}
