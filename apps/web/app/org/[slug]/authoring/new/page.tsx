import type { Metadata } from "next";
import type { OrganizationDto } from "@grslearning/shared";
import { CourseBuilder } from "@/components/shared/course-builder";
import { serverApiOptional } from "@/lib/api/server";

export const metadata: Metadata = { title: "Create course" };

export default async function OrgNewCoursePage({ params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  // "Certified by" starts as the organization's name; the author can change it
  // (e.g. to an accrediting body such as Exemplar Global).
  const org = await serverApiOptional<OrganizationDto>(`/organizations/${slug}`);
  return (
    <CourseBuilder
      mode="instructor"
      selfPublish
      basePath={`/org/${slug}/authoring`}
      defaultCertifiedBy={org?.name ?? ""}
    />
  );
}
