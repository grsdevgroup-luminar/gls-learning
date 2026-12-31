import { expect, it, vi } from "vitest";
import { AdminService } from "../admin.service";

// The students page moves to `totalPages` when it is past the end, and the API
// rejects page 0, so an empty result must still report one page.
it("reports one page when no students match", async () => {
  const repo = { findStudentsPage: vi.fn().mockResolvedValue([[], 0]) };
  const service = new AdminService(
    repo as never,
    {} as never,
    {} as never,
    {} as never,
    {} as never,
  );

  const res = await service.students({ q: "deleted@example.com", page: 1, pageSize: 10 });

  expect(res).toMatchObject({ items: [], total: 0, totalPages: 1 });
});
