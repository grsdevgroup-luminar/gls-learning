"use client";

import Link from "next/link";
import { useParams } from "next/navigation";
import { useQuery } from "@tanstack/react-query";
import { partnerApi } from "@/lib/api/endpoints";
import { ReadOnlyCourseViewer } from "@/components/shared/read-only-course-viewer";

export default function PartnerCoursePreviewPage() {
  const { courseId } = useParams<{ courseId: string }>();
  const { data: course, isLoading, error } = useQuery({
    queryKey: ["partner-course-preview", courseId],
    queryFn: () => partnerApi.coursePreview(courseId),
    enabled: !!courseId,
  });

  if (isLoading) return <div className="p-8 text-sm text-muted-foreground">Loading course...</div>;
  if (error || !course) return (
    <div className="space-y-3 p-8">
      <p className="text-sm text-destructive">This course is unavailable or is no longer assigned to your approved delivery partner account.</p>
      <Link href="/delivery-partner/courses" className="text-sm text-primary underline">Back to courses</Link>
    </div>
  );

  return <ReadOnlyCourseViewer key={course.id} course={course} backHref="/delivery-partner/courses" accessLabel="Read-only delivery partner course access" />;
}
