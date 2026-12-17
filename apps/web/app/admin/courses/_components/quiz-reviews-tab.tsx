"use client";

import Link from "next/link";
import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { ClipboardCheck, Clock3, Search } from "lucide-react";
import type { AdminQuizSubmissionQuery } from "@grslearning/shared";
import { adminApi } from "@/lib/api/endpoints";
import { relativeDate } from "@/lib/format";
import { useDebouncedSearch } from "@/lib/use-debounced-value";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Skeleton } from "@/components/ui/skeleton";
import { cn } from "@/lib/utils";
import {
  AdminPagination,
  AdminRowsPerPage,
  ADMIN_PAGE_SIZE_OPTIONS,
} from "../../_components/admin-pagination";

type Status = AdminQuizSubmissionQuery["status"];

const FILTERS: { value: Status; label: string }[] = [
  { value: "PENDING_REVIEW", label: "Pending review" },
  { value: "GRADED", label: "Graded" },
  { value: "ALL", label: "All" },
];

/**
 * Admin → Courses → Quiz reviews tab: quiz and final-exam submissions with
 * written answers, across every course. Each row opens the existing review
 * page (/admin/quiz-submissions/[attemptId]), where grading happens.
 */
export function QuizReviewsTab() {
  const [status, setStatus] = useState<Status>("PENDING_REVIEW");
  const [qInput, setQInput] = useState("");
  const q = useDebouncedSearch(qInput);
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState<number>(ADMIN_PAGE_SIZE_OPTIONS[0]);

  const { data, isLoading, error } = useQuery({
    queryKey: ["admin", "quiz-submissions", status, q, page, pageSize],
    queryFn: () => adminApi.quizSubmissions({ status, q: q || undefined, page, pageSize }),
  });

  return (
    <div className="space-y-4">
      <p className="text-sm text-muted-foreground">
        Quiz and final-exam submissions with written answers, from every course.
        {data ? ` ${data.pendingCount} waiting for review.` : ""}
      </p>

      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div className="relative sm:max-w-xs sm:flex-1">
          <Search className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
          <Input
            value={qInput}
            onChange={(e) => {
              setQInput(e.target.value);
              setPage(1);
            }}
            placeholder="Search student, course or quiz…"
            className="pl-9"
            aria-label="Search submissions"
          />
        </div>
        <AdminRowsPerPage
          value={pageSize}
          onChange={(value) => {
            setPageSize(value);
            setPage(1);
          }}
        />
      </div>

      <div className="flex flex-wrap gap-2" role="group" aria-label="Filter by status">
        {FILTERS.map((f) => (
          <Button
            key={f.value}
            size="sm"
            variant={status === f.value ? "default" : "outline"}
            aria-pressed={status === f.value}
            onClick={() => {
              setStatus(f.value);
              setPage(1);
            }}
          >
            {f.label}
            {f.value === "PENDING_REVIEW" && !!data?.pendingCount && (
              <span
                className={cn(
                  "ml-1 rounded-full px-1.5 text-[11px] tabular-nums",
                  status === f.value ? "bg-white/20" : "bg-warning/10 text-warning",
                )}
              >
                {data.pendingCount}
              </span>
            )}
          </Button>
        ))}
      </div>

      {error && <p className="text-sm text-destructive">Failed to load quiz submissions.</p>}

      {isLoading ? (
        <div className="space-y-3">
          {Array.from({ length: 3 }).map((_, i) => (
            <Skeleton key={i} className="h-24 rounded-xl" />
          ))}
        </div>
      ) : !data?.items.length ? (
        <Card>
          <CardContent className="py-10 text-center text-sm text-muted-foreground">
            {q
              ? "No submissions match your search."
              : status === "PENDING_REVIEW"
                ? "Nothing waiting for review."
                : "No submissions with written answers yet."}
          </CardContent>
        </Card>
      ) : (
        <div className="space-y-3">
          {data.items.map((s) => (
            <Card key={s.id}>
              <CardContent className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
                <div className="min-w-0">
                  <div className="flex flex-wrap items-center gap-2">
                    <h2 className="font-semibold [overflow-wrap:anywhere]">{s.studentName}</h2>
                    <Badge
                      variant="outline"
                      className={s.reviewStatus === "PENDING_REVIEW" ? "text-warning" : "text-success"}
                    >
                      {s.reviewStatus === "PENDING_REVIEW" ? (
                        <>
                          <Clock3 /> Pending review
                        </>
                      ) : (
                        "Graded"
                      )}
                    </Badge>
                  </div>
                  <p className="mt-1 text-sm [overflow-wrap:anywhere]">
                    {s.courseTitle} · {s.quizTitle}
                  </p>
                  <p className="mt-1 text-xs text-muted-foreground [overflow-wrap:anywhere]">
                    {s.studentEmail}
                    {/* Older attempts can be pending with no written answers recorded. */}
                    {s.writtenAnswerCount > 0
                      ? ` · ${s.pendingAnswerCount} pending of ${s.writtenAnswerCount} written answers`
                      : ""}
                    {" · "}Submitted {relativeDate(s.createdAt)}
                  </p>
                </div>
                <Button
                  className="shrink-0 self-start sm:self-auto"
                  variant={s.reviewStatus === "PENDING_REVIEW" ? "default" : "outline"}
                  render={<Link href={`/admin/quiz-submissions/${s.id}`} />}
                >
                  <ClipboardCheck /> {s.reviewStatus === "PENDING_REVIEW" ? "Review" : "View"}
                </Button>
              </CardContent>
            </Card>
          ))}
        </div>
      )}

      {data && data.total > 0 && (
        <AdminPagination
          page={page}
          totalPages={data.totalPages}
          onPageChange={setPage}
        />
      )}
    </div>
  );
}
