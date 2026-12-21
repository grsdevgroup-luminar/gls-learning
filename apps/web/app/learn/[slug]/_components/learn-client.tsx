"use client";

import { useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { useTheme } from "next-themes";
import {
  isLessonSequentiallyAccessible,
  type CourseDetailDto,
  type LessonPublicDto,
} from "@grslearning/shared";
import { useStore } from "@/lib/context/store";
import { courseLessonCount } from "@/lib/course-stats";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api } from "@/lib/api/endpoints";
import { getApiErrorMessage } from "@/lib/api/errors";
import { useSession } from "@/lib/api/session";
import { ProtectedPlayer } from "@/components/player/protected-player";
import { QuizPlayer } from "./quiz-player";
import { PptxViewer } from "./pptx-viewer";
import { CircularProgress } from "@/components/shared/circular-progress";
import { StarRatingInput } from "@/components/shared/star-rating-input";
import { Logo } from "@/components/shared/logo";
import { CourseResourceList } from "@/components/shared/course-resource-list";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import {
  Popover, PopoverContent, PopoverTrigger,
} from "@/components/ui/popover";
import {
  DropdownMenu, DropdownMenuContent, DropdownMenuGroup, DropdownMenuItem,
  DropdownMenuLabel, DropdownMenuSeparator, DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import {
  Tabs, TabsContent, TabsList, TabsTrigger,
} from "@/components/ui/tabs";
import {
  Accordion, AccordionContent, AccordionItem, AccordionTrigger,
} from "@/components/ui/accordion";
import {
  Check, PlayCircle, FileText, HelpCircle, ChevronLeft, ChevronRight,
  CheckCircle2, Circle, Download, ArrowLeft, Star, Trophy, ChevronDown,
  Share2, MoreVertical, Sun, Moon, Link2, Save, Loader2, Lock, ExternalLink,
} from "lucide-react";
import { lessonTime } from "@/lib/format";
import { cn } from "@/lib/utils";
import { toast } from "sonner";

interface FlatLesson extends LessonPublicDto {
  sectionTitle: string;
  index: number;
}

export function LearnClient({ course }: { course: CourseDetailDto }) {
  const { isLessonDone, toggleLesson, completedCount, mounted, isEnrolled } = useStore();
  const { user } = useSession();
  const router = useRouter();
  const searchParams = useSearchParams();

  // Return to whichever page opened the player (progress, dashboard, course
  // detail, etc). Falls back to /dashboard when there is no in-app history,
  // e.g. the learner landed on this URL directly.
  const goBack = () => {
    if (typeof window !== "undefined" && window.history.length > 1) {
      router.back();
    } else {
      router.push("/dashboard");
    }
  };

  const flat: FlatLesson[] = useMemo(() => {
    let i = 0;
    return course.sections?.flatMap((s) =>
      s.lessons?.map((l) => ({ ...l, sectionTitle: s.title, index: i++ })) ?? [],
    ) ?? [];
  }, [course]);

  // Seeded from the URL so a reload (or a shared link) reopens the exact
  // lesson that was on screen, not wherever `resumeLesson` below lands —
  // that fallback is only for a fresh visit with no lesson selected yet.
  const [currentId, setCurrentId] = useState<string | null>(() => searchParams.get("lesson"));
  const [contentMode, setContentMode] = useState<"video" | "slides">("video");
  const enrolled = mounted && isEnrolled(course.id);
  const { data: enrollments } = useQuery({
    queryKey: ["enrollments"],
    queryFn: api.myEnrollments,
    enabled: !!user,
  });
  const completedIds = mounted
    ? new Set(flat.filter((lesson) => isLessonDone(course.id, lesson.id)).map((lesson) => lesson.id))
    : new Set<string>();
  const enrollment = enrollments?.find((item) => item.courseId === course.id);
  const pendingReviewIds = new Set(enrollment?.pendingReviewLessonIds ?? []);
  const orderedLessonIds = flat.map((lesson) => lesson.id);
  const progressionIds = new Set([
    ...completedIds,
    ...(enrollment?.progressionLessonIds ?? []),
  ]);
  // Individual ticks reflect finished lessons and submitted written quizzes.
  // Course progress still uses graded completion, excluding pending review.
  const isLessonMarked = (lessonId: string) => mounted && progressionIds.has(lessonId);
  const canAccess = (lesson: FlatLesson) =>
    enrolled
      ? isLessonSequentiallyAccessible(orderedLessonIds, progressionIds, lesson.id)
      : lesson.preview;
  const firstLesson = flat[0];
  // Resume on the furthest completed or submitted lesson in curriculum order. The
  // enrollment query arrives after the first render, so this is derived
  // rather than stored in an effect; manual lesson selection still wins
  // once `currentId` is set.
  const resumeLesson = !firstLesson
    ? null
    : !mounted
      ? firstLesson
      : [...flat].reverse().find((lesson) => progressionIds.has(lesson.id)) ?? firstLesson;
  const firstAccessible = flat.find(canAccess) ?? flat[0];
  const selected = (flat.find((l) => l.id === currentId) ?? resumeLesson ?? firstAccessible)!;
  const current = (canAccess(selected) ? selected : firstAccessible ?? selected)!;
  const currentAccessible = canAccess(current);
  useEffect(() => { setContentMode(current.pptx?.url && !current.hasVideo ? "slides" : "video"); }, [current.id, current.pptx, current.hasVideo]);

  // Mirror whichever lesson actually ends up on screen into the URL —
  // covers explicit navigation (sidebar, Previous/Next) as well as the
  // resume/first-accessible fallbacks above — so a reload re-seeds `currentId`
  // (via the initial state read) to the same lesson instead of recomputing a
  // fresh fallback. `replaceState` avoids polluting browser history with a
  // back-button entry per lesson.
  useEffect(() => {
    if (typeof window === "undefined") return;
    if (searchParams.get("lesson") === current.id) return;
    const url = new URL(window.location.href);
    url.searchParams.set("lesson", current.id);
    window.history.replaceState(null, "", `${url.pathname}${url.search}`);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [current.id]);

  // Server-side quiz result for the current lesson (grading lives in the API).
  const { data: quizResult } = useQuery({
    queryKey: ["quiz-result", current.id],
    queryFn: () => api.quizResult(current.id),
    enabled: currentAccessible && current.type === "QUIZ",
  });
  const total = courseLessonCount(course);
  const done = mounted ? completedCount(course.id) : 0;
  const pct = total ? Math.round((done / total) * 100) : 0;

  function markAndMaybeAdvance() {
    if (currentAccessible && current.type !== "QUIZ" && !isLessonMarked(current.id)) {
      toggleLesson(course.id, current.id);
      toast.success("Lesson complete!", { description: current.title });
    }
  }
  function goto(delta: number) {
    const next = flat[current.index + delta];
    if (next && canAccess(next)) setCurrentId(next.id);
    else if (next) toast.info("Complete or submit the previous lesson first");
  }

  return (
    <div className="flex min-h-screen flex-col bg-background lg:h-screen lg:overflow-hidden">
      {/* Top bar — course-player chrome (title left · learner actions right) */}
      <header className="sticky top-0 z-30 flex h-14 items-center gap-3 border-b bg-background/85 px-3 backdrop-blur supports-[backdrop-filter]:bg-background/65 sm:px-4">
        <Button variant="ghost" size="icon" onClick={goBack} aria-label="Go back">
          <ArrowLeft className="h-5 w-5" />
        </Button>
        <Logo className="hidden sm:flex" iconOnly />
        <div className="mx-1 hidden h-6 w-px bg-border sm:block" />
        <div className="min-w-0">
          <div className="truncate text-sm font-semibold tracking-tight">{course.title}</div>
        </div>

        <div className="ml-auto flex items-center gap-1.5 sm:gap-2">
          <RatingControl courseId={course.id} />
          <ProgressControl pct={pct} done={done} total={total} pendingReview={pendingReviewIds.size} />
          <span aria-hidden className="mx-0.5 hidden h-6 w-px bg-border md:block" />
          <ShareControl title={course.title} />
          <OverflowMenu slug={course.slug} onBack={goBack} />
        </div>
      </header>

      <div className="grid min-h-0 min-w-0 flex-none lg:h-[calc(100vh-3.5rem)] lg:grid-cols-[minmax(0,1fr)_360px] lg:overflow-hidden">
        {/* Player + content */}
        <div className="flex min-h-0 min-w-0 flex-col overflow-y-scroll lg:h-full lg:overscroll-contain">
          {!currentAccessible ? (
            <LockedLesson title={current.title} />
          ) : current.type === "QUIZ" ? (
            <div className="bg-secondary/20">
              <QuizPlayer key={current.id} courseId={course.id} lessonId={current.id} />
            </div>
          ) : current.type === "ARTICLE" ? (
            <div className="min-w-0 p-4 md:p-6">
              <ProtectedPlayer
                key={current.id}
                courseId={course.id}
                lessonId={current.id}
                title={current.title}
                watermark={user?.email ?? ""}
              />
            </div>
          ) : (
            <div className="relative z-0 flex min-h-0 shrink-0 flex-col items-stretch overflow-hidden p-1 lg:p-3">
              {current.pptx?.url && (
                <div className="absolute right-3 top-3 z-30 inline-flex w-fit items-center rounded-full border bg-background/90 p-0.5 shadow-md backdrop-blur">
                  <button type="button" aria-pressed={contentMode === "video"} onClick={() => setContentMode("video")} className={cn("h-7 min-w-16 rounded-full px-4 text-xs font-medium transition-colors", contentMode === "video" ? "bg-primary text-primary-foreground shadow-sm" : "text-muted-foreground hover:text-foreground")}>Video</button>
                  <button type="button" aria-pressed={contentMode === "slides"} onClick={() => setContentMode("slides")} className={cn("h-7 min-w-16 rounded-full px-4 text-xs font-medium transition-colors", contentMode === "slides" ? "bg-primary text-primary-foreground shadow-sm" : "text-muted-foreground hover:text-foreground")}>Slides</button>
                </div>
              )}
              {contentMode === "slides" && current.pptx?.url ? (
                <PptxViewer url={current.pptx.url} />
              ) : current.hasVideo ? (
                <div className="w-full shrink-0 overflow-hidden rounded-xl">
                  <ProtectedPlayer
                    key={current.id}
                    courseId={course.id}
                    lessonId={current.id}
                    title={current.title}
                    watermark={user?.email ?? ""}
                    seed={course.thumbnail}
                    onComplete={markAndMaybeAdvance}
                  />
                </div>
              ) : (
                <div className="flex min-h-[180px] w-full items-center justify-center rounded-xl border border-dashed bg-secondary/20 p-6 text-center text-sm text-muted-foreground">
                  This lesson has no video. Select Slides to view the PowerPoint presentation.
                </div>
              )}
            </div>
          )}

          <div className="relative z-10 w-full bg-background p-4 md:p-6">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <p className="text-xs text-muted-foreground">{current.sectionTitle}</p>
                <h1 className="text-xl font-bold">{current.title}</h1>
              </div>
              {current.type === "QUIZ" ? (
                quizResult?.passed ? (
                  <span className="inline-flex items-center gap-1.5 rounded-lg bg-success/10 px-3 py-1.5 text-sm font-medium text-success">
                    <CheckCircle2 className="h-4 w-4" /> {quizResult.noPassMark ? "Completed" : "Passed"} · {quizResult.noPassMark ? `Best score ${quizResult.bestScore}%` : `${quizResult.bestScore}%`}
                  </span>
                ) : (
                  <span className="text-sm text-muted-foreground">
                    {quizResult
                      ? quizResult.reviewStatus === "PENDING_REVIEW"
                        ? "Written answers awaiting review"
                        : `Best score so far: ${quizResult.bestScore}%`
                      : "Pass the quiz to mark this lesson complete"}
                  </span>
                )
              ) : (
                <Button
                  variant={isLessonMarked(current.id) ? "secondary" : "default"}
                  onClick={() => toggleLesson(course.id, current.id)}
                  disabled={!currentAccessible}
                >
                  {isLessonMarked(current.id) ? <><CheckCircle2 className="animate-[complete-pop_0.4s_ease-out] text-success" /> Completed</> : <><Check /> Mark as complete</>}
                </Button>
              )}
            </div>

            <div className="mt-4 flex items-center justify-between">
              <Button variant="outline" size="sm" onClick={() => goto(-1)} disabled={current.index === 0}>
                <ChevronLeft /> Previous
              </Button>
              <span className="text-xs text-muted-foreground">Lesson {current.index + 1} of {total}</span>
              <Button variant="outline" size="sm" onClick={() => goto(1)} disabled={current.index === total - 1 || !flat[current.index + 1] || !canAccess(flat[current.index + 1])}>
                Next <ChevronRight />
              </Button>
            </div>

            {currentAccessible ? <Tabs defaultValue="overview" className="mt-6">
              <TabsList>
                <TabsTrigger value="overview">Overview</TabsTrigger>
                <TabsTrigger value="resources">Resources</TabsTrigger>
                <TabsTrigger value="notes">Notes</TabsTrigger>
              </TabsList>
              <TabsContent value="overview" className="pt-4 text-sm leading-relaxed text-muted-foreground">
                <p>
                  In this lesson, <span className="font-medium text-foreground">{current.title}</span>, you&apos;ll build
                  practical, hands-on understanding through clear examples. Follow along with the
                  protected video — your progress saves automatically.
                </p>
                <p className="mt-3">
                  This {lessonTime(current.durationSec)} {current.type.toLowerCase()} is part of the “{current.sectionTitle}” section.
                </p>
              </TabsContent>
              <TabsContent value="resources" className="pt-4">
                {current.resources?.length ? (
                  <ul className="space-y-2">
                    {current.resources?.map((r) => {
                      const isFile = Boolean(r.storageKey);
                      return (
                        <li key={r.url} className="flex items-center gap-3 rounded-lg border p-3 text-sm">
                          {isFile ? (
                            <FileText className="h-4 w-4 text-primary" />
                          ) : (
                            <Link2 className="h-4 w-4 text-primary" />
                          )}
                          <span className="flex-1 truncate" title={r.name}>{r.name}</span>
                          {isFile && r.sizeLabel && (
                            <span className="text-xs text-muted-foreground">{r.sizeLabel}</span>
                          )}
                          <Button
                            size="sm"
                            variant="ghost"
                            aria-label={isFile ? `Download ${r.name}` : `Open ${r.name}`}
                            render={
                              isFile ? (
                                <a href={r.url} target="_blank" rel="noopener noreferrer" download />
                              ) : (
                                <a href={r.url} target="_blank" rel="noopener noreferrer" />
                              )
                            }
                          >
                            {isFile ? (
                              <Download className="h-4 w-4" />
                            ) : (
                              <ExternalLink className="h-4 w-4" />
                            )}
                          </Button>
                        </li>
                      );
                    })}
                  </ul>
                ) : (
                  <p className="text-sm text-muted-foreground">No downloadable resources for this lesson.</p>
                )}
              </TabsContent>
              <TabsContent value="notes" className="pt-4">
                <LessonNotes key={current.id} lessonId={current.id} lessonTitle={current.title} />
              </TabsContent>
            </Tabs> : <LockedLessonDetails />}
          </div>
          <CourseResourceList resources={course.courseResources ?? []} />
        </div>

        {/* Curriculum sidebar */}
        <aside className="min-h-0 border-t lg:h-full lg:overflow-y-scroll lg:border-l lg:border-t-0">
          <div className="flex items-center justify-between gap-3 border-b p-4">
            <h2 className="font-semibold">Course content</h2>
            <span className="inline-flex items-center gap-2">
              <span className="h-1.5 w-20 overflow-hidden rounded-full bg-secondary">
                <span
                  className="block h-full rounded-full bg-primary transition-[width] duration-500"
                  style={{ width: `${pct}%` }}
                />
              </span>
              <span className="text-xs tabular-nums text-muted-foreground">{done}/{total}</span>
            </span>
          </div>
          <Accordion defaultValue={course.sections?.map((s) => s.id) ?? []}>
            {course.sections?.map((s) => (
              <AccordionItem key={s.id} value={s.id} className="px-3">
                <AccordionTrigger disabled={!s.lessons[0] || !canAccess({ ...s.lessons[0], sectionTitle: s.title, index: 0 })}>
                  <span className="flex items-center gap-2 text-sm font-medium">
                    {(!s.lessons[0] || !canAccess({ ...s.lessons[0], sectionTitle: s.title, index: 0 })) && <Lock className="h-3.5 w-3.5 text-muted-foreground" />}
                    {s.title}
                  </span>
                </AccordionTrigger>
                <AccordionContent>
                  <ul className="pb-1">
                    {s.lessons?.map((l) => {
                      const isCur = l.id === current.id;
                      const isDone = isLessonMarked(l.id);
                      const awaitingReview = l.type === "QUIZ" && pendingReviewIds.has(l.id);
                      const accessible = canAccess({ ...l, sectionTitle: s.title, index: 0 });
                      return (
                        <li
                          key={l.id}
                          className={cn(
                            "group/lesson relative flex items-stretch rounded-md transition-colors",
                            !accessible
                              ? "text-muted-foreground/50"
                              : isCur
                              ? "bg-primary/10 text-primary"
                              : "text-muted-foreground hover:bg-secondary/60",
                          )}
                        >
                          {isCur && (
                            <span className="absolute left-0 top-1/2 h-5 w-0.5 -translate-y-1/2 rounded-r-full bg-primary" />
                          )}
                          {l.type === "QUIZ" ? (
                            <span
                              className="flex shrink-0 items-center self-stretch rounded-l-md pl-2.5 pr-1.5"
                              aria-label={awaitingReview ? `${l.title} submitted, awaiting review` : isDone ? `Passed ${l.title}` : `${l.title} not passed`}
                            >
                              {isDone ? <CheckCircle2 className="h-4 w-4 text-success" /> : <Circle className="h-4 w-4 text-muted-foreground/40" />}
                            </span>
                          ) : (
                            <button
                              type="button"
                              onClick={() => {
                                if (!accessible) {
                                  toast.info("Complete the previous lesson first");
                                  return;
                                }
                                toggleLesson(course.id, l.id);
                                toast.success(
                                  isDone ? "Marked as not complete" : "Marked as complete",
                                  { description: l.title },
                                );
                              }}
                              aria-pressed={isDone}
                              disabled={!accessible}
                              aria-label={isDone ? `Mark "${l.title}" as not complete` : `Mark "${l.title}" as complete`}
                              title={isDone ? "Mark as not complete" : "Mark as complete"}
                              className="flex shrink-0 items-center self-stretch rounded-l-md pl-2.5 pr-1.5 outline-none focus-visible:ring-2 focus-visible:ring-ring"
                            >
                              {isDone ? (
                                <CheckCircle2 className="h-4 w-4 text-success transition-transform group-hover/lesson:scale-110" />
                              ) : (
                                <Circle className="h-4 w-4 text-muted-foreground/40 transition-colors group-hover/lesson:text-primary/60" />
                              )}
                            </button>
                          )}
                          {/* Navigate to lesson */}
                          <button
                            type="button"
                            onClick={() => {
                              if (accessible) setCurrentId(l.id);
                              else toast.info("Complete the previous lesson first");
                            }}
                            aria-disabled={!accessible}
                            className={cn(
                              "flex flex-1 items-start gap-2 rounded-r-md py-2 pr-2.5 text-left text-sm outline-none transition-colors focus-visible:ring-2 focus-visible:ring-ring",
                              isCur ? "font-medium" : "group-hover/lesson:text-foreground",
                            )}
                          >
                            <span className="flex-1">{l.title}</span>
                            <span className="flex shrink-0 items-center gap-1 text-xs text-muted-foreground">
                              {!accessible ? <Lock className="h-3 w-3" /> : l.type === "VIDEO" ? <PlayCircle className="h-3 w-3" /> : l.type === "QUIZ" ? <HelpCircle className="h-3 w-3" /> : <FileText className="h-3 w-3" />}
                              {lessonTime(l.durationSec)}
                            </span>
                          </button>
                        </li>
                      );
                    })}
                  </ul>
                </AccordionContent>
              </AccordionItem>
            ))}
          </Accordion>
        </aside>
      </div>
    </div>
  );
}

/* ── Top-bar controls ───────────────────────────────────────────────────── */

function LockedLesson({ title }: { title: string }) {
  return (
    <div className="flex aspect-video w-full flex-col items-center justify-center rounded-xl border bg-secondary/20 p-6 text-center">
      <Lock className="h-8 w-8 text-muted-foreground" />
      <h2 className="mt-3 font-semibold">Lesson locked</h2>
      <p className="mt-1 max-w-sm text-sm text-muted-foreground">
        Complete the previous lesson before opening “{title}”.
      </p>
    </div>
  );
}

function LockedLessonDetails() {
  return (
    <div className="mt-6 rounded-xl border border-dashed p-6 text-center">
      <Lock className="mx-auto h-5 w-5 text-muted-foreground" />
      <p className="mt-2 text-sm font-medium">Complete the previous lesson to unlock this content.</p>
      <p className="mt-1 text-xs text-muted-foreground">
        Video, quiz questions, notes, and downloads are protected until then.
      </p>
    </div>
  );
}

function RatingControl({ courseId }: { courseId: string }) {
  const { getMyReview, submitReview, mounted } = useStore();
  const existing = mounted ? getMyReview(courseId) : undefined;
  const [rating, setRating] = useState(0);
  const [body, setBody] = useState("");
  const [open, setOpen] = useState(false);

  const value = rating || existing?.rating || 0;

  function submit() {
    if (!value) {
      toast.error("Pick a star rating first");
      return;
    }
    const trimmedBody = body.trim() || existing?.body || "";
    if (!trimmedBody) {
      toast.error("Please write a review before submitting");
      return;
    }
    submitReview(courseId, value, trimmedBody);
    setOpen(false);
    toast.success("Thanks for your rating!", { description: `${value} of 5 stars` });
  }

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger
        render={
          <Button variant="ghost" size="sm" className="gap-1.5 text-muted-foreground hover:text-foreground" />
        }
      >
        <Star className={cn("h-4 w-4", existing && "fill-amber-400 text-amber-400")} />
        <span className="hidden sm:inline">{existing ? "Your rating" : "Leave a rating"}</span>
      </PopoverTrigger>
      <PopoverContent align="end" className="w-72 gap-3">
        <div>
          <p className="font-heading text-sm font-semibold">How would you rate this course?</p>
          <p className="mt-0.5 text-xs text-muted-foreground">Your feedback helps other learners.</p>
        </div>
        <StarRatingInput value={value} onChange={setRating} size={26} className="justify-center py-1" />
        <Textarea
          value={body}
          onChange={(e) => setBody(e.target.value)}
          placeholder={existing?.body || "Write your review"}
          className="h-32 min-h-32 max-h-32 resize-none overflow-y-auto overscroll-contain [field-sizing:fixed]"
          maxLength={4000}
          required
        />
        <Button size="sm" className="w-full" onClick={submit}>
          {existing ? "Update rating" : "Submit rating"}
        </Button>
      </PopoverContent>
    </Popover>
  );
}

function ProgressControl({ pct, done, total, pendingReview }: { pct: number; done: number; total: number; pendingReview: number }) {
  const complete = pct >= 100;
  return (
    <Popover>
      <PopoverTrigger
        render={
          <Button
            variant="ghost"
            size="sm"
            className="gap-2 text-muted-foreground hover:bg-transparent hover:text-foreground"
          />
        }
      >
        {/* Trophy sits inside a ring that fills live as lessons complete. */}
        <span className="relative grid size-8 place-items-center">
          {complete && (
            <>
              <span
                aria-hidden
                className="animate-trophy-halo absolute inset-0 rounded-full bg-primary/35 blur-md"
              />
              <Star
                aria-hidden
                fill="currentColor"
                className="animate-sparkle-twinkle absolute -right-1 -top-1 size-2.5 text-amber-300"
              />
              <Star
                aria-hidden
                fill="currentColor"
                className="animate-sparkle-twinkle absolute -bottom-1 -left-1 size-2 text-amber-300"
                style={{ animationDelay: "0.8s" }}
              />
            </>
          )}
          <CircularProgress value={pct} size={32} strokeWidth={3} showLabel={false} className="relative">
            <Trophy
              // key flips when crossing 100% so the celebrate animation replays
              key={complete ? "done" : "wip"}
              className={cn(
                "size-4.5 transition-colors",
                complete ? "animate-trophy-celebrate fill-primary/20 text-primary" : "text-primary",
              )}
            />
          </CircularProgress>
        </span>
        <span className="hidden tabular-nums sm:inline">Your progress</span>
        <ChevronDown className="size-3.5" />
      </PopoverTrigger>
      <PopoverContent align="end" className="w-64 items-center gap-3 text-center">
        <span className="relative grid place-items-center">
          {complete && (
            <>
              <span
                aria-hidden
                className="animate-trophy-halo absolute inset-0 rounded-full bg-primary/30 blur-xl"
              />
              <Star
                aria-hidden
                fill="currentColor"
                className="animate-sparkle-twinkle absolute -right-2 -top-2 size-5 text-amber-300 drop-shadow-[0_0_4px_rgba(252,211,77,0.8)]"
              />
              <Star
                aria-hidden
                fill="currentColor"
                className="animate-sparkle-twinkle absolute -bottom-2 -left-2 size-4 text-amber-300 drop-shadow-[0_0_4px_rgba(252,211,77,0.8)]"
                style={{ animationDelay: "0.8s" }}
              />
            </>
          )}
          <CircularProgress value={pct} size={96} strokeWidth={8} showLabel={false} className="relative">
            {complete ? (
              <Trophy className="animate-trophy-celebrate size-9 fill-primary/20 text-primary" />
            ) : (
              <span className="text-lg font-bold tabular-nums">{pct}%</span>
            )}
          </CircularProgress>
        </span>
        <div>
          <p className="font-heading text-sm font-semibold">
            {complete ? "Course complete! 🎉" : `${done} of ${total} complete`}
          </p>
          <p className="mt-0.5 text-xs text-muted-foreground">
            {complete
              ? "You finished every lesson — nice work!"
              : `${total - done} ${total - done === 1 ? "lesson" : "lessons"} to go`}
          </p>
          {pendingReview > 0 && (
            <p className="mt-1 text-xs text-warning">
              {pendingReview} written {pendingReview === 1 ? "quiz" : "quizzes"} awaiting review
            </p>
          )}
        </div>
      </PopoverContent>
    </Popover>
  );
}


function ShareControl({ title }: { title: string }) {
  const [copied, setCopied] = useState(false);
  const url = typeof window !== "undefined" ? window.location.href : "";

  async function copy() {
    try {
      await navigator.clipboard.writeText(url);
      setCopied(true);
      toast.success("Link copied to clipboard");
      setTimeout(() => setCopied(false), 1500);
    } catch {
      toast.error("Couldn't copy the link");
    }
  }

  return (
    <Popover>
      <PopoverTrigger render={<Button variant="outline" size="sm" className="gap-1.5" />}>
        <Share2 className="h-4 w-4" />
        <span className="hidden sm:inline">Share</span>
      </PopoverTrigger>
      <PopoverContent align="end" className="w-80 gap-2.5">
        <p className="font-heading text-sm font-semibold">Share this course</p>
        <p className="-mt-1 truncate text-xs text-muted-foreground">{title}</p>
        <div className="flex items-center gap-2">
          <span className="flex min-w-0 flex-1 items-center gap-2 rounded-md border bg-muted/40 px-2.5 py-1.5">
            <Link2 className="size-3.5 shrink-0 text-muted-foreground" />
            <span className="truncate text-xs text-muted-foreground">{url}</span>
          </span>
          <Button size="sm" onClick={copy}>
            {copied ? <Check className="h-4 w-4" /> : "Copy"}
          </Button>
        </div>
      </PopoverContent>
    </Popover>
  );
}

function OverflowMenu({ slug, onBack }: { slug: string; onBack: () => void }) {
  const { theme, setTheme } = useTheme();
  const isDark = theme === "dark";
  return (
    <DropdownMenu>
      <DropdownMenuTrigger
        render={<Button variant="outline" size="icon-sm" aria-label="More options" />}
      >
        <MoreVertical className="h-4 w-4" />
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="w-52">
        <DropdownMenuGroup>
          <DropdownMenuLabel>Options</DropdownMenuLabel>
          <DropdownMenuItem onClick={() => setTheme(isDark ? "light" : "dark")}>
            {isDark ? <Sun /> : <Moon />} {isDark ? "Light mode" : "Dark mode"}
          </DropdownMenuItem>
          <DropdownMenuItem render={<Link href={`/courses/${slug}`} />}>
            <FileText /> Course details
          </DropdownMenuItem>
        </DropdownMenuGroup>
        <DropdownMenuSeparator />
        <DropdownMenuItem onClick={onBack}>
          <ArrowLeft /> Go back
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

/**
 * Per-lesson notes, stored server-side so they follow the account. The draft
 * resets whenever the learner opens a different lesson and saves only when the
 * explicit save button is pressed.
 */
function LessonNotes({ lessonId, lessonTitle }: { lessonId: string; lessonTitle: string }) {
  const qc = useQueryClient();
  const noteKey = ["me", "lesson-note", lessonId];
  const { data: note, isLoading } = useQuery({
    queryKey: noteKey,
    queryFn: () => api.lessonNote(lessonId),
  });
  const [draft, setDraft] = useState("");
  const save = useMutation({
    mutationFn: (body: string) => api.saveLessonNote(lessonId, body),
    // Writing the server's answer back into the cache makes the draft and
    // stored note match again, which drives the status line.
    onSuccess: (result) => {
      const next = result?.body ?? "";
      qc.setQueryData(noteKey, result);
      setDraft(next);
      toast.success("Lesson note saved", { description: lessonTitle });
    },
    onError: (err) => toast.error(getApiErrorMessage(err)),
  });

  const stored = note?.body ?? "";
  const dirty = draft !== stored;

  useEffect(() => {
    // The note query can resolve after this client component mounts; mirror
    // that server value into the local editor when it does.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setDraft(stored);
  }, [lessonId, stored]);

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h3 className="text-sm font-semibold">Lesson notes</h3>
          <p className="text-xs text-muted-foreground">
            Notes are saved separately for this lesson.
          </p>
        </div>
        <Button
          type="button"
          size="sm"
          onClick={() => save.mutate(draft)}
          disabled={isLoading || save.isPending || !dirty}
        >
          {save.isPending ? <Loader2 className="h-4 w-4 animate-spin" /> : <Save className="h-4 w-4" />}
          {save.isPending ? "Saving..." : "Save note"}
        </Button>
      </div>
      <Textarea
        value={draft}
        disabled={isLoading || save.isPending}
        onChange={(e) => setDraft(e.target.value)}
        placeholder="Take notes for this lesson..."
        className="min-h-32"
      />
      <p className="text-xs text-muted-foreground">
        {isLoading
          ? "Loading this lesson's saved note..."
          : dirty
            ? "Unsaved changes for this lesson."
            : "Saved to your account. Notes sync across devices."}
      </p>
    </div>
  );
}
