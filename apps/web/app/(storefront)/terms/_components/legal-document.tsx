"use client";

import { useEffect, useRef, useState, type MouseEvent, type ReactNode } from "react";
import { AnimatePresence, motion, MotionConfig, useReducedMotion, useScroll, useSpring, type MotionValue } from "framer-motion";
import { Check, ChevronDown, Link2 } from "lucide-react";
import { toast } from "sonner";
import { cn } from "@/lib/utils";

const EASE = [0.22, 1, 0.36, 1] as const;
const AURORA_DOWN = "bg-linear-to-b from-[var(--aurora-1)] via-[var(--aurora-2)] to-[var(--aurora-3)]";
const AURORA_ACROSS = "bg-linear-to-r from-[var(--aurora-1)] via-[var(--aurora-2)] to-[var(--aurora-3)]";
/** Clears the site header, plus the sticky contents bar on small screens. */
const SCROLL_MARGIN = "scroll-mt-36 lg:scroll-mt-24";

type Section = { id: string; title: string; body: ReactNode };
type Part = { id: string; title: string; sections: Section[] };

/** The section being read. Near the end of the page the reading line moves down
 *  the screen, so short last sections can become current too. */
function useCurrentSection(parts: Part[]) {
  const [current, setCurrent] = useState(parts[0].sections[0].id);
  /** A clicked link wins until its smooth scroll has finished. */
  const lockedUntil = useRef(0);
  // "heading:section" pairs. A document's own title counts as its first section.
  const key = parts
    .flatMap((p) => p.sections.map((s, i) => `${i === 0 ? p.id : s.id}:${s.id}`))
    .join(" ");

  useEffect(() => {
    let frame = 0;
    const update = () => {
      frame = 0;
      if (Date.now() < lockedUntil.current) return;
      const vh = window.innerHeight;
      const remaining = document.documentElement.scrollHeight - window.scrollY - vh;
      const line = 170 + Math.max(0, 1 - remaining / vh) * (vh - 170);
      const list = key.split(" ").map((pair) => pair.split(":"));
      let found = list[0][1];
      for (const [headingId, sectionId] of list) {
        const top = document.getElementById(headingId)?.getBoundingClientRect().top;
        if (top === undefined || top > line) break;
        found = sectionId;
      }
      setCurrent(found);
    };
    const onScroll = () => {
      frame ||= requestAnimationFrame(update);
    };
    onScroll();
    window.addEventListener("scroll", onScroll, { passive: true });
    window.addEventListener("resize", onScroll);
    return () => {
      cancelAnimationFrame(frame);
      window.removeEventListener("scroll", onScroll);
      window.removeEventListener("resize", onScroll);
    };
  }, [key]);

  const choose = (id: string) => {
    lockedUntil.current = Date.now() + 1000;
    setCurrent(id);
  };
  return [current, choose] as const;
}

/** The terms and the privacy policy with a contents list that follows the
 *  reader. All text stays on the page (never collapsed), so it can be searched
 *  and printed. */
export function LegalDocument({ parts }: { parts: Part[] }) {
  const reduce = useReducedMotion();
  const [current, choose] = useCurrentSection(parts);
  const [menuOpen, setMenuOpen] = useState(false);
  const docRef = useRef<HTMLDivElement>(null);
  const navRef = useRef<HTMLElement>(null);
  const { scrollYProgress } = useScroll({ target: docRef, offset: ["start 0.2", "end 0.8"] });
  const progress = useSpring(scrollYProgress, { stiffness: 200, damping: 40 });
  const currentPart = parts.find((p) => p.sections.some((s) => s.id === current)) ?? parts[0];
  const currentTitle = currentPart.sections.find((s) => s.id === current)?.title;

  // On short screens the contents list scrolls by itself; keep the marker in view.
  useEffect(() => {
    const nav = navRef.current;
    const link = nav?.querySelector<HTMLElement>('[aria-current="location"]');
    if (!nav || !link || nav.scrollHeight <= nav.clientHeight) return;
    const offset = link.getBoundingClientRect().top - nav.getBoundingClientRect().top;
    if (offset < 30 || offset > nav.clientHeight - 50) {
      nav.scrollTo({ top: nav.scrollTop + offset - nav.clientHeight / 2, behavior: reduce ? "auto" : "smooth" });
    }
  }, [current, reduce]);

  function jump(e: MouseEvent<HTMLAnchorElement>, id: string, sectionId = id) {
    // Leave "open in new tab" and similar clicks to the browser.
    if (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
    const heading = document.getElementById(id);
    if (!heading) return;
    e.preventDefault();
    setMenuOpen(false);
    choose(sectionId);
    window.history.pushState(null, "", `#${id}`);
    heading.focus({ preventScroll: true });
    heading.scrollIntoView({ behavior: reduce ? "auto" : "smooth" });
  }

  const contents = (marker: string) => (
    <div className="space-y-6">
      {parts.map((part) => (
        <div key={part.id}>
          <a
            href={`#${part.id}`}
            onClick={(e) => jump(e, part.id, part.sections[0].id)}
            className={cn("font-semibold transition-colors hover:text-primary", part === currentPart && "text-primary")}
          >
            {part.title}
          </a>
          <ul className="mt-2 border-l border-border">
            {part.sections.map((s) => {
              const active = s.id === current;
              return (
                <li key={s.id} className="relative">
                  {active && (
                    <motion.span
                      aria-hidden
                      layoutId={marker}
                      className={cn("absolute inset-y-0.5 -left-px w-0.5 rounded-full", AURORA_DOWN)}
                      transition={{ type: "spring", stiffness: 420, damping: 38 }}
                    />
                  )}
                  <a
                    href={`#${s.id}`}
                    aria-current={active ? "location" : undefined}
                    onClick={(e) => jump(e, s.id)}
                    className={cn(
                      "block py-1 pl-4 transition-[color,translate] duration-300 hover:translate-x-1 hover:text-primary motion-reduce:transition-none motion-reduce:hover:translate-x-0",
                      active ? "font-medium text-foreground" : "text-muted-foreground",
                    )}
                  >
                    {s.title}
                  </a>
                </li>
              );
            })}
          </ul>
        </div>
      ))}
    </div>
  );

  return (
    <MotionConfig reducedMotion="user">
      {/* Small screens: a sticky bar naming the current section, opening the contents. */}
      <div className="sticky top-16 z-30 -mx-4 border-b border-border bg-background/90 backdrop-blur lg:hidden print:hidden">
        <button
          type="button"
          aria-expanded={menuOpen}
          aria-controls="legal-contents"
          onClick={() => setMenuOpen((o) => !o)}
          className="flex w-full items-center gap-3 px-4 py-3 text-left text-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
        >
          <span className="min-w-0 flex-1 truncate">
            <span className="text-muted-foreground">{currentPart.title}: </span>
            <span className="font-medium">{currentTitle}</span>
          </span>
          <ChevronDown aria-hidden className={cn("size-4 shrink-0 transition-transform duration-300 motion-reduce:transition-none", menuOpen && "rotate-180")} />
        </button>
        <ProgressBar progress={progress} />
        <AnimatePresence initial={false}>
          {menuOpen && (
            <motion.nav
              id="legal-contents"
              aria-label="On this page"
              // Overlays the page and never animates height: Framer Motion resets
              // the scroll position for "auto" heights, which would cancel the
              // scroll to the chosen section.
              className="absolute inset-x-0 top-full overflow-hidden border-b border-border bg-background text-sm shadow-lg"
              initial={{ opacity: 0, y: -10 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: -10 }}
              transition={{ duration: 0.22, ease: EASE }}
            >
              <div className="max-h-[60vh] overflow-y-auto px-4 py-4">{contents("legal-marker-mobile")}</div>
            </motion.nav>
          )}
        </AnimatePresence>
      </div>

      <div className="grid gap-10 pt-10 lg:grid-cols-[16rem_minmax(0,1fr)] lg:gap-16 lg:pt-0">
        <div className="hidden self-start text-sm lg:sticky lg:top-24 lg:block print:hidden">
          <ProgressBar progress={progress} className="mb-5 rounded-full bg-border" />
          <nav ref={navRef} aria-label="On this page" className="max-h-[calc(100vh-9rem)] overflow-y-auto pl-px">
            {contents("legal-marker")}
          </nav>
        </div>

        <div ref={docRef} className="relative max-w-3xl space-y-16">
          {parts.map((part) => (
            <article key={part.id} aria-labelledby={part.id}>
              <h2 id={part.id} tabIndex={-1} className={cn(SCROLL_MARGIN, "text-3xl font-bold tracking-tight outline-none md:text-4xl")}>{part.title}</h2>
              <div className="mt-8 space-y-10">
                {part.sections.map((s) => <LegalBlock key={s.id} section={s} active={s.id === current} />)}
              </div>
            </article>
          ))}
        </div>
      </div>
    </MotionConfig>
  );
}

function ProgressBar({ progress, className }: { progress: MotionValue<number>; className?: string }) {
  return (
    <div aria-hidden className={cn("h-0.5 overflow-hidden", className)}>
      <motion.div className={cn("h-full origin-left", AURORA_ACROSS)} style={{ scaleX: progress }} />
    </div>
  );
}

function LegalBlock({ section: { id, title, body }, active }: { section: Section; active: boolean }) {
  const [copied, setCopied] = useState(false);
  useEffect(() => {
    if (!copied) return;
    const t = setTimeout(() => setCopied(false), 1800);
    return () => clearTimeout(t);
  }, [copied]);

  async function copyLink() {
    try {
      await navigator.clipboard.writeText(`${window.location.origin}${window.location.pathname}#${id}`);
      setCopied(true);
      toast.success("Link copied", { description: title });
    } catch {
      toast.error("Couldn't copy the link");
    }
  }

  return (
    <motion.section
      aria-labelledby={id}
      className="group relative pl-5 print:opacity-100! print:transform-none!"
      // Sideways, so a link to a section still lands on the right line.
      initial={{ opacity: 0, x: 16 }}
      whileInView={{ opacity: 1, x: 0 }}
      viewport={{ once: true, margin: "0px 0px -6% 0px" }}
      transition={{ duration: 0.55, ease: EASE }}
    >
      {/* Aurora line that grows beside the section being read. */}
      <motion.span
        aria-hidden
        className={cn("absolute inset-y-0 left-0 w-0.5 origin-top rounded-full print:hidden", AURORA_DOWN)}
        initial={false}
        animate={{ scaleY: active ? 1 : 0, opacity: active ? 1 : 0 }}
        transition={{ duration: 0.45, ease: EASE }}
      />
      <div className="flex items-center gap-2">
        <h3 id={id} tabIndex={-1} className={cn(SCROLL_MARGIN, "text-xl font-semibold tracking-tight outline-none transition-colors duration-300", active && "text-primary")}>
          {title}
        </h3>
        <button
          type="button"
          onClick={copyLink}
          aria-label={`Copy link to "${title}"`}
          className="grid size-8 shrink-0 cursor-pointer place-items-center rounded-lg text-muted-foreground transition-[opacity,color,background-color] duration-200 hover:bg-primary/10 hover:text-primary focus-visible:opacity-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring print:hidden [@media(hover:hover)]:opacity-0 [@media(hover:hover)]:group-hover:opacity-100 [@media(hover:hover)]:focus-visible:opacity-100"
        >
          {copied ? <Check aria-hidden className="size-4 text-success animate-in zoom-in-50" /> : <Link2 aria-hidden className="size-4" />}
        </button>
      </div>
      <div className="mt-3 space-y-3 leading-relaxed text-muted-foreground [&_a]:font-medium [&_a]:text-primary [&_a]:underline-offset-4 hover:[&_a]:underline [&_li]:pl-1 [&_strong]:font-semibold [&_strong]:text-foreground [&_ul]:list-disc [&_ul]:space-y-2 [&_ul]:pl-5">
        {body}
      </div>
    </motion.section>
  );
}
