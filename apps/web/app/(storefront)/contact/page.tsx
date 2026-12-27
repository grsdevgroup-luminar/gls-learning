import type { Metadata } from "next";
import Link from "next/link";
import { ArrowRight } from "lucide-react";
import { AuroraGlow } from "@/components/shared/aurora-glow";
import { ContactDetails } from "@/components/shared/contact-details";
import { Reveal } from "@/components/shared/motion";
import { Section } from "@/components/shared/section";
import { ContactForm } from "./_components/contact-form";

export const metadata: Metadata = {
  // Absolute: the storefront layout's plain title drops the "| GRS Learning" template.
  title: { absolute: "Contact us | GRS Learning" },
  description: "Ask GRS Learning about ISO training, team enrolments, certificates or payments.",
  alternates: { canonical: "/contact" },
};

const quickLinks = [
  { href: "/help", label: "Help center" },
  { href: "/verify", label: "Verify a certificate" },
  { href: "/courses", label: "Browse courses" },
  { href: "/partner", label: "Become a delivery partner" },
];

export default async function ContactPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  // Set by links on the About page (?standard=) and Careers page (?topic=careers&role=).
  const params = await searchParams;
  const text = (key: string) => {
    const value = params[key];
    return typeof value === "string" ? value.trim().slice(0, 100) : "";
  };
  const standard = text("standard");
  const role = text("role");
  const careers = text("topic") === "careers";
  let message = "";
  if (careers && role) message = `I'd like to apply for the ${role} role.\n\nMy experience:\n\nLink to my CV or profile: `;
  else if (careers) message = "The work I'm looking for:\n\nMy experience:\n\nLink to my CV or profile: ";
  else if (standard) message = `I'd like to know about training for ${standard}.`;

  return (
    <>
      <section className="relative overflow-hidden border-b border-border">
        <AuroraGlow />
        <div className="mx-auto max-w-3xl px-4 py-14 text-center lg:py-16">
          <Reveal>
            <h1 className="text-display text-balance text-4xl md:text-5xl lg:text-6xl">
              Questions? <span className="text-brand-gradient">Ask us.</span>
            </h1>
            <p className="mx-auto mt-5 max-w-xl text-lg text-muted-foreground">
              Choosing a course, training a team or checking a certificate: tell us what you need and
              we&apos;ll reply by email.
            </p>
          </Reveal>
        </div>
      </section>

      <Section innerClassName="grid gap-12 lg:grid-cols-[1.4fr_1fr] lg:gap-16">
        <ContactForm key={message} initialTopic={careers ? "Careers" : undefined} initialMessage={message} />
        <Reveal className="lg:pt-2">
          <h2 className="text-2xl font-bold tracking-tight">Other ways to reach us</h2>
          <ContactDetails className="mt-6" />
          <h2 className="mt-10 border-t border-border pt-8 text-base font-semibold">Quick links</h2>
          <ul className="mt-3 space-y-2.5 text-[15px]">
            {quickLinks.map((l) => (
              <li key={l.href}>
                <Link href={l.href} className="group inline-flex items-center gap-1.5 text-muted-foreground transition-colors hover:text-primary">
                  {l.label}
                  <ArrowRight aria-hidden className="size-4 transition-transform group-hover:translate-x-1" />
                </Link>
              </li>
            ))}
          </ul>
        </Reveal>
      </Section>
    </>
  );
}
