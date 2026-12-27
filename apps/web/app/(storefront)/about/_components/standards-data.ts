import { ISO_STANDARD_OPTIONS, MAX_PAGE_SIZE, type CourseSummaryDto, type Paginated } from "@grslearning/shared";
import { serverApiCached } from "@/lib/api/server";
import type { StandardEntry } from "./standards-list";

const REVALIDATE_SECONDS = 300;

/** Plain-language purpose of each main standard, keyed by code without the year. */
const ABOUT: Record<string, string> = {
  "ISO 9001": "Helps organisations deliver consistent products and services, meet customer needs and keep improving.",
  "ISO 14001": "Helps organisations understand and reduce their environmental impact and meet their obligations.",
  "ISO 45001": "Helps organisations prevent work-related injury and ill health and provide safer workplaces.",
  "ISO 27001": "Helps organisations find and manage risks to the information they hold.",
  "ISO 22000": "Helps organisations across the food chain control hazards so food is safe to eat.",
  "ISO 13485": "Helps organisations that make or support medical devices meet customer and regulatory requirements.",
  "ISO 50001": "Helps organisations use energy more efficiently and track their energy performance.",
};

/** "ISO 9001:2026 — Quality Management" → code and subject. */
function parse(name: string) {
  const [code, ...rest] = name.split(" — ");
  return { code: code.trim(), subject: rest.join(" — ").trim() };
}

/** Every public course (no cookies, so organisations' private courses are left out). */
async function publicCourses(): Promise<CourseSummaryDto[]> {
  const load = (page: number) =>
    serverApiCached<Paginated<CourseSummaryDto>>(`/courses?page=${page}&pageSize=${MAX_PAGE_SIZE}`, REVALIDATE_SECONDS);
  try {
    const first = await load(1);
    const rest = await Promise.all(
      Array.from({ length: Math.max(0, first.totalPages - 1) }, (_, i) => load(i + 2)),
    );
    return [first, ...rest].flatMap((p) => p.items);
  } catch {
    return []; // The page still works without the catalogue.
  }
}

/** The built-in standards, plus any other standard a published course uses.
 *  Editions are kept apart: a 2015 course is never counted under 2026. */
export async function loadStandards(): Promise<{ main: StandardEntry[]; more: StandardEntry[] }> {
  const key = (code: string) => code.toLowerCase().replace(/\s+/g, " ");
  const main: StandardEntry[] = ISO_STANDARD_OPTIONS.map((name) => {
    const s = parse(name);
    return { ...s, about: ABOUT[s.code.replace(/:\d{4}$/, "")], courseCount: 0 };
  });
  const byCode = new Map(main.map((s) => [key(s.code), s]));
  const more: StandardEntry[] = [];

  for (const course of await publicCourses()) {
    if (!course.isoStandard?.trim()) continue;
    const s = parse(course.isoStandard);
    let entry = byCode.get(key(s.code));
    if (!entry) {
      entry = { ...s, courseCount: 0 };
      byCode.set(key(s.code), entry);
      more.push(entry);
    }
    entry.courseCount += 1;
  }
  more.sort((a, b) => a.code.localeCompare(b.code, "en", { numeric: true }));
  return { main, more };
}
