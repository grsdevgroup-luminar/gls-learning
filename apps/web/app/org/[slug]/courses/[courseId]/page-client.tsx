"use client";

import { useParams } from "next/navigation";
import { useQuery } from "@tanstack/react-query";
import { orgApi } from "@/lib/api/endpoints";
import { ReadOnlyCourseViewer } from "@/components/shared/read-only-course-viewer";

export function OrgCourseViewer() {
  const params = useParams<{ slug: string; courseId: string }>();
  const { data: org } = useQuery({
    queryKey: ["org", params.slug],
    queryFn: () => orgApi.bySlug(params.slug),
    enabled: !!params.slug,
  });
  const { data: course, isLoading, error } = useQuery({
    queryKey: ["org-course-preview", org?.id, params.courseId],
    queryFn: () => orgApi.coursePreview(org!.id, params.courseId),
    enabled: !!org?.id && !!params.courseId,
  });

  if (isLoading || !org) return <div className="p-8 text-sm text-muted-foreground">Loading course...</div>;
  if (error || !course) return <div className="p-8 text-sm text-destructive">This course is unavailable or is no longer assigned to your organization.</div>;

  return <ReadOnlyCourseViewer key={course.id} course={course} backHref={`/org/${params.slug}/courses`} accessLabel="Read-only organization course access" />;
}
