import type { ConfigService } from "@nestjs/config";
import { describe, expect, it, vi } from "vitest";
import type { Env } from "../../../config/env";
import { ROLES_KEY } from "../../../common/decorators/decorators";
import { EnrollmentController } from "../enrollment.controller";
import { EnrollmentService } from "../enrollment.service";

const cert = { id: "c1", enrollmentId: "e1", serial: "CERT-1", uniqueId: "UID-1", learnerName: "Ada", courseNumber: "C-1", pdfUrl: null, issuedAt: new Date(), courseStartDate: null, courseEndDate: null, revokedAt: null, revokedReason: null, brandingId: null };

function setup(existing: unknown = null) {
  const repo = {
    findInPersonCourse: vi.fn().mockResolvedValue({ id: "course_1" }),
    findEnrollmentWithCertificate: vi.fn().mockResolvedValue(existing),
    createInPersonEnrollment: vi.fn().mockResolvedValue({ id: "e1" }),
    findCertificateByEnrollment: vi.fn().mockResolvedValue(null),
    findUserName: vi.fn().mockResolvedValue({ name: "Ada" }),
    findCourseNumber: vi.fn().mockResolvedValue({ courseNumber: "C-1", title: "ISO", instructorId: "inst" }),
    createCertificate: vi.fn().mockResolvedValue(cert),
  };
  const users = {
    findByEmail: vi.fn(async (email: string) =>
      email === "ada@x.com" ? { id: "u1", role: "STUDENT" } : email === "boss@x.com" ? { id: "u2", role: "ADMIN" } : null),
  };
  const notifications = { notify: vi.fn(), notifyEmailAfterCommit: vi.fn().mockResolvedValue(undefined) };
  const service = new EnrollmentService(
    repo as never,
    { $transaction: vi.fn(async (fn: (tx: object) => unknown) => fn({})) } as never,
    { get: vi.fn(() => "https://api.example") } as unknown as ConfigService<Env, true>,
    {} as never,
    notifications as never,
    users as never,
  );
  return { service, repo, notifications };
}

const input = { courseId: "course_1", emails: ["ada@x.com", "boss@x.com", "nobody@x.com"], courseStartDate: "2026-12-01", courseEndDate: "2026-12-03", soldPriceCents: 45000 };

describe("issueInPerson", () => {
  it("is open to instructors and admins only", () => {
    expect(Reflect.getMetadata(ROLES_KEY, EnrollmentController.prototype.issueInPerson)).toEqual(["INSTRUCTOR", "ADMIN"]);
  });

  it("creates a completed IN_PERSON enrollment with class dates, issues and notifies; skips non-students", async () => {
    const { service, repo, notifications } = setup();
    const result = await service.issueInPerson(input, "admin_1");
    expect(repo.createInPersonEnrollment).toHaveBeenCalledWith("u1", "course_1", new Date("2026-12-01T00:00:00.000Z"), new Date("2026-12-03T00:00:00.000Z"), 45000);
    expect(repo.createCertificate.mock.calls[0].at(-1)).toBe("admin_1");
    expect(result.issued).toEqual([{ email: "ada@x.com", serial: "CERT-1" }]);
    expect(result.skipped.map((s) => s.email)).toEqual(["boss@x.com", "nobody@x.com"]);
    expect(notifications.notify).toHaveBeenCalledWith(expect.objectContaining({ userId: "u1", event: "CERTIFICATE_ISSUED" }), {});
  });

  it("never touches an online enrollment or re-issues an existing certificate", async () => {
    for (const existing of [{ id: "e0", type: "ONLINE", certificate: null }, { id: "e0", type: "IN_PERSON", certificate: { id: "c0" } }]) {
      const { service, repo } = setup(existing);
      const result = await service.issueInPerson({ ...input, emails: ["ada@x.com"] }, "admin_1");
      expect(result.issued).toEqual([]);
      expect(repo.createInPersonEnrollment).not.toHaveBeenCalled();
      expect(repo.createCertificate).not.toHaveBeenCalled();
    }
  });

  it("rejects a course that isn't published", async () => {
    const { service, repo } = setup();
    repo.findInPersonCourse.mockResolvedValue(null);
    await expect(service.issueInPerson(input, "admin_1")).rejects.toThrow("Course is not published");
  });
});
