import { describe, expect, it, vi } from "vitest";
import { parseHomeCourses } from "@grslearning/shared";
import { CoursesService } from "../courses.service";

vi.mock("../course.mapper", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../course.mapper")>()),
  toCourseSummary: (row: { id: string }) => ({ id: row.id }),
}));

function makeService(homeCourses: unknown, publicIds: string[]) {
  const repo = {
    findHomeCoursePicks: vi.fn().mockResolvedValue({ homeCourses }),
    findPublicCourseSummariesByIds: vi.fn((ids: string[]) =>
      Promise.resolve(ids.filter((id) => publicIds.includes(id)).reverse().map((id) => ({ id }))),
    ),
  };
  return { service: new CoursesService(repo as never, {} as never, {} as never, {} as never), repo };
}

describe("CoursesService.homeCourses", () => {
  it("returns the picked courses in the chosen order", async () => {
    const { service } = makeService({ top: ["c3", "c1"], popular: ["c2", "c3"] }, ["c1", "c2", "c3"]);
    await expect(service.homeCourses()).resolves.toEqual({
      top: [{ id: "c3" }, { id: "c1" }],
      popular: [{ id: "c2" }, { id: "c3" }],
    });
  });

  it("skips courses that are no longer public, and falls back when none are left", async () => {
    const { service } = makeService({ top: ["gone"], popular: ["c1", "gone", "c2"] }, ["c1", "c2"]);
    await expect(service.homeCourses()).resolves.toEqual({
      top: null,
      popular: [{ id: "c1" }, { id: "c2" }],
    });
  });

  it("is automatic (null) when nothing was picked", async () => {
    const { service, repo } = makeService({}, ["c1"]);
    await expect(service.homeCourses()).resolves.toEqual({ top: null, popular: null });
    expect(repo.findPublicCourseSummariesByIds).not.toHaveBeenCalled();
  });
});

describe("parseHomeCourses", () => {
  it("ignores malformed values, duplicates and anything over the limit", () => {
    expect(parseHomeCourses(null)).toEqual({ top: [], popular: [] });
    expect(parseHomeCourses({ top: ["a", "a", 5, "b", "c", "d", "e"], popular: "x" })).toEqual({
      top: ["a", "b", "c", "d"],
      popular: [],
    });
  });
});
