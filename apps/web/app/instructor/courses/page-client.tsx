"use client";

import Link from "next/link";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { instructorApi, type CourseDeletionRequestDto, type CourseSummaryDto } from "@/lib/api/endpoints";
import { getApiErrorMessage } from "@/lib/api/errors";
import { ApprovalGate } from "../_components/approval-gate";
import { CourseStatusBadge } from "@/components/shared/course-status-badge";
import { CourseArt } from "@/components/shared/course-art";
import { Stars } from "@/components/shared/stars";
import { ReasonConfirmDialog } from "@/components/shared/reason-confirm-dialog";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { formatAud, compactNumber, relativeDate } from "@/lib/format";
import { Plus, Users, Pencil, Eye, Sparkles, Trash2, Clock, ClipboardCheck } from "lucide-react";
import { toast } from "sonner";

export default function InstructorCourses() {
  const qc = useQueryClient();
  const { data: courses, isLoading, error } = useQuery({
    queryKey: ["instructor", "courses"],
    queryFn: instructorApi.courses,
    // Admin approvals happen in another session, so local cache invalidation
    // cannot reliably refresh this live-course list.
    staleTime: 0,
    refetchOnMount: "always",
    refetchOnWindowFocus: true,
    refetchInterval: 30_000,
  });
  const { data: deletionRequests } = useQuery({
    queryKey: ["instructor", "course-deletion-requests"],
    queryFn: instructorApi.myCourseDeletionRequests,
  });

  const count = courses?.length ?? 0;
  const pendingByCourseId = new Map(
    (deletionRequests ?? [])
      .filter((r) => r.status === "PENDING" && r.courseId)
      .map((r) => [r.courseId as string, r]),
  );

  const requestDeletionMutation = useMutation({
    mutationFn: ({ id, reason }: { id: string; reason: string }) =>
      instructorApi.requestCourseDeletion(id, reason),
    onSuccess: () => {
      toast.success("Deletion request sent", { description: "An admin will review it shortly." });
      void qc.invalidateQueries({ queryKey: ["instructor", "course-deletion-requests"] });
    },
    onError: (err) => toast.error(getApiErrorMessage(err)),
  });

  return (
    <ApprovalGate>
      <div className="space-y-6 p-6 md:p-8">
        <header className="flex flex-wrap items-center justify-between gap-4">
          <div>
            <h1 className="font-heading text-2xl font-bold tracking-tight">My Courses</h1>
            {isLoading ? (
              <div className="mt-1 h-4 w-24 animate-pulse rounded bg-muted" />
            ) : (
              <p className="text-sm text-muted-foreground">
                {count} {count === 1 ? "course" : "courses"}
              </p>
            )}
          </div>
          <Button render={<Link href="/instructor/courses/new" />}><Plus /> Create course</Button>
        </header>

        {error && (
          <p className="text-sm text-destructive">Failed to load courses.</p>
        )}

        {isLoading ? (
          <div className="space-y-3">
            {[...Array(3)].map((_, i) => (
              <Card key={i} variant="interactive" className="flex-col gap-4 p-4 sm:flex-row sm:items-center">
                <div className="h-16 w-28 animate-pulse rounded-lg bg-muted" />
                <div className="flex-1 space-y-2">
                  <div className="h-5 w-48 animate-pulse rounded bg-muted" />
                  <div className="h-3 w-32 animate-pulse rounded bg-muted" />
                  <div className="h-3 w-40 animate-pulse rounded bg-muted" />
                </div>
              </Card>
            ))}
          </div>
        ) : count === 0 ? (
          <Card variant="elevated" className="items-center py-14 text-center">
            <CardContent className="flex flex-col items-center gap-3">
              <span
                className="icon-tile grid size-12 place-items-center"
                style={{ ["--tile" as string]: "var(--tint-violet)" } as React.CSSProperties}
              >
                <Sparkles className="size-6" />
              </span>
              <p className="font-heading font-semibold">No courses yet</p>
              <p className="mx-auto max-w-sm text-sm text-muted-foreground">
                Create your first course and submit it for review to start teaching.
              </p>
              <Button render={<Link href="/instructor/courses/new" />}><Plus /> Create course</Button>
            </CardContent>
          </Card>
        ) : (
          <div className="space-y-3">
            {(courses ?? []).map((c) => (
              <CourseCard
                key={c.id}
                course={c}
                pendingRequest={pendingByCourseId.get(c.id) ?? null}
                onRequestDeletion={async (reason) => {
                  await requestDeletionMutation.mutateAsync({ id: c.id, reason });
                }}
                requestPending={requestDeletionMutation.isPending}
              />
            ))}
          </div>
        )}
      </div>
    </ApprovalGate>
  );
}

function CourseCard({
  course,
  pendingRequest,
  onRequestDeletion,
  requestPending,
}: {
  course: CourseSummaryDto;
  pendingRequest: CourseDeletionRequestDto | null;
  onRequestDeletion: (reason: string) => Promise<void>;
  requestPending: boolean;
}) {
  const lessonCount = course.lessonCount ?? 0;

  return (
    <Card variant="interactive" className="flex-col gap-4 p-4 sm:flex-row sm:items-center">
      <CourseArt seed={course.thumbnail} title={course.title} className="h-16 w-28 shrink-0 rounded-lg" iconSize={24} />
      <div className="min-w-0 flex-1">
        <div className="flex flex-wrap items-center gap-2">
          <span className="truncate font-semibold">{course.title}</span>
          {course.archivedAt ? <Badge variant="outline" className="text-muted-foreground">Archived</Badge> : <CourseStatusBadge status={course.status} />}
        </div>
        <p className="mt-0.5 truncate text-sm text-muted-foreground">{course.subtitle}</p>
        <div className="mt-1.5 flex flex-wrap items-center gap-3 text-xs text-muted-foreground">
          <span>{lessonCount} lessons</span>
          <span className="inline-flex items-center gap-1">
            <Users className="size-3" /> {compactNumber(course.studentCount)}
          </span>
          {course.ratingAvg > 0 && <Stars rating={course.ratingAvg} size={11} showValue />}
          <span>{formatAud(course.basePriceCents / 100).replace(".00", "")} base price</span>
          <span>Added {new Date(course.createdAt).toLocaleDateString()}</span>
          <span>Updated {relativeDate(course.updatedAt)}</span>
        </div>
      </div>
      <div className="flex w-full flex-col items-stretch gap-2 sm:w-auto sm:shrink-0 sm:flex-row sm:items-center">
        {course.status === "PUBLISHED" && (
          <Button variant="ghost" size="sm" render={<Link href={`/courses/${course.slug}`} />}>
            <Eye /> View
          </Button>
        )}
        <Button variant="outline" size="sm" render={<Link href={`/instructor/courses/${course.id}/quiz-submissions`} />}>
          <ClipboardCheck /> Quiz/Final Exam submissions
        </Button>
        <Button variant="outline" size="sm" render={<Link href={`/instructor/courses/${course.id}/edit`} />}>
          <Pencil /> Edit
        </Button>
        {pendingRequest ? (
          <Badge variant="outline" className="text-warning border-warning/30 bg-warning/10">
            <Clock data-icon="inline-start" /> Deletion requested
          </Badge>
        ) : (
          <ReasonConfirmDialog
            trigger={
              <Button variant="outline" size="sm" className="text-destructive hover:text-destructive">
                <Trash2 /> Request deletion
              </Button>
            }
            title={`Request deletion of "${course.title}"?`}
            description="An admin will review your request. The course is only removed once they approve it."
            reasonLabel="Reason for deletion"
            reasonPlaceholder="e.g. Content is outdated and I won't be updating it"
            confirmLabel="Send request"
            pending={requestPending}
            onConfirm={(reason) => onRequestDeletion(reason)}
          />
        )}
      </div>
    </Card>
  );
}
