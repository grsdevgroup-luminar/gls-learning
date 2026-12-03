import type { InstructorPublicProfileDto } from "@grslearning/shared";
import { Stars } from "@/components/shared/stars";
import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar";
import { AuroraGlow } from "@/components/shared/aurora-glow";
import { HeroBackdropImage } from "@/components/shared/hero-backdrop-image";
import { compactNumber, initials } from "@/lib/format";
import { BookOpen, GraduationCap, Star, Users } from "lucide-react";

const SOCIAL_LINKS: Array<{
  key: keyof Pick<
    InstructorPublicProfileDto,
    "linkedinUrl" | "twitterUrl" | "youtubeUrl" | "facebookUrl" | "sampleUrl" | "otherUrl"
  >;
  label: string;
  glyph: React.ReactNode;
}> = [
  { key: "linkedinUrl", label: "LinkedIn", glyph: "in" },
  { key: "twitterUrl", label: "X", glyph: "X" },
  { key: "youtubeUrl", label: "YouTube", glyph: "▶" },
  { key: "facebookUrl", label: "Facebook", glyph: "f" },
  { key: "sampleUrl", label: "Portfolio", glyph: "💼" },
  { key: "otherUrl", label: "Website", glyph: "🔗" },
];

/**
 * Profile header on the page background with the site's aurora glow. When
 * the instructor's top course has an uploaded card image, it shows softly
 * behind the header on the right. Server-rendered.
 */
export function InstructorHero({
  instructor,
  backdropImage,
}: {
  instructor: InstructorPublicProfileDto;
  backdropImage?: string | null;
}) {
  const links = SOCIAL_LINKS.filter((s) => instructor[s.key]);
  const stats = [
    { icon: Users, value: compactNumber(instructor.studentCount), label: "Students" },
    { icon: BookOpen, value: String(instructor.courseCount), label: instructor.courseCount === 1 ? "Course" : "Courses" },
    ...(instructor.ratingAvg > 0
      ? [{ icon: Star, value: instructor.ratingAvg.toFixed(1), label: "Rating", stars: instructor.ratingAvg }]
      : []),
  ];

  return (
    <section className="relative isolate overflow-hidden border-b border-border">
      {backdropImage && <HeroBackdropImage src={backdropImage} />}
      <AuroraGlow className="left-[30%]" />

      <div className="mx-auto max-w-7xl px-4 py-10 md:py-14">
        <div className="grid gap-8 lg:grid-cols-[1fr_320px] lg:items-start">
          <div className="min-w-0">
            {/* Photo + name */}
            <div className="flex flex-col gap-5 sm:flex-row sm:items-center">
              <Avatar className="size-24 shrink-0 shadow-lg ring-4 ring-background md:size-28">
                {instructor.avatar && <AvatarImage src={instructor.avatar} alt="" />}
                <AvatarFallback className="brand-gradient text-3xl text-white">
                  {initials(instructor.name)}
                </AvatarFallback>
              </Avatar>
              <div className="min-w-0">
                <p className="text-xs font-semibold uppercase tracking-wide text-primary">Instructor</p>
                <h1 className="mt-1 break-words text-3xl font-bold tracking-tight md:text-4xl">
                  {instructor.name}
                </h1>
                {instructor.title && (
                  <p className="mt-2 max-w-2xl text-lg text-muted-foreground">{instructor.title}</p>
                )}
              </div>
            </div>

            {links.length > 0 && (
              <div className="mt-6 flex flex-wrap gap-2">
                {links.map((s) => (
                  <a
                    key={s.key}
                    href={instructor[s.key]!}
                    target="_blank"
                    rel="noreferrer"
                    className="inline-flex h-9 items-center gap-2 rounded-full border border-border bg-card px-3.5 text-sm font-medium text-foreground no-underline shadow-xs transition-colors hover:bg-muted"
                  >
                    <span aria-hidden className="text-xs font-bold text-muted-foreground">{s.glyph}</span>
                    {s.label}
                  </a>
                ))}
              </div>
            )}

            {instructor.bio && (
              <div className="mt-8 max-w-2xl">
                <h2 className="font-semibold">About me</h2>
                <p className="mt-2 whitespace-pre-line text-sm leading-relaxed text-foreground/85">{instructor.bio}</p>
              </div>
            )}
          </div>

          {/* At a glance */}
          <div className="rounded-2xl border border-border bg-card/80 p-5 shadow-sm backdrop-blur">
            <div className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">At a glance</div>
            <dl className="mt-4 space-y-4">
              {stats.map((s) => (
                <div key={s.label} className="flex items-center gap-3">
                  <span className="icon-tile size-9">
                    <s.icon className="size-4" />
                  </span>
                  <div className="flex min-w-0 flex-col-reverse">
                    <dt className="mt-1 text-xs text-muted-foreground">{s.label}</dt>
                    <dd className="flex items-center gap-2 text-xl font-bold leading-none tabular-nums">
                      {s.value}
                      {"stars" in s && s.stars ? <Stars rating={s.stars} size={14} /> : null}
                    </dd>
                  </div>
                </div>
              ))}
            </dl>
            <p className="mt-5 flex items-center gap-1.5 border-t border-border pt-4 text-xs text-muted-foreground">
              <GraduationCap className="size-3.5" /> Instructor since {new Date(instructor.joinedAt).getFullYear()}
            </p>
          </div>
        </div>
      </div>
    </section>
  );
}
