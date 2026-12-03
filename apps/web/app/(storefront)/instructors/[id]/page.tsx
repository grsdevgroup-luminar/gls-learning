import type { Metadata } from "next";
import { notFound } from "next/navigation";
import type { CourseSummaryDto, InstructorPublicProfileDto, Paginated } from "@grslearning/shared";
import { isImageThumbnail } from "@/components/shared/course-art";
import { serverApiCachedOptional } from "@/lib/api/server";
import { InstructorHero } from "./_components/instructor-hero";
import { InstructorCourses } from "./_components/instructor-courses";

// Instructor profiles include user-controlled avatars. Read them fresh so
// an upload is visible immediately in the admin/public profile view.
export const revalidate = 0;

async function fetchInstructor(id: string) {
  return serverApiCachedOptional<InstructorPublicProfileDto>(`/instructors/${id}`, revalidate);
}

/** Card image of the instructor's most popular course that has one, for the
 *  header background. Decorative, so a failed lookup just means no image. */
async function fetchBackdropImage(id: string): Promise<string | null> {
  try {
    const page = await serverApiCachedOptional<Paginated<CourseSummaryDto>>(
      `/courses?instructorId=${encodeURIComponent(id)}&sort=popular&pageSize=6`,
      300,
    );
    return (page?.items ?? []).map((c) => c.thumbnail).find(isImageThumbnail) ?? null;
  } catch {
    return null;
  }
}

export async function generateMetadata({
  params,
}: {
  params: Promise<{ id: string }>;
}): Promise<Metadata> {
  const { id } = await params;
  const instructor = await fetchInstructor(id);
  if (!instructor) return { title: "Instructor not found | GRS Learning" };

  return {
    title: `${instructor.name} | GRS Learning`,
    description: instructor.title || instructor.bio,
  };
}

export default async function InstructorPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const { id } = await params;
  const [instructor, backdropImage] = await Promise.all([fetchInstructor(id), fetchBackdropImage(id)]);
  if (!instructor) notFound();

  return (
    <>
      <InstructorHero instructor={instructor} backdropImage={backdropImage} />
      <InstructorCourses instructorId={instructor.id} />
    </>
  );
}
