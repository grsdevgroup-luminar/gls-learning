import type { Metadata } from "next";
import InstructorEarningsClient from "./page-client";

export const metadata: Metadata = { title: "Earnings" };

/** `?course=<id>` opens the sales history filtered to that course — used by
 *  the "New enrollment" notification. Keyed so a second notification click
 *  while already on this page resets the filter. */
export default async function InstructorEarningsPage({
  searchParams,
}: {
  searchParams: Promise<{ course?: string | string[] }>;
}) {
  const { course } = await searchParams;
  const courseId = typeof course === "string" && course ? course : undefined;
  return <InstructorEarningsClient key={courseId ?? "all"} initialCourseId={courseId} />;
}
