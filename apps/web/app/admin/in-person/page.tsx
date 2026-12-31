import type { Metadata } from "next";
import { InPersonTraining } from "@/components/shared/in-person-training";

export const metadata: Metadata = { title: "In-person training" };

export default function AdminInPersonPage() {
  return <InPersonTraining />;
}
