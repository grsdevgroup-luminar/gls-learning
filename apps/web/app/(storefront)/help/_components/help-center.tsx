"use client";

import Link from "next/link";
import { useEffect, useMemo, useRef, useState } from "react";
import { motion, MotionConfig } from "framer-motion";
import { ArrowRight, Award, CreditCard, GraduationCap, MessageCircleQuestion, Plus, Search, User, Users, X, type LucideIcon } from "lucide-react";
import { AuroraGlow } from "@/components/shared/aurora-glow";
import { Reveal } from "@/components/shared/motion";
import { Section } from "@/components/shared/section";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import { HELP_ARTICLES, HELP_TOPICS, type HelpArticle, type HelpTopic } from "./help-content";

const EASE = [0.22, 1, 0.36, 1] as const;
const ICONS: Record<HelpTopic, LucideIcon> = {
  Account: User,
  Payments: CreditCard,
  Learning: GraduationCap,
  Certificates: Award,
  "Teams and partners": Users,
};
const SUGGESTIONS = ["login code", "refund", "certificate", "quiz"];
type Filter = HelpTopic | "All";

/** Search words, without the filler in "how do I get a refund?". */
const FILLER = new Set(["a", "an", "and", "the", "i", "my", "me", "do", "does", "is", "it", "to", "of", "on", "in", "for", "how", "can", "what", "where", "why", "when", "get", "you", "your", "with"]);
function searchWords(query: string) {
  const all = query.toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? [];
  const useful = all.filter((w) => !FILLER.has(w));
  return useful.length > 0 ? useful : all;
}

const searchText = new Map(
  HELP_ARTICLES.map((a) => [a.id, [a.question, a.topic, ...a.answer, ...(a.steps ?? []), a.keywords ?? ""].join(" ").toLowerCase()]),
);

/** Every word must appear; matches in the question come first. */
function search(words: string[]) {
  const inQuestion = (a: HelpArticle) => words.filter((w) => a.question.toLowerCase().includes(w)).length;
  return HELP_ARTICLES.filter((a) => words.every((w) => searchText.get(a.id)!.includes(w)))
    .sort((a, b) => inQuestion(b) - inQuestion(a));
}

export function HelpCenter() {
  const [query, setQuery] = useState("");
  const [filter, setFilter] = useState<Filter>("All");
  const [open, setOpen] = useState<string | null>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const words = useMemo(() => searchWords(query), [query]);
  const searching = words.length > 0;

  // Links such as /help#refund open their answer.
  useEffect(() => {
    const openFromHash = () => {
      const id = window.location.hash.slice(1);
      if (!HELP_ARTICLES.some((a) => a.id === id)) return;
      setQuery("");
      setFilter("All");
      setOpen(id);
      requestAnimationFrame(() => document.getElementById(id)?.scrollIntoView({ block: "start" }));
    };
    const frame = requestAnimationFrame(openFromHash);
    window.addEventListener("hashchange", openFromHash);
    return () => {
      cancelAnimationFrame(frame);
      window.removeEventListener("hashchange", openFromHash);
    };
  }, []);

  function toggle(id: string) {
    const next = open === id ? null : id;
    setOpen(next);
    // Keeps the address shareable without adding a Back step per question.
    window.history.replaceState(null, "", next ? `#${next}` : window.location.pathname);
  }

  function runSearch(value: string) {
    setQuery(value);
    setFilter("All");
  }

  const results = searching ? search(words) : [];
  const topics = filter === "All" ? HELP_TOPICS : [filter];
  const list = (articles: HelpArticle[]) => (
    <ul className="border-t border-border">
      {articles.map((a) => (
        <Answer key={a.id} article={a} open={open === a.id} onToggle={() => toggle(a.id)} words={words} />
      ))}
    </ul>
  );

  return (
    <MotionConfig reducedMotion="user">
      <section className="relative overflow-hidden border-b border-border">
        <AuroraGlow />
        <div className="mx-auto max-w-3xl px-4 py-14 text-center lg:py-16">
          <Reveal>
            <h1 className="text-display text-balance text-4xl md:text-5xl lg:text-6xl">
              How can we <span className="text-brand-gradient">help?</span>
            </h1>
            <form role="search" onSubmit={(e) => e.preventDefault()} className="relative mx-auto mt-8 max-w-xl">
              <Search aria-hidden className="pointer-events-none absolute left-4 top-1/2 z-10 size-5 -translate-y-1/2 text-muted-foreground" />
              <input
                ref={inputRef}
                type="text"
                inputMode="search"
                enterKeyHint="search"
                aria-label="Search the help center"
                placeholder="Search for an answer"
                value={query}
                maxLength={100}
                onChange={(e) => runSearch(e.target.value)}
                className="h-14 w-full rounded-2xl border border-input bg-background/80 pl-12 pr-12 text-base shadow-lg shadow-primary/5 outline-none backdrop-blur transition-[border-color,box-shadow] placeholder:text-muted-foreground focus-visible:border-primary/60 focus-visible:ring-4 focus-visible:ring-primary/15"
              />
              {query && (
                <button
                  type="button"
                  aria-label="Clear search"
                  onClick={() => {
                    runSearch("");
                    inputRef.current?.focus();
                  }}
                  className="absolute right-3 top-1/2 grid size-8 -translate-y-1/2 cursor-pointer place-items-center rounded-lg text-muted-foreground transition-colors hover:bg-muted hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                >
                  <X aria-hidden className="size-4" />
                </button>
              )}
            </form>
            <div className="mt-4 flex flex-wrap items-center justify-center gap-2 text-sm">
              <span className="text-muted-foreground">Try:</span>
              {SUGGESTIONS.map((s) => (
                <button
                  key={s}
                  type="button"
                  onClick={() => runSearch(s)}
                  className="cursor-pointer rounded-full border border-border bg-background/60 px-3 py-1 text-muted-foreground transition-colors hover:border-primary/50 hover:text-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                >
                  {s}
                </button>
              ))}
            </div>
          </Reveal>
        </div>
      </section>

      <Section innerClassName="max-w-4xl">
        <p role="status" className={searching ? "mb-5 text-sm text-muted-foreground" : "sr-only"}>
          {searching && `${results.length} ${results.length === 1 ? "answer" : "answers"} for “${query.trim()}”`}
        </p>

        {searching ? (
          results.length > 0 ? (
            list(results)
          ) : (
            <div className="rounded-2xl border border-dashed border-border py-14 text-center">
              <MessageCircleQuestion aria-hidden className="mx-auto size-9 text-muted-foreground" />
              <p className="mt-3 font-semibold">We don&apos;t have an answer for that yet</p>
              <p className="mt-1 text-sm text-muted-foreground">Try a different word, or ask us directly.</p>
              <Button render={<Link href="/contact" />} className="mt-5">Contact us <ArrowRight /></Button>
            </div>
          )
        ) : (
          <>
            <div role="group" aria-label="Topics" className="flex flex-wrap gap-2">
              {(["All", ...HELP_TOPICS] as Filter[]).map((t) => (
                <button
                  key={t}
                  type="button"
                  aria-pressed={filter === t}
                  onClick={() => setFilter(t)}
                  className={cn(
                    "relative cursor-pointer rounded-full border border-border px-4 py-2 text-sm font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
                    filter === t ? "text-primary-foreground" : "text-muted-foreground hover:border-primary/40 hover:text-foreground",
                  )}
                >
                  {filter === t && (
                    <motion.span aria-hidden layoutId="help-topic" className="absolute -inset-px rounded-full bg-primary" transition={{ type: "spring", stiffness: 420, damping: 36 }} />
                  )}
                  <span className="relative">{t}</span>
                </button>
              ))}
            </div>
            <div key={filter} className="mt-10 space-y-12">
              {topics.map((topic) => {
                const Icon = ICONS[topic];
                return (
                  <motion.section
                    key={topic}
                    aria-label={topic}
                    initial={{ opacity: 0, y: 18 }}
                    whileInView={{ opacity: 1, y: 0 }}
                    viewport={{ once: true, amount: 0.1 }}
                    transition={{ duration: 0.5, ease: EASE }}
                  >
                    <h2 className="mb-4 flex items-center gap-3 text-2xl font-bold tracking-tight">
                      <span className="icon-tile size-10 shrink-0"><Icon aria-hidden className="size-[18px]" /></span>
                      {topic}
                    </h2>
                    {list(HELP_ARTICLES.filter((a) => a.topic === topic))}
                  </motion.section>
                );
              })}
            </div>
          </>
        )}
      </Section>

      <Section tinted size="sm" innerClassName="flex max-w-4xl flex-col items-start justify-between gap-5 sm:flex-row sm:items-center">
        <div>
          <h2 className="text-2xl font-bold tracking-tight">Still need help?</h2>
          <p className="mt-1 text-muted-foreground">Send us a message and we&apos;ll reply by email.</p>
        </div>
        <Button render={<Link href="/contact" />} size="lg">Contact us <ArrowRight /></Button>
      </Section>
    </MotionConfig>
  );
}

function Answer({ article: a, open, onToggle, words }: { article: HelpArticle; open: boolean; onToggle: () => void; words: string[] }) {
  return (
    <li id={a.id} className="relative scroll-mt-24 border-b border-border">
      <span
        aria-hidden
        className={cn(
          "absolute inset-y-0 left-0 w-0.5 origin-top bg-linear-to-b from-[var(--aurora-1)] via-[var(--aurora-2)] to-[var(--aurora-3)] transition-transform duration-500 ease-out motion-reduce:transition-none",
          open ? "scale-y-100" : "scale-y-0",
        )}
      />
      <h3 className="font-sans text-base tracking-normal">
        <button
          type="button"
          id={`${a.id}-question`}
          aria-expanded={open}
          aria-controls={`${a.id}-answer`}
          onClick={onToggle}
          className={cn(
            "flex w-full cursor-pointer items-center gap-4 px-4 py-4 text-left font-medium transition-colors duration-300 hover:bg-primary/5 hover:text-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring",
            open && "text-primary",
          )}
        >
          <span className="flex-1"><Highlight text={a.question} words={words} /></span>
          <Plus aria-hidden className={cn("size-4 shrink-0 transition-[rotate] duration-300 motion-reduce:transition-none", open && "rotate-45")} />
        </button>
      </h3>
      {/* CSS height, not Framer Motion's "auto", which resets the scroll position. */}
      <div
        id={`${a.id}-answer`}
        role="region"
        aria-labelledby={`${a.id}-question`}
        inert={!open}
        className={cn(
          "grid transition-[grid-template-rows,opacity] duration-300 ease-out motion-reduce:transition-none",
          open ? "grid-rows-[1fr] opacity-100" : "grid-rows-[0fr] opacity-0",
        )}
      >
        <div className="overflow-hidden">
          <div className="space-y-3 px-4 pb-5 leading-relaxed text-muted-foreground sm:pr-12">
            {a.answer.map((p) => <p key={p}><Highlight text={p} words={words} /></p>)}
            {a.steps && (
              <ol className="list-decimal space-y-1.5 pl-5 marker:font-medium marker:text-primary">
                {a.steps.map((s) => <li key={s} className="pl-1"><Highlight text={s} words={words} /></li>)}
              </ol>
            )}
            {a.link && (
              <Link href={a.link.href} className="group inline-flex items-center gap-1.5 rounded-sm text-sm font-medium text-primary hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
                {a.link.label}
                <ArrowRight aria-hidden className="size-4 transition-transform group-hover:translate-x-1" />
              </Link>
            )}
          </div>
        </div>
      </div>
    </li>
  );
}

/** Marks the searched words. `words` hold only letters and digits, so they are safe in a pattern. */
function Highlight({ text, words }: { text: string; words: string[] }) {
  if (words.length === 0) return text;
  return text
    .split(new RegExp(`(${words.join("|")})`, "giu"))
    .map((part, i) => (i % 2 === 1 ? <mark key={i} className="rounded-sm bg-primary/20 text-inherit">{part}</mark> : part));
}
