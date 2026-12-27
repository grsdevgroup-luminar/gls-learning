import type { Metadata } from "next";
import Link from "next/link";
import { ArrowRight, Building2, GraduationCap, Handshake, Send } from "lucide-react";
import { AuroraGlow } from "@/components/shared/aurora-glow";
import { Reveal, SpotlightCard, Stagger, StaggerItem } from "@/components/shared/motion";
import { Section, SectionHeading } from "@/components/shared/section";
import { Button } from "@/components/ui/button";
import { OpenRoles } from "./_components/open-roles";
import { OPEN_ROLES } from "./_components/open-roles-data";

export const metadata: Metadata = {
  // Absolute: the storefront layout's plain title drops the "| GRS Learning" template.
  title: { absolute: "Careers | GRS Learning" },
  description: "Work with GRS Learning: see open roles, teach a course, become a delivery partner or register your organisation.",
  alternates: { canonical: "/careers" },
};

const waysToWork = [
  {
    icon: GraduationCap,
    title: "Teach a course",
    desc: "Know a standard inside out? Turn your experience into an online course and earn from each sale.",
    href: "/teach",
    action: "Apply to teach",
    tint: "var(--tint-violet)",
  },
  {
    icon: Handshake,
    title: "Become a delivery partner",
    desc: "Introduce people to our training and earn commission when they buy through your link.",
    href: "/partner",
    action: "See the partner programme",
    tint: "var(--tint-emerald)",
  },
];

const orgSteps = [
  { title: "Apply online", desc: "Tell us your organisation's name, its business number and how many learners you have. Use an email that isn't already on a GRS Learning account." },
  { title: "We review it", desc: "We'll email you our decision, usually within 1–2 business days." },
  { title: "Bring your team in", desc: "Once you're approved, log in with a one-time code and invite your people." },
];

const introTips = [
  "The kind of work you're looking for",
  "Your experience, including any standards you've worked with",
  "Where you're based and when you're available",
  "A link to your CV, portfolio or LinkedIn profile",
];

export default function CareersPage() {
  const hiring = OPEN_ROLES.length > 0;
  return (
    <>
      <section className="relative overflow-hidden border-b border-border">
        <AuroraGlow />
        <div className="mx-auto max-w-3xl px-4 py-16 text-center lg:py-20">
          <Reveal>
            <p className="text-eyebrow">Careers</p>
            <h1 className="text-display mt-4 text-balance text-4xl md:text-5xl lg:text-6xl">
              Help people <span className="text-brand-gradient">raise the standard.</span>
            </h1>
            <p className="mx-auto mt-5 max-w-xl text-lg text-muted-foreground">
              Our training helps people make workplaces safer, products better and information more secure.
              Bring your skills and help us do it well.
            </p>
            <Button render={<a href="#open-roles" />} size="lg" className="mt-8">
              {hiring ? "See open roles" : "Work with us"} <ArrowRight className="rotate-90" />
            </Button>
          </Reveal>
        </div>
      </section>

      <Section id="open-roles" className="scroll-mt-16">
        {hiring ? (
          <>
            <SectionHeading title="Open roles" sub="Select a role to see the details and apply." />
            <OpenRoles roles={OPEN_ROLES} />
          </>
        ) : (
          <div className="grid gap-10 lg:grid-cols-2 lg:gap-16">
            <div>
              <SectionHeading
                title="No open roles right now"
                sub="We'd still like to hear from you. Introduce yourself, and we'll know who to talk to when something comes up."
              />
              <Reveal className="mt-6">
                <Button render={<Link href="/contact?topic=careers" />} size="lg">
                  <Send /> Introduce yourself
                </Button>
              </Reveal>
            </div>
            <div>
              <h3 className="text-lg font-semibold">What to tell us</h3>
              <Stagger className="mt-3 border-t border-border">
                {introTips.map((tip, i) => (
                  <StaggerItem key={tip} y={12} className="group flex items-baseline gap-4 border-b border-border py-3.5">
                    <span aria-hidden className="text-sm font-semibold tabular-nums text-primary transition-transform duration-300 group-hover:translate-x-1 motion-reduce:transition-none">{i + 1}</span>
                    <span className="text-muted-foreground transition-colors duration-300 group-hover:text-foreground">{tip}</span>
                  </StaggerItem>
                ))}
              </Stagger>
            </div>
          </div>
        )}
      </Section>

      <Section tinted>
        <SectionHeading title="Other ways to work with us" sub="These are open all year." />
        <Stagger className="mt-8 grid gap-5 md:grid-cols-2">
          {waysToWork.map((w) => (
            <StaggerItem key={w.href}>
              <SpotlightCard className="group h-full rounded-2xl border border-border bg-card shadow-sm">
                <Link
                  href={w.href}
                  style={{ ["--tile" as string]: w.tint }}
                  className="flex h-full flex-col rounded-2xl p-6 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring sm:p-8"
                >
                  <span className="icon-tile size-12"><w.icon aria-hidden className="size-5" /></span>
                  <h3 className="mt-5 text-xl font-semibold">{w.title}</h3>
                  <p className="mt-2 flex-1 leading-relaxed text-muted-foreground">{w.desc}</p>
                  <span className="mt-5 inline-flex items-center gap-1.5 text-sm font-medium text-primary">
                    {w.action}
                    <ArrowRight aria-hidden className="size-4 transition-transform group-hover:translate-x-1" />
                  </span>
                </Link>
              </SpotlightCard>
            </StaggerItem>
          ))}
        </Stagger>

        <Reveal className="mt-5">
          <SpotlightCard className="rounded-2xl border border-border bg-card shadow-sm">
            <div id="organisations" className="grid scroll-mt-24 gap-8 p-6 sm:p-8 lg:grid-cols-2 lg:gap-16">
              <div style={{ ["--tile" as string]: "var(--tint-violet)" }}>
                <span className="icon-tile size-12"><Building2 aria-hidden className="size-5" /></span>
                <h3 className="mt-5 text-xl font-semibold">Register your organisation</h3>
                <p className="mt-2 leading-relaxed text-muted-foreground">
                  Train your team in one place. Invite your people, follow their progress and create your own courses,
                  with certificates that carry your logo. You start on a free plan and can upgrade as your team grows.
                </p>
                <div className="mt-6 flex flex-wrap items-center gap-x-5 gap-y-3">
                  <Button render={<Link href="/signup?type=organization" />}>
                    Register your organisation <ArrowRight />
                  </Button>
                  <Link href="/contact" className="text-sm font-medium text-primary underline-offset-4 hover:underline">
                    Ask a question first
                  </Link>
                </div>
              </div>
              <Stagger className="space-y-6">
                {orgSteps.map((step, i) => (
                  <StaggerItem key={step.title} y={12} className="relative flex gap-4">
                    {i < orgSteps.length - 1 && (
                      <span
                        aria-hidden
                        className="absolute -bottom-6 left-[15px] top-8 w-0.5"
                        style={{ background: `linear-gradient(var(--aurora-${i + 1}), var(--aurora-${i + 2}))` }}
                      />
                    )}
                    <span aria-hidden className="grid size-8 shrink-0 place-items-center rounded-full border border-border bg-card text-sm font-semibold tabular-nums text-primary">{i + 1}</span>
                    <div>
                      <h4 className="font-semibold">{step.title}</h4>
                      <p className="mt-1 leading-relaxed text-muted-foreground">{step.desc}</p>
                    </div>
                  </StaggerItem>
                ))}
              </Stagger>
            </div>
          </SpotlightCard>
        </Reveal>
      </Section>
    </>
  );
}
