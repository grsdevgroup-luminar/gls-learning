import type { Metadata } from "next";
import { RevisionAwareBuilder } from "@/app/instructor/courses/[id]/edit/page-client";

export const metadata: Metadata = { title: "Edit course" };

export default async function OrgEditCoursePage({ params }: { params: Promise<{ slug: string; id: string }> }) {
  const { slug, id } = await params;
  return <RevisionAwareBuilder id={id} basePath={`/org/${slug}/authoring`} selfPublish />;
}
