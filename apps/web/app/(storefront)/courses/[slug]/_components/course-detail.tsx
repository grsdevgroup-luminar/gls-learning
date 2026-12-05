import type { CourseDetailDto, ReviewDto } from "@grslearning/shared";
import { isImageThumbnail } from "@/components/shared/course-art";
import { CourseBackdrop } from "./course-backdrop";
import { CourseComments } from "./course-comments";
import { CourseHero } from "./course-hero";
import { CoursePageContent } from "./course-page-content";
import { CoursePreviewPlayer } from "./course-preview-player";
import { CoursePurchaseCard } from "./course-purchase-card";
import { MobilePurchaseBar } from "./mobile-purchase-bar";
import { ReviewsSection } from "./reviews-section";

/** Server-rendered shell: hero, curriculum, requirements, instructor bio, and
 *  reviews are all static per request and ship as real HTML. The purchase
 *  card, preview player watermark, and review-submission dialog are the only
 *  genuinely viewer-dependent pieces — each is its own small client island. */
export function CourseDetail({
  course,
  reviews,
}: {
  course: CourseDetailDto;
  reviews: ReviewDto[];
}) {
  // Curriculum arrives a tick after the summary, so sections can still be empty.
  const previewLesson =
    course.sections?.flatMap((s) => s.lessons ?? [])?.find((l) => l.preview) ??
    course.sections[0]?.lessons[0];

  return (
    <div className="relative isolate">
      {/* Desktop: the card image on the right, ending at the price card's
          bottom edge. Mobile shows it inside the header instead. */}
      {isImageThumbnail(course.thumbnail) && <CourseBackdrop src={course.thumbnail} />}

      <CourseHero course={course} />

      <div className="mx-auto grid max-w-7xl gap-8 px-4 pb-24 lg:pb-10 lg:grid-cols-[1fr_380px]">
        <div className="min-w-0 space-y-10 pt-10">
          {previewLesson && (
            <CoursePreviewPlayer lesson={previewLesson} seed={course.thumbnail} />
          )}

          <CoursePageContent course={course} />

          <ReviewsSection course={course} initialReviews={reviews} />

          <CourseComments courseId={course.id} />
        </div>

        {/* Purchase card — pulled up to overlap the hero, then sticky. Desktop
            only: mobile gets the fixed bottom bar instead. */}
        <div data-purchase-column className="hidden min-w-0 lg:block lg:-mt-20">
          <CoursePurchaseCard course={course} />
        </div>
      </div>

      <MobilePurchaseBar course={course} />
    </div>
  );
}
