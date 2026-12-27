"use client";

import Link from "next/link";
import { useState } from "react";
import { AnimatePresence, motion, MotionConfig } from "framer-motion";
import { ArrowRight, Mail, Plus } from "lucide-react";
import { cn } from "@/lib/utils";

const EASE = [0.22, 1, 0.36, 1] as const;

export type StandardEntry = {
  /** "ISO 9001:2026"; also the catalogue search that finds its courses. */
  code: string;
  /** "Quality Management" */
  subject: string;
  /** What the standard is for; only the main standards have one. */
  about?: string;
  /** Published public courses for this standard. */
  courseCount: number;
};

const coursesHref = (s: StandardEntry) => `/courses?q=${encodeURIComponent(s.code)}`;
const askHref = (s: StandardEntry) => `/contact?standard=${encodeURIComponent(s.code)}`;

const panelLink =
  "group/link mt-3 inline-flex items-center gap-1.5 rounded-sm text-sm font-medium text-primary hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring";

/** The main standards as expandable rows (a highlight follows the pointer),
 *  then any other standard that has a published course. */
export function StandardsList({ main, more }: { main: StandardEntry[]; more: StandardEntry[] }) {
  const [open, setOpen] = useState<string | null>(main[0]?.code ?? null);
  const [active, setActive] = useState<string | null>(null);

  return (
    <MotionConfig reducedMotion="user">
      <motion.ul
        className="mt-5 border-t border-border"
        initial="hidden"
        whileInView="show"
        viewport={{ once: true, amount: 0.15 }}
        variants={{ hidden: {}, show: { transition: { staggerChildren: 0.07 } } }}
        onMouseLeave={() => setActive(null)}
      >
        {main.map((s, i) => {
          const isOpen = open === s.code;
          const lit = isOpen || active === s.code;
          return (
            <motion.li
              key={s.code}
              className="relative border-b border-border"
              variants={{
                hidden: { opacity: 0, x: 24 },
                show: { opacity: 1, x: 0, transition: { duration: 0.55, ease: EASE } },
              }}
              onMouseEnter={() => setActive(s.code)}
            >
              {active === s.code && (
                <motion.span
                  aria-hidden
                  layoutId="standard-highlight"
                  className="absolute inset-0 bg-linear-to-r from-[color-mix(in_oklch,var(--aurora-1)_14%,transparent)] via-[color-mix(in_oklch,var(--aurora-2)_12%,transparent)] to-transparent"
                  transition={{ type: "spring", stiffness: 420, damping: 38 }}
                />
              )}
              {/* Aurora line that grows down the edge of the open row. */}
              <motion.span
                aria-hidden
                className="absolute inset-y-0 left-0 w-0.5 origin-top bg-linear-to-b from-[var(--aurora-1)] via-[var(--aurora-2)] to-[var(--aurora-3)]"
                initial={false}
                animate={{ scaleY: isOpen ? 1 : 0 }}
                transition={{ duration: 0.4, ease: EASE }}
              />
              <h3 className="relative font-sans text-base tracking-normal">
                <button
                  type="button"
                  id={`standard-${i}`}
                  aria-expanded={isOpen}
                  aria-controls={`standard-panel-${i}`}
                  onClick={() => setOpen(isOpen ? null : s.code)}
                  className="flex w-full cursor-pointer items-center gap-3 px-4 py-3 text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
                >
                  <span className="flex flex-1 flex-col gap-x-4 gap-y-0.5 sm:flex-row sm:items-baseline">
                    <span className={cn("shrink-0 font-semibold tabular-nums transition-colors duration-300 sm:w-36", lit && "text-primary")}>
                      {s.code}
                    </span>
                    <span className={cn("font-normal transition-colors duration-300", lit ? "text-foreground" : "text-muted-foreground")}>
                      {s.subject}
                    </span>
                  </span>
                  <Plus
                    aria-hidden
                    className={cn(
                      "size-4 shrink-0 transition-[rotate,color] duration-300 motion-reduce:transition-none",
                      isOpen && "rotate-45",
                      lit ? "text-primary" : "text-muted-foreground",
                    )}
                  />
                </button>
              </h3>
              <AnimatePresence initial={false}>
                {isOpen && (
                  <motion.div
                    id={`standard-panel-${i}`}
                    role="region"
                    aria-labelledby={`standard-${i}`}
                    className="relative overflow-hidden"
                    initial={{ height: 0, opacity: 0 }}
                    animate={{ height: "auto", opacity: 1 }}
                    exit={{ height: 0, opacity: 0 }}
                    transition={{ duration: 0.35, ease: EASE }}
                  >
                    <div className="px-4 pb-4 sm:pl-44">
                      <p className="text-[15px] leading-relaxed text-muted-foreground">{s.about}</p>
                      {s.courseCount > 0 ? (
                        <Link href={coursesHref(s)} className={panelLink}>
                          See {s.courseCount} {s.courseCount === 1 ? "course" : "courses"}
                          <ArrowRight aria-hidden className="size-4 transition-transform group-hover/link:translate-x-1" />
                        </Link>
                      ) : (
                        <Link href={askHref(s)} className={panelLink}>
                          <Mail aria-hidden className="size-4" /> Ask about training
                        </Link>
                      )}
                    </div>
                  </motion.div>
                )}
              </AnimatePresence>
            </motion.li>
          );
        })}
      </motion.ul>

      {more.length > 0 && (
        <div className="mt-6">
          <h3 className="text-sm font-semibold">More standards we teach</h3>
          <motion.ul
            className="mt-3 flex flex-wrap gap-2"
            initial="hidden"
            whileInView="show"
            viewport={{ once: true }}
            variants={{ hidden: {}, show: { transition: { staggerChildren: 0.04 } } }}
          >
            {more.map((s) => (
              <motion.li
                key={s.code}
                variants={{ hidden: { opacity: 0, y: 10 }, show: { opacity: 1, y: 0, transition: { duration: 0.4, ease: EASE } } }}
              >
                <Link
                  href={coursesHref(s)}
                  className="inline-flex flex-wrap items-baseline gap-x-2 rounded-lg border border-border bg-card/70 px-3 py-1.5 text-sm transition-colors hover:border-primary/50 hover:text-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                >
                  <span className="font-medium">{s.code}</span>
                  {s.subject && <span className="text-muted-foreground">{s.subject}</span>}
                </Link>
              </motion.li>
            ))}
          </motion.ul>
        </div>
      )}

      <p className="mt-6 text-[15px] text-muted-foreground">
        We work with many more ISO standards.{" "}
        <Link href="/contact" className="font-medium text-primary hover:underline">
          Ask us about yours
        </Link>
      </p>
    </MotionConfig>
  );
}
