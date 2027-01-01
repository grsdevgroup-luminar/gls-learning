'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { motion, useReducedMotion, useScroll } from 'framer-motion';
import { ArrowRight, ArrowUp, ArrowUpRight, ShieldCheck } from 'lucide-react';
import { Logo } from '@/components/shared/logo';
import { Stagger, StaggerItem } from '@/components/shared/motion';
import { useSession } from '@/lib/api/session';
import { useQuery } from '@tanstack/react-query';
import { api } from '@/lib/api/endpoints';

const cols = [
  {
    title: 'Platform',
    links: [
      ['Browse courses', '/courses'],
      ['Teach on GRS Learning', '/teach'],
      ['Register your organization', '/signup?type=organization'],
      ['Become a delivery partner', '/partner'],
      ['Student dashboard', '/dashboard']
    ],
  },
  {
    title: 'Company',
    links: [
      ['About', '/about'],
      ['Careers', '/careers'],
      ['Blog', '/blog'],
    ],
  },
  {
    title: 'Support',
    links: [
      ['Verify a certificate', '/verify'],
      ['Help center', '/help'],
      ['Contact', '/contact'],
      ['Terms & privacy', '/terms'],
    ],
  },
];

const MAX_FOOTER_COURSES = 5;

/** The home page's "Popular right now" courses: the admin's picks
 *  (Admin → Settings → Home page courses), else the first courses of the list. */
function usePopularCourses() {
  return useQuery({
    queryKey: ['footer', 'popular-courses'],
    queryFn: async () => {
      const home = await api.homeCourses();
      if (home.popular) return home.popular;
      return (await api.courses({ pageSize: MAX_FOOTER_COURSES })).items;
    },
    staleTime: 10 * 60 * 1000,
  });
}

export function SiteFooter() {
  const { user, role, isLoading } = useSession();
  const showTeachLink = !isLoading && (!user || role === 'INSTRUCTOR');
  const { data: popularCourses = [] } = usePopularCourses();

  // Always rendered (even before the courses load) so it joins the stagger
  // cascade on first view; a column mounted later would stay hidden.
  const columns = [
    {
      title: 'Popular courses',
      links: [
        ...popularCourses.slice(0, MAX_FOOTER_COURSES).map((c) => [c.title, `/courses/${encodeURIComponent(c.slug)}`]),
        ['All courses', '/courses'],
      ],
    },
    ...cols,
  ];

  return (
    <footer className="mt-auto border-t border-border/70 bg-muted/30">
      <Stagger
        className="mx-auto grid max-w-7xl grid-cols-2 gap-x-8 gap-y-12 px-4 py-14 sm:px-6 md:py-20 lg:grid-cols-12"
        gap={0.07}
        amount={0.1}
      >
        <StaggerItem y={16} className="col-span-2 lg:col-span-4 lg:pr-6">
          <Logo />
          <p className="mt-6 font-heading text-xl font-semibold tracking-tight">
            Learn anything, anywhere.
          </p>
          <p className="mt-2 max-w-sm text-[15px] leading-relaxed text-muted-foreground">
            Learn in-demand skills from world-class instructors. Region-fair
            pricing, protected content, and progress that keeps you going.
          </p>
          <VerifyBox />
        </StaggerItem>

        <div className="col-span-2 grid grid-cols-2 gap-x-8 gap-y-10 sm:grid-cols-4 lg:col-span-8">
          {columns.map((c) => (
            <StaggerItem key={c.title} y={16}>
              <nav aria-label={c.title}>
                <h4 className="flex items-center gap-2 text-xs font-semibold uppercase tracking-[0.16em] text-foreground/60">
                  <span aria-hidden className="size-1.5 rounded-full bg-primary" />
                  {c.title}
                </h4>
                <ul className="mt-5 space-y-3 text-[15px]">
                  {c.links
                    .filter(([label]) => label !== 'Teach on GRS Learning' || showTeachLink)
                    .map(([label, href]) => (
                      <li key={label}>
                        <FooterLink href={href}>{label}</FooterLink>
                      </li>
                    ))}
                </ul>
              </nav>
            </StaggerItem>
          ))}
        </div>
      </Stagger>

      <div className="border-t border-border/60">
        <div className="mx-auto flex max-w-7xl flex-col items-center gap-4 px-4 py-5 text-xs text-muted-foreground sm:px-6 md:flex-row md:justify-between">
          <p className="text-center md:text-left">
            © {new Date().getFullYear()} GRS Learning. All rights reserved.
          </p>
          <BackToTop />
        </div>
      </div>
    </footer>
  );
}

/** Hover/focus: a solid brand-colour fill sweeps across the text, then the arrow slides in. */
function FooterLink({ href, children }: { href: string; children: React.ReactNode }) {
  return (
    <Link
      href={href}
      className="group inline-flex items-center gap-1 text-foreground/70 focus-visible:outline-none"
    >
      <span className="relative">
        {children}
        <span
          aria-hidden
          className="absolute inset-0 text-primary transition-[clip-path] duration-500 ease-[cubic-bezier(0.22,1,0.36,1)] [clip-path:inset(0_100%_0_0)] group-hover:[clip-path:inset(0_0_0_0)] group-focus-visible:[clip-path:inset(0_0_0_0)] motion-reduce:transition-none"
        >
          {children}
        </span>
      </span>
      <ArrowUpRight
        aria-hidden
        className="size-3.5 shrink-0 -translate-x-1.5 translate-y-0.5 text-primary opacity-0 transition-all duration-300 ease-out group-hover:translate-x-0.5 group-hover:translate-y-0 group-hover:opacity-100 group-hover:delay-200 group-focus-visible:translate-x-0.5 group-focus-visible:translate-y-0 group-focus-visible:opacity-100 motion-reduce:transition-none"
      />
    </Link>
  );
}

/** Same destination as the /verify page's search: /verify/{certificate number or legacy Unique ID}. */
function VerifyBox() {
  const router = useRouter();
  const [certificateId, setCertificateId] = useState('');
  return (
    <form
      className="mt-8 max-w-sm"
      onSubmit={(e) => {
        e.preventDefault();
        const value = certificateId.trim();
        if (value) router.push(`/verify/${encodeURIComponent(value)}`);
      }}
    >
      <label htmlFor="footer-verify" className="text-xs font-semibold uppercase tracking-[0.16em] text-foreground/60">
        Verify a certificate
      </label>
      <div className="relative mt-3">
        <ShieldCheck className="pointer-events-none absolute left-3.5 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" />
        <input
          id="footer-verify"
          value={certificateId}
          onChange={(e) => setCertificateId(e.target.value)}
          placeholder="Certificate ID / Number"
          maxLength={300}
          required
          className="h-11 w-full rounded-xl border border-input bg-background pl-10 pr-12 text-sm outline-none transition-[border-color,box-shadow] placeholder:text-muted-foreground focus-visible:border-primary/60 focus-visible:ring-3 focus-visible:ring-primary/15"
        />
        <button
          type="submit"
          aria-label="Verify certificate"
          className="absolute right-1.5 top-1/2 grid size-8 -translate-y-1/2 place-items-center rounded-lg bg-primary text-primary-foreground transition-transform hover:scale-105 focus-visible:outline-none focus-visible:ring-3 focus-visible:ring-ring/50"
        >
          <ArrowRight className="size-4" />
        </button>
      </div>
    </form>
  );
}

/** Back-to-top with a ring that fills as the page scrolls. */
function BackToTop() {
  const { scrollYProgress } = useScroll();
  const reduce = useReducedMotion();
  return (
    <button
      type="button"
      onClick={() => window.scrollTo({ top: 0, behavior: reduce ? 'auto' : 'smooth' })}
      className="group inline-flex h-8 items-center gap-2 rounded-full border border-border/70 bg-background pl-3.5 pr-1 font-medium text-foreground/80 transition-colors hover:border-primary/40 hover:text-foreground"
    >
      Back to top
      <span className="relative grid size-6 place-items-center">
        <svg viewBox="0 0 24 24" className="absolute inset-0 -rotate-90" aria-hidden>
          <circle cx="12" cy="12" r="10.5" fill="none" strokeWidth="1.5" className="stroke-border" />
          <motion.circle
            cx="12"
            cy="12"
            r="10.5"
            fill="none"
            strokeWidth="1.5"
            strokeLinecap="round"
            className="stroke-primary"
            style={{ pathLength: scrollYProgress }}
          />
        </svg>
        <ArrowUp className="size-3 transition-transform duration-300 group-hover:-translate-y-0.5" />
      </span>
    </button>
  );
}
