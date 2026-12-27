import type { Metadata } from "next";
import { HelpCenter } from "./_components/help-center";

export const metadata: Metadata = {
  // Absolute: the storefront layout's plain title drops the "| GRS Learning" template.
  title: { absolute: "Help center | GRS Learning" },
  description: "Answers about GRS Learning accounts, payments, courses, certificates and team training.",
  alternates: { canonical: "/help" },
};

export default function HelpPage() {
  return <HelpCenter />;
}
