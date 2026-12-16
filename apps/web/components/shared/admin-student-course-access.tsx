"use client";

import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { BookOpen, Gift, Loader2, Search, Trash2 } from "lucide-react";
import { toast } from "sonner";
import { adminApi } from "@/lib/api/endpoints";
import { getApiErrorMessage } from "@/lib/api/errors";
import { useDebouncedValue } from "@/lib/use-debounced-value";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { Skeleton } from "@/components/ui/skeleton";

/**
 * Platform-admin "Courses" tab: give a student courses directly (no order,
 * no payment) and remove courses an admin gave. Removal is only offered for
 * admin-given courses, and the API refuses it when the student paid, holds
 * the course through an organization or delivery partner, or has a
 * certificate for it.
 */
export function AdminStudentCourseAccess({ studentId }: { studentId: string }) {
  const qc = useQueryClient();
  const [search, setSearch] = useState("");
  const q = useDebouncedValue(search.trim(), 300);
  const [selected, setSelected] = useState<Record<string, string>>({});

  const grantable = useQuery({
    queryKey: ["admin", "student-grantable-courses", studentId, q],
    queryFn: () =>
      adminApi.courses({ grantableToUserId: studentId, q: q || undefined, page: 1, pageSize: 20 }),
  });
  const grants = useQuery({
    queryKey: ["admin", "student-course-access", studentId],
    queryFn: () => adminApi.studentCourseAccess(studentId),
  });

  const refresh = () => {
    void qc.invalidateQueries({ queryKey: ["admin", "student-grantable-courses", studentId] });
    void qc.invalidateQueries({ queryKey: ["admin", "student-course-access", studentId] });
    void qc.invalidateQueries({ queryKey: ["admin", "student-profile", studentId] });
    void qc.invalidateQueries({ queryKey: ["admin", "student-activity", studentId] });
    void qc.invalidateQueries({ queryKey: ["admin", "students"] });
  };

  const grant = useMutation({
    mutationFn: (courseIds: string[]) => adminApi.grantCourseAccess(studentId, courseIds),
    onSuccess: (res) => {
      setSelected({});
      refresh();
      if (res.granted.length) {
        toast.success(
          res.granted.length === 1
            ? `Access given to "${res.granted[0].courseTitle}"`
            : `Access given to ${res.granted.length} courses`,
        );
      }
      for (const s of res.skipped) {
        toast.warning(`${s.courseTitle ?? "Course"} not given`, { description: s.reason });
      }
    },
    onError: (e) => toast.error(getApiErrorMessage(e)),
  });

  const remove = useMutation({
    mutationFn: (courseId: string) => adminApi.removeCourseAccess(studentId, courseId),
    onSuccess: () => {
      refresh();
      toast.success("Course access removed");
    },
    onError: (e) => toast.error(getApiErrorMessage(e)),
  });

  const selectedIds = Object.keys(selected);
  const toggle = (id: string, title: string) =>
    setSelected((prev) => {
      const next = { ...prev };
      if (next[id]) delete next[id];
      else next[id] = title;
      return next;
    });

  return (
    <div className="space-y-6">
      <section className="space-y-3">
        <div>
          <h3 className="flex items-center gap-2 text-sm font-semibold">
            <Gift className="h-4 w-4" /> Give course access
          </h3>
          <p className="mt-1 text-xs text-muted-foreground">
            The student is enrolled straight away, with no order or payment, and gets a notification.
            Only published GRS courses they don&apos;t already have are listed.
          </p>
        </div>

        <div className="relative">
          <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
          <Input
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search courses"
            className="pl-9"
            aria-label="Search courses"
          />
        </div>

        <div className="max-h-64 overflow-auto rounded-lg border">
          {grantable.isLoading ? (
            <div className="space-y-2 p-3">
              {Array.from({ length: 4 }).map((_, i) => <Skeleton key={i} className="h-8" />)}
            </div>
          ) : grantable.isError ? (
            <p className="p-4 text-sm text-destructive">Couldn&apos;t load courses.</p>
          ) : !grantable.data?.items.length ? (
            <p className="p-4 text-center text-sm text-muted-foreground">
              {q ? "No courses match your search." : "No more courses to give this student."}
            </p>
          ) : (
            <ul className="divide-y">
              {grantable.data.items.map((course) => (
                <li key={course.id}>
                  <label className="flex cursor-pointer items-center gap-3 px-3 py-2.5 text-sm hover:bg-muted/50">
                    <Checkbox
                      checked={!!selected[course.id]}
                      onCheckedChange={() => toggle(course.id, course.title)}
                    />
                    <span className="min-w-0 flex-1 [overflow-wrap:anywhere]">{course.title}</span>
                    {course.visibility === "PRIVATE" && (
                      <span className="shrink-0 text-xs text-muted-foreground">Private</span>
                    )}
                  </label>
                </li>
              ))}
            </ul>
          )}
        </div>

        <div className="flex flex-wrap items-center justify-between gap-3">
          <span className="text-xs text-muted-foreground">
            {selectedIds.length ? `${selectedIds.length} selected` : "Select one or more courses"}
          </span>
          <Button
            size="sm"
            disabled={!selectedIds.length || grant.isPending}
            onClick={() => grant.mutate(selectedIds)}
          >
            {grant.isPending && <Loader2 className="h-4 w-4 animate-spin" />}
            Give access{selectedIds.length ? ` (${selectedIds.length})` : ""}
          </Button>
        </div>
      </section>

      <section className="space-y-3">
        <h3 className="flex items-center gap-2 text-sm font-semibold">
          <BookOpen className="h-4 w-4" /> Given by an admin
        </h3>
        {grants.isLoading ? (
          <div className="space-y-2">
            {Array.from({ length: 2 }).map((_, i) => <Skeleton key={i} className="h-14 rounded-lg" />)}
          </div>
        ) : !grants.data?.length ? (
          <p className="rounded-lg border border-dashed p-4 text-center text-sm text-muted-foreground">
            No courses given by an admin.
          </p>
        ) : (
          <ul className="space-y-2">
            {grants.data.map((g) => (
              <li
                key={g.courseId}
                className="flex flex-col gap-2 rounded-lg border p-3 sm:flex-row sm:items-center sm:gap-3"
              >
                <div className="min-w-0 flex-1">
                  <div className="text-sm font-medium [overflow-wrap:anywhere]">{g.courseTitle}</div>
                  <div className="text-xs text-muted-foreground">
                    Given {new Date(g.grantedAt).toLocaleDateString()}
                    {g.grantedBy ? ` by ${g.grantedBy.name}` : ""}
                  </div>
                  {g.removeBlockedReason && (
                    <div className="mt-1 text-xs text-muted-foreground">
                      Can&apos;t remove: {g.removeBlockedReason}
                    </div>
                  )}
                </div>
                <Button
                  size="sm"
                  variant="outline"
                  className="shrink-0 self-start sm:self-auto"
                  disabled={!!g.removeBlockedReason || remove.isPending}
                  onClick={() => {
                    if (
                      window.confirm(
                        `Remove "${g.courseTitle}" from this student? Their progress in it will be deleted.`,
                      )
                    )
                      remove.mutate(g.courseId);
                  }}
                >
                  {remove.isPending && remove.variables === g.courseId ? (
                    <Loader2 className="h-4 w-4 animate-spin" />
                  ) : (
                    <Trash2 className="h-4 w-4" />
                  )}
                  Remove
                </Button>
              </li>
            ))}
          </ul>
        )}
      </section>
    </div>
  );
}
