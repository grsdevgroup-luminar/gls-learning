import type { Metadata } from "next";
import Link from "next/link";
import { ArrowRight, ClipboardCheck, MonitorPlay, ShieldCheck } from "lucide-react";
import { AuroraGlow } from "@/components/shared/aurora-glow";
import { ContactDetails } from "@/components/shared/contact-details";
import { Reveal } from "@/components/shared/motion";
import { Section, SectionHeading } from "@/components/shared/section";
import { Button } from "@/components/ui/button";
import { loadStandards } from "./_components/standards-data";
import { StandardsList } from "./_components/standards-list";

export const metadata: Metadata = {
  // Absolute: the storefront layout's plain title drops the "| GRS Learning" template.
  title: { absolute: "About us | GRS Learning" },
  description:
    "GRS Learning is an Australian-based provider of online training in ISO management system standards, with certificates anyone can verify.",
  alternates: { canonical: "/about" },
};

const steps = [
  {
    icon: MonitorPlay,
    title: "Learn online",
    desc: "Work through video lessons and reading at your own pace, and pick up where you left off.",
    tint: "var(--tint-sky)",
  },
  {
    icon: ClipboardCheck,
    title: "Show what you know",
    desc: "Quizzes and assessments check that you understand the material, not just that you watched it.",
    tint: "var(--tint-indigo)",
  },
  {
    icon: ShieldCheck,
    title: "Earn proof that holds up",
    desc: "GRS Learning certificates carry a unique number and a QR code, so an employer or client can check them in seconds.",
    tint: "var(--tint-violet)",
  },
];

export default async function AboutPage() {
  const standards = await loadStandards();

  return (
    <>
      <section className="relative overflow-hidden border-b border-border">
        <AuroraGlow />
        <div className="mx-auto max-w-3xl px-4 py-16 text-center lg:py-20">
          <Reveal>
            <p className="text-eyebrow">About GRS Learning</p>
            <h1 className="text-display mt-4 text-balance text-4xl md:text-5xl lg:text-6xl">
              Know the standard.<br />
              <span className="text-brand-gradient">Prove you know it.</span>
            </h1>
            <p className="mx-auto mt-5 max-w-xl text-lg text-muted-foreground">
              We teach the ISO standards that organisations rely on to manage quality, safety, security and
              the environment, and back that learning with certificates anyone can verify.
            </p>
          </Reveal>
        </div>
      </section>

      <Section innerClassName="grid gap-10 lg:grid-cols-2 lg:gap-16">
        <div>
          <SectionHeading title="Why we do this" />
          <Reveal className="mt-5 space-y-4 text-base leading-relaxed text-muted-foreground">
            <p>
              A management system only works when the people running it understand it. Standards can be dense,
              and it isn&apos;t always clear how a clause applies to the work in front of you.
            </p>
            <p>
              GRS Learning makes that knowledge easier to reach. Our online courses are for people who
              implement, manage or audit management systems, and for anyone starting out in the field.
            </p>
            <p>
              We&apos;re based in Queensland, Australia, and our courses are online, so you can study from
              wherever you work. Organisations can also enrol and support their teams through one account.
            </p>
          </Reveal>
        </div>

        <div>
          <SectionHeading title="Standards we focus on" />
          <StandardsList main={standards.main} more={standards.more} />
        </div>
      </Section>

      <Section tinted>
        <SectionHeading title="From first lesson to verified certificate" />
        <Reveal className="mt-10 grid gap-8 md:grid-cols-3">
          {steps.map((s) => (
            <div key={s.title} className="group" style={{ ["--tile" as string]: s.tint }}>
              <span className="icon-tile size-10">
                <s.icon className="size-[18px]" />
              </span>
              <h3 className="mt-4 font-semibold">{s.title}</h3>
              <p className="mt-1.5 text-[15px] leading-relaxed text-muted-foreground">{s.desc}</p>
            </div>
          ))}
        </Reveal>
      </Section>

      <Section innerClassName="grid items-center gap-10 lg:grid-cols-2 lg:gap-16">
        <div>
          <SectionHeading title="Ready to start?" sub="Find a course for your role, or check a certificate you've been given." />
          <div className="mt-6 flex flex-wrap gap-3">
            <Button render={<Link href="/courses" />} size="lg">
              Browse courses <ArrowRight />
            </Button>
            <Button render={<Link href="/verify" />} size="lg" variant="outline">
              Verify a certificate
            </Button>
          </div>
        </div>
        <ContactDetails />
      </Section>
    </>
  );
}
