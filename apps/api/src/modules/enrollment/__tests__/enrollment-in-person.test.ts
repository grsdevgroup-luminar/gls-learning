import type { ConfigService } from "@nestjs/config";
import { Prisma } from "@prisma/client";
import { describe, expect, it, vi } from "vitest";
import type { Env } from "../../../config/env";
import { ROLES_KEY } from "../../../common/decorators/decorators";
import { EnrollmentController } from "../enrollment.controller";
import { EnrollmentService } from "../enrollment.service";

const cert = { id: "c1", enrollmentId: "e1", serial: "CERT-1", uniqueId: "UID-1", learnerName: "Ada", courseNumber: "C-1", pdfUrl: null, issuedAt: new Date(), courseStartDate: null, courseEndDate: null, revokedAt: null, revokedReason: null, brandingId: null };
const start = new Date("2026-12-01T00:00:00.000Z");
const end = new Date("2026-12-03T00:00:00.000Z");
const uniqueViolation = () => new Prisma.PrismaClientKnownRequestError("dup", { code: "P2002", clientVersion: "x" });

function setup(existing: unknown = null) {
  const repo = {
    findInPersonCourse: vi.fn().mockResolvedValue({ id: "course_1", title: "ISO", courseNumber: "C-1", instructorId: "inst" }),
    findEnrollmentWithCertificate: vi.fn().mockResolvedValue(existing),
    findGuestCertificate: vi.fn().mockResolvedValue(null),
    createInPersonEnrollment: vi.fn().mockResolvedValue({ id: "e1" }),
    createGuestCertificate: vi.fn().mockResolvedValue({ serial: "CERT-G" }),
    findCertificateByEnrollment: vi.fn().mockResolvedValue(null),
    findUserName: vi.fn().mockResolvedValue({ name: "Ada" }),
    findCourseNumber: vi.fn().mockResolvedValue({ courseNumber: "C-1", title: "ISO", instructorId: "inst" }),
    createCertificate: vi.fn().mockResolvedValue(cert),
    findUnclaimedCertificates: vi.fn().mockResolvedValue([]),
    attachCertificate: vi.fn().mockResolvedValue({ count: 1 }),
  };
  const accounts: Record<string, { id: string; role: string }> = {
    "ada@x.com": { id: "u1", role: "STUDENT" },
    "boss@x.com": { id: "u2", role: "ADMIN" },
    "teacher@x.com": { id: "inst", role: "INSTRUCTOR" },
  };
  const users = { findByEmail: vi.fn(async (email: string) => accounts[email] ?? null) };
  const notifications = { notify: vi.fn(), notifyEmailAfterCommit: vi.fn().mockResolvedValue(undefined) };
  const email = { sendGuestCertificateIssued: vi.fn().mockResolvedValue(undefined) };
  const service = new EnrollmentService(
    repo as never,
    { $transaction: vi.fn(async (fn: (tx: object) => unknown) => fn({})) } as never,
    { get: vi.fn(() => "https://api.example") } as unknown as ConfigService<Env, true>,
    {} as never,
    notifications as never,
    users as never,
    email as never,
  );
  return { service, repo, notifications, email };
}

const ada = { name: "", email: "ada@x.com" };
const input = { courseId: "course_1", learners: [ada], courseStartDate: "2026-12-01", courseEndDate: "2026-12-03", soldPriceCents: 45000 };

describe("issueInPerson", () => {
  it("is open to instructors and admins only, preview and account check included", () => {
    const { issueInPerson, previewInPerson, inPersonAccount } = EnrollmentController.prototype;
    for (const handler of [issueInPerson, previewInPerson, inPersonAccount])
      expect(Reflect.getMetadata(ROLES_KEY, handler)).toEqual(["INSTRUCTOR", "ADMIN"]);
  });

  it("student account: completed IN_PERSON enrollment with class dates, issued and notified", async () => {
    const { service, repo, notifications, email } = setup();
    const result = await service.issueInPerson(input, "admin_1");
    expect(repo.createInPersonEnrollment).toHaveBeenCalledWith("u1", "course_1", start, end, 45000);
    expect(repo.createCertificate.mock.calls[0]!.at(-1)).toBe("admin_1");
    expect(result).toEqual({ issued: [{ name: "Ada", email: "ada@x.com", serial: "CERT-1" }], skipped: [] });
    expect(notifications.notify).toHaveBeenCalledWith(expect.objectContaining({ userId: "u1", event: "CERTIFICATE_ISSUED" }), {});
    expect(repo.createGuestCertificate).not.toHaveBeenCalled();
    expect(email.sendGuestCertificateIssued).not.toHaveBeenCalled();
  });

  it("no student account: certificate without an enrollment, emailed only when there is an address", async () => {
    const { service, repo, notifications, email } = setup();
    const learners = [{ name: "Ben  Jones", email: "ben@x.com" }, { name: "Cal Brown" }, { name: "The Boss", email: "boss@x.com" }];
    const result = await service.issueInPerson({ ...input, learners }, "admin_1");
    expect(result.issued.map((r) => [r.name, r.email])).toEqual([["Ben Jones", "ben@x.com"], ["Cal Brown", null], ["The Boss", "boss@x.com"]]);
    expect(repo.createGuestCertificate).toHaveBeenCalledWith(expect.objectContaining({
      courseId: "course_1", courseNumber: "C-1", learnerName: "Ben Jones", learnerEmail: "ben@x.com",
      courseStartDate: start, courseEndDate: end, soldPriceCents: 45000, issuedById: "admin_1",
    }));
    expect(repo.createInPersonEnrollment).not.toHaveBeenCalled();
    expect(notifications.notify).not.toHaveBeenCalled();
    expect(email.sendGuestCertificateIssued.mock.calls.map((c) => c[0])).toEqual(["ben@x.com", "boss@x.com"]);
  });

  it("skips: no account and no name, repeats, the course's own instructor, already issued", async () => {
    const { service, repo } = setup();
    const learners = [{ name: "", email: "new@x.com" }, { name: "Cal" }, { name: "cal" }, { name: "T", email: "teacher@x.com" }];
    const result = await service.issueInPerson({ ...input, learners }, "admin_1");
    expect(result.issued.map((r) => r.name)).toEqual(["Cal"]);
    expect(result.skipped).toHaveLength(3);

    repo.findGuestCertificate.mockResolvedValue({ id: "g1" });
    const again = await service.issueInPerson({ ...input, learners: [{ name: "Cal" }, { name: "Ben", email: "ben@x.com" }] }, "admin_1");
    expect(again.issued).toEqual([]);
  });

  it("two people issuing the same email at once: the second is skipped; a serial clash is retried", async () => {
    const { service, repo } = setup();
    const learners = [{ name: "Ben", email: "ben@x.com" }];
    repo.createGuestCertificate.mockRejectedValueOnce(uniqueViolation());
    repo.findGuestCertificate.mockResolvedValueOnce(null).mockResolvedValueOnce({ id: "g1" });
    expect((await service.issueInPerson({ ...input, learners }, "a")).skipped).toHaveLength(1);
    repo.createGuestCertificate.mockRejectedValueOnce(uniqueViolation());
    expect((await service.issueInPerson({ ...input, learners }, "a")).issued).toHaveLength(1);
  });

  it("never touches an online enrollment or re-issues an existing certificate", async () => {
    for (const existing of [{ id: "e0", type: "ONLINE", certificate: null }, { id: "e0", type: "IN_PERSON", certificate: { id: "c0" } }]) {
      const { service, repo } = setup(existing);
      const result = await service.issueInPerson(input, "admin_1");
      expect(result.issued).toEqual([]);
      expect(repo.createInPersonEnrollment).not.toHaveBeenCalled();
      expect(repo.createCertificate).not.toHaveBeenCalled();
    }
  });

  it("preview reports the same outcomes and writes nothing", async () => {
    const { service, repo, email } = setup();
    const learners = [ada, { name: "Ben", email: "ben@x.com" }, { name: "", email: "new@x.com" }];
    const rows = await service.previewInPerson({ ...input, learners });
    expect(rows.map((r) => r.outcome)).toEqual(["account", "guest", "skip"]);
    expect(repo.createGuestCertificate).not.toHaveBeenCalled();
    expect(repo.createInPersonEnrollment).not.toHaveBeenCalled();
    expect(email.sendGuestCertificateIssued).not.toHaveBeenCalled();
  });

  it("account check says yes only for student accounts, and nothing about them", async () => {
    const { service } = setup();
    expect(await service.inPersonAccount("ada@x.com")).toEqual({ hasAccount: true });
    expect(await service.inPersonAccount("boss@x.com")).toEqual({ hasAccount: false });
    expect(await service.inPersonAccount("nobody@x.com")).toEqual({ hasAccount: false });
  });

  it("an account's own name wins over a typed one", async () => {
    const { service } = setup();
    const learners = [{ name: "Wrong Name", email: "ada@x.com" }];
    expect((await service.previewInPerson({ ...input, learners }))[0]).toMatchObject({ name: "", outcome: "account" });
    expect((await service.issueInPerson({ ...input, learners }, "a")).issued[0]).toMatchObject({ name: "Ada" });
  });

  it("rejects a course that isn't published", async () => {
    const { service, repo } = setup();
    repo.findInPersonCourse.mockResolvedValue(null);
    await expect(service.issueInPerson(input, "admin_1")).rejects.toThrow("Course is not published");
  });
});

describe("claimCertificates", () => {
  const unclaimed = { id: "g1", courseId: "course_1", courseStartDate: start, courseEndDate: end, issuedAt: end, soldPriceCents: 45000, revokedAt: null as Date | null, course: { title: "ISO" } };

  it("moves the certificate onto an in-person enrollment and notifies in-app only", async () => {
    const { service, repo, notifications } = setup();
    repo.findUnclaimedCertificates.mockResolvedValue([unclaimed]);
    await service.claimCertificates("u9", "ben@x.com");
    expect(repo.createInPersonEnrollment).toHaveBeenCalledWith("u9", "course_1", start, end, 45000, {});
    expect(repo.attachCertificate).toHaveBeenCalledWith("g1", "e1", {});
    expect(notifications.notify).toHaveBeenCalledWith(expect.objectContaining({ userId: "u9", skipEmail: true }), {});
    expect(notifications.notifyEmailAfterCommit).not.toHaveBeenCalled();
  });

  it("leaves it alone when already on the course, and stays quiet about a removed one", async () => {
    const taken = setup({ id: "e0", type: "ONLINE", certificate: null });
    taken.repo.findUnclaimedCertificates.mockResolvedValue([unclaimed]);
    await taken.service.claimCertificates("u9", "ben@x.com");
    expect(taken.repo.attachCertificate).not.toHaveBeenCalled();

    const revoked = setup();
    revoked.repo.findUnclaimedCertificates.mockResolvedValue([{ ...unclaimed, revokedAt: new Date() }]);
    await revoked.service.claimCertificates("u9", "ben@x.com");
    expect(revoked.repo.attachCertificate).toHaveBeenCalled();
    expect(revoked.notifications.notify).not.toHaveBeenCalled();
  });
});
