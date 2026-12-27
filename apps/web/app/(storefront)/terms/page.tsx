import type { Metadata } from "next";
import { AuroraGlow } from "@/components/shared/aurora-glow";
import { Reveal } from "@/components/shared/motion";
import { Section } from "@/components/shared/section";
import { LAST_UPDATED, PRIVACY, TERMS } from "./_components/legal-content";
import { LegalDocument } from "./_components/legal-document";

export const metadata: Metadata = {
  // Absolute: the storefront layout's plain title drops the "| GRS Learning" template.
  title: { absolute: "Terms & privacy | GRS Learning" },
  description: "The terms for using GRS Learning, and how we handle your personal information.",
  alternates: { canonical: "/terms" },
};

const parts = [
  { id: "terms", title: "Terms of use", sections: TERMS },
  { id: "privacy", title: "Privacy policy", sections: PRIVACY },
];

export default function TermsPage() {
  return (
    <>
      <section className="relative overflow-hidden border-b border-border">
        <AuroraGlow />
        <div className="mx-auto max-w-3xl px-4 py-14 text-center lg:py-16">
          <Reveal>
          <h1 className="text-display text-balance text-4xl md:text-5xl lg:text-6xl">
            Terms <span className="text-brand-gradient">&amp; privacy</span>
          </h1>
          <p className="mx-auto mt-5 max-w-xl text-lg text-muted-foreground">
            What you can expect from us, what we ask of you, and how we look after your information.
          </p>
          <p className="mt-4 text-sm text-muted-foreground">Last updated {LAST_UPDATED}</p>
          </Reveal>
        </div>
      </section>

      <Section innerClassName="pt-0 lg:pt-16">
        <LegalDocument parts={parts} />
      </Section>
    </>
  );
}
