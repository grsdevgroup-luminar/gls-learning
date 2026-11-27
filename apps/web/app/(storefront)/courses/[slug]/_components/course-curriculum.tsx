import Link from "next/link";
import type { CourseDetailDto } from "@grslearning/shared";
import { Card, CardContent } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Avatar, AvatarFallback } from "@/components/ui/avatar";
import { Stars } from "@/components/shared/stars";
import {
  Accordion,
  AccordionContent,
  AccordionItem,
  AccordionTrigger,
} from "@/components/ui/accordion";
import {
  PlayCircle,
  FileText,
  HelpCircle,
  Lock,
  Users,
  BarChart3,
  Download,
  Link2,
  ExternalLink,
} from "lucide-react";
import { courseLessonCount } from "@/lib/course-stats";
import { compactNumber, formatDurationSec, lessonTime, initials } from "@/lib/format";

/** Curriculum and instructor bio render on the server. The
 *  <Accordion> primitive is itself a client component internally; that's a
 *  self-contained boundary and doesn't force this component to be one too. */
export function CourseCurriculum({ course }: { course: CourseDetailDto }) {
  const instructor = course.instructor;
  const totalLessons = courseLessonCount(course);
  return (
    <>
      <div>
        <div className="mb-3 flex flex-wrap items-end justify-between gap-x-3 gap-y-1">
          <h2 className="text-xl font-bold">Course content</h2>
          <span className="text-sm text-muted-foreground">
            {course.sections.length} {course.sections.length === 1 ? "section" : "sections"} · {totalLessons} {totalLessons === 1 ? "lesson" : "lessons"} ·{" "}
            {formatDurationSec(course.durationSec)}
          </span>
        </div>
        <Card className="p-0">
          <Accordion defaultValue={course.sections[0] ? [course.sections[0].id] : []}>
          {course.sections?.map((s) => (
              <AccordionItem key={s.id} value={s.id} className="px-4">
                <AccordionTrigger className="w-full min-w-0 items-center gap-3">
                  <div className="grid min-w-0 flex-1 grid-cols-[minmax(0,1fr)_auto] items-center gap-3">
                    <span className="min-w-0 break-words font-medium leading-snug">{s.title}</span>
                    <span className="shrink-0 whitespace-nowrap text-xs font-normal tabular-nums text-muted-foreground">
                      {s.lessons.length} {s.lessons.length === 1 ? "lesson" : "lessons"}
                    </span>
                  </div>
                </AccordionTrigger>
                <AccordionContent>
                  <ul className="space-y-1 pb-2">
                    {s.lessons?.map((l) => (
                      <li key={l.id} className="rounded-md">
                        <div className="flex items-center gap-3 rounded-md px-2 py-1.5 text-sm hover:bg-muted/50">
                          {l.type === "VIDEO" ? (
                            <PlayCircle className="h-4 w-4 text-muted-foreground" />
                          ) : l.type === "QUIZ" ? (
                            <HelpCircle className="h-4 w-4 text-muted-foreground" />
                          ) : (
                            <FileText className="h-4 w-4 text-muted-foreground" />
                          )}
                          <span className="min-w-0 flex-1 break-words">{l.title}</span>
                          {l.preview ? (
                            <Badge variant="outline" className="h-5 text-[10px]">
                              Preview
                            </Badge>
                          ) : (
                            <Lock className="h-3 w-3 text-muted-foreground/60" />
                          )}
                          <span className="tabular-nums text-xs text-muted-foreground">
                            {lessonTime(l.durationSec)}
                          </span>
                        </div>
                        {/* Public course details omit lesson resources. They are
                            returned only through the authorized learning endpoint. */}
                        {l.preview && l.resources.length > 0 && (

                          <ul className="ml-9 mt-1 space-y-1 border-l pl-3">
                            {l.resources?.map((r) => {
                              const isFile = Boolean(r.storageKey);
                              return (
                                <li key={r.url} className="flex items-center gap-2 text-xs">
                                  {isFile ? (
                                    <FileText className="h-3.5 w-3.5 text-primary" />
                                  ) : (
                                    <Link2 className="h-3.5 w-3.5 text-primary" />
                                  )}
                                  <a
                                    href={r.url}
                                    target="_blank"
                                    rel="noopener noreferrer"
                                    {...(isFile ? { download: true } : {})}
                                    className="flex-1 truncate underline-offset-2 hover:underline"
                                    title={r.name}
                                  >
                                    {r.name}
                                  </a>
                                  {isFile && r.sizeLabel && (
                                    <span className="text-[10px] text-muted-foreground">
                                      {r.sizeLabel}
                                    </span>
                                  )}
                                  {isFile ? (
                                    <Download className="h-3 w-3 text-muted-foreground" />
                                  ) : (
                                    <ExternalLink className="h-3 w-3 text-muted-foreground" />
                                  )}
                                </li>
                              );
                            })}
                          </ul>
                        )}
                      </li>
                    ))}
                  </ul>
                </AccordionContent>
              </AccordionItem>
            ))}
          </Accordion>
        </Card>
      </div>

      {instructor && (
        <div>
          <h2 className="mb-4 text-xl font-bold">Your instructor</h2>
          <Card>
            <CardContent className="flex gap-4 pt-6">
              <Link href={`/instructors/${instructor.id}`} className="shrink-0">
                <Avatar className="h-16 w-16 transition-opacity hover:opacity-80">
                  <AvatarFallback className="brand-gradient text-lg text-white">
                    {initials(instructor.name)}
                  </AvatarFallback>
                </Avatar>
              </Link>
              <div>
                <Link href={`/instructors/${instructor.id}`} className="hover:underline">
                  <h3 className="font-semibold">{instructor.name}</h3>
                </Link>
                <p className="text-sm text-muted-foreground">{instructor.title}</p>
                <div className="mt-2 flex flex-wrap gap-x-4 gap-y-1 text-xs text-muted-foreground">
                  <span className="flex items-center gap-1">
                    <Stars rating={instructor.ratingAvg ?? 0} size={12} showValue /> rating
                  </span>
                  <span className="flex items-center gap-1">
                    <Users className="h-3.5 w-3.5" /> {compactNumber(instructor.studentCount ?? 0)} students
                  </span>
                  <span className="flex items-center gap-1">
                    <BarChart3 className="h-3.5 w-3.5" /> {instructor.courseCount ?? 0} courses
                  </span>
                </div>
                <p className="mt-3 text-sm">{instructor.bio}</p>
              </div>
            </CardContent>
          </Card>
        </div>
      )}
    </>
  );
}
