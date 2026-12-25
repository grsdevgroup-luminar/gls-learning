import Link from "next/link";
import type { CourseDetailDto } from "@grslearning/shared";
// TEMP-HIDDEN: course ratings and levels are hidden for now. Restore these imports with the JSX below.
// import { Stars } from "@/components/shared/stars";
import { BestsellerBadge /*, HighestRatedBadge, isHighestRated */ } from "@/components/shared/bestseller-badge";
import { AuroraGlow } from "@/components/shared/aurora-glow";
import { isImageThumbnail } from "@/components/shared/course-art";
import { HeroBackdropImage } from "@/components/shared/hero-backdrop-image";
import { Avatar, AvatarFallback } from "@/components/ui/avatar";
import { /* BarChart3, */ Clock, Globe, /* Sparkles, */ Users } from "lucide-react"; // TEMP-HIDDEN: BarChart3, Sparkles
import { compactNumber, initials, relativeDate /*, levelLabel */ } from "@/lib/format"; // TEMP-HIDDEN: levelLabel

/**
 * Course header on the page background with the site's aurora glow. On
 * mobile an uploaded card image shows softly behind the header; on desktop
 * CourseDetail draws it as a panel on the right instead. Static,
 * viewer-independent — safe to render on the server.
 */
export function CourseHero({ course }: { course: CourseDetailDto }) {
  const instructor = course.instructor;

  return (
    <section className="relative isolate overflow-hidden border-b border-border">
      {/* Mobile only — on desktop the image is a larger panel behind the
          header and price card, drawn by CourseDetail. */}
      {isImageThumbnail(course.thumbnail) && (
        <>
          <HeroBackdropImage src={course.thumbnail} className="lg:hidden" />
          <div aria-hidden className="pointer-events-none absolute inset-0 -z-10 bg-background/75 lg:hidden" />
        </>
      )}
      <AuroraGlow className="left-[30%]" />

      <div className="mx-auto grid max-w-7xl gap-8 px-4 pb-10 pt-10 lg:grid-cols-[1fr_380px] lg:pb-28">
        <div className="min-w-0">
          <div className="mb-4 flex flex-wrap items-center gap-2">
            <span
              className="tint-chip inline-flex h-6 items-center rounded-full px-2.5 text-xs font-semibold"
              style={{ ["--tile" as string]: "var(--tint-indigo)" }}
            >
              {course.category}
            </span>
            {course.bestseller && <BestsellerBadge />}
            {/* TEMP-HIDDEN: "Highest rated" badge and course level hidden for now.
            {isHighestRated(course) && <HighestRatedBadge />}
            <span className="inline-flex h-6 items-center gap-1.5 rounded-full border border-border/70 bg-background/70 px-2.5 text-xs font-medium text-muted-foreground backdrop-blur">
              <BarChart3 className="h-3.5 w-3.5" /> {levelLabel(course.level)}
            </span>
            */}
          </div>
          <h1 className="text-display max-w-3xl text-balance break-words text-3xl text-foreground md:text-[2.75rem] md:leading-[1.08]">
            {course.title}
          </h1>
          {course.subtitle && (
            <p className="mt-4 max-w-2xl text-pretty text-lg leading-relaxed text-muted-foreground md:text-xl">
              {course.subtitle}
            </p>
          )}
          {/* Key facts, separated by hairlines */}
          <div className="mt-6 flex flex-wrap items-center gap-x-4 gap-y-2 text-sm text-foreground/85 md:gap-x-0 md:[&>*:not(:first-child)]:border-l md:[&>*:not(:first-child)]:border-border md:[&>*:not(:first-child)]:pl-4 md:[&>*:not(:last-child)]:pr-4">
            {/* TEMP-HIDDEN: course rating hidden for now.
            {course.reviewCount > 0 ? (
              <span className="flex items-center gap-1.5">
                <Stars rating={course.ratingAvg} showValue size={15} />
                <span className="text-muted-foreground">({compactNumber(course.reviewCount)} ratings)</span>
              </span>
            ) : (
              <span className="flex items-center gap-1.5 font-medium">
                <Sparkles className="h-4 w-4 text-primary" /> New course
              </span>
            )}
            */}
            <span className="flex items-center gap-1.5">
              <Users className="h-4 w-4 text-muted-foreground" />
              <span className="font-medium tabular-nums">{compactNumber(course.studentCount)}</span>
              {course.studentCount === 1 ? "student" : "students"}
            </span>
            <span className="flex items-center gap-1.5">
              <Globe className="h-4 w-4 text-muted-foreground" /> {course.language}
            </span>
            <span className="flex items-center gap-1.5">
              <Clock className="h-4 w-4 text-muted-foreground" /> Updated {relativeDate(course.updatedAt)}
            </span>
          </div>
          {instructor && (
            <Link
              href={`/instructors/${instructor.id}`}
              className="group mt-6 inline-flex items-center gap-2.5 rounded-full border border-border/60 bg-background/70 py-1 pl-1 pr-3.5 text-sm shadow-sm backdrop-blur transition-colors hover:bg-background"
            >
              <Avatar className="h-7 w-7">
                <AvatarFallback className="bg-primary text-xs text-primary-foreground">
                  {initials(instructor.name)}
                </AvatarFallback>
              </Avatar>
              <span className="text-muted-foreground">
                Created by{" "}
                <span className="font-medium text-foreground group-hover:underline">{instructor.name}</span>
              </span>
            </Link>
          )}
        </div>

        {/* spacer for the floating card on desktop */}
        <div className="hidden lg:block" />
      </div>
    </section>
  );
}
