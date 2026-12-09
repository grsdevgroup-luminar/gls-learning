import type { Metadata } from "next";
import { CourseBuilder } from "@/components/shared/course-builder";

export const metadata: Metadata = { title: "Create course" };

export default async function OrgNewCoursePage({ params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  return <CourseBuilder mode="instructor" selfPublish basePath={`/org/${slug}/authoring`} />;
}
