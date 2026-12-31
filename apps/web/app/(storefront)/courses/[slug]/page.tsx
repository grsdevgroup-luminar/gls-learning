import type { Metadata } from "next";
import { notFound } from "next/navigation";
import type {
  CourseDetailDto,
  Paginated,
  ReviewDto,
} from "@grslearning/shared";
import { serverApiOptional, serverApi } from "@/lib/api/server";
import { CourseDetail } from "./_components/course-detail";
import { stripCourseFormatting } from "@/components/shared/formatted-course-text";

// Course details are fetched per request so authenticated organization members can
// open private courses assigned to their organization. Public review data is
// still cached independently below.
export const revalidate = 60;

async function fetchCourse(slug: string) {
  return serverApiOptional<CourseDetailDto>("/courses/" + slug);
}
export async function generateMetadata({
  params,
}: {
  params: Promise<{ slug: string }>;
}): Promise<Metadata> {
  const { slug } = await params;
  const dto = await fetchCourse(slug);
  if (!dto) return { title: "Course not found | GRS Learning" };

  return {
    title: `${dto.title} | GRS Learning`,
    description: dto.subtitle,
    openGraph: {
      title: dto.title,
      description: dto.subtitle,
      type: "website",
      images: [{ url: "/GRS-Learning.png", width: 1536, height: 1024, alt: "GRS Learning logo" }],
    },
  };
}

export default async function CoursePage({
  params,
}: {
  params: Promise<{ slug: string }>;
}) {
  const { slug } = await params;
  const dto = await fetchCourse(slug);
  if (!dto) notFound();

  // Helpful-vote state is viewer-specific, so fetch with the session cookie
  // and avoid sharing a cached anonymous response across signed-in learners.
  const reviewPage = await serverApi<Paginated<ReviewDto>>(`/courses/${dto.id}/reviews`);

  const reviews = reviewPage?.items ?? [];

  return (
    <>
      <script
        type="application/ld+json"
        dangerouslySetInnerHTML={{ __html: JSON.stringify(courseJsonLd(dto)).replace(/</g, "\\u003c") }}
      />
      <CourseDetail course={dto} reviews={reviews} />
    </>
  );
}

function courseJsonLd(dto: CourseDetailDto) {
  return {
    "@context": "https://schema.org",
    "@type": "Course",
    name: dto.title,
    description: stripCourseFormatting(dto.description || dto.subtitle),
    provider: { "@type": "Organization", name: "GRS Learning" },
    ...(dto.reviewCount > 0
      ? {
          aggregateRating: {
            "@type": "AggregateRating",
            ratingValue: dto.ratingAvg,
            reviewCount: dto.reviewCount,
          },
        }
      : {}),
  };
}
