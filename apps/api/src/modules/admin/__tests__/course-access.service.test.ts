import { describe, expect, it, vi, beforeEach } from "vitest";
import { AdminCourseAccessService } from "../course-access.service";
import {
  COURSE_ACCESS_GRANTED,
  COURSE_ACCESS_REMOVED,
} from "../course-access.repository";

const course = (over: Record<string, unknown> = {}) => ({
  id: "c1",
  title: "ISO 9001 Lead Auditor",
  status: "PUBLISHED",
  archivedAt: null,
  ownerOrgId: null,
  instructorId: "inst",
  revisionOfId: null,
  ...over,
});

function setup() {
  const tx = { tx: true };
  const repo = {
    findUser: vi.fn().mockResolvedValue({ id: "u1", role: "STUDENT" }),
    findCourses: vi.fn().mockResolvedValue([course()]),
    findEnrollments: vi.fn().mockResolvedValue([]),
    findGrantEvents: vi.fn().mockResolvedValue([]),
    findUsersByIds: vi.fn().mockResolvedValue([{ id: "admin", name: "Admin One" }]),
    hasActiveOrgOrPartnerPath: vi.fn().mockResolvedValue(false),
    deleteEnrollment: vi.fn().mockResolvedValue(1),
    runTransaction: vi.fn((fn: (t: unknown) => unknown) => fn(tx)),
    findPendingOrders: vi.fn().mockResolvedValue([]),
    recordAccessEvent: vi.fn().mockResolvedValue({}),
    markOrderFailedIfPending: vi.fn().mockResolvedValue({ count: 1 }),
  };
  const enrollment = {
    enrollMany: vi.fn().mockResolvedValue(undefined),
    adminGrantBlockReason: vi.fn().mockResolvedValue(null),
    hasUnrefundedPurchase: vi.fn().mockResolvedValue(false),
  };
  const notifications = { notify: vi.fn().mockResolvedValue(undefined) };
  const payments = { reconcilePendingPayment: vi.fn() };
  const orders = { fulfill: vi.fn().mockResolvedValue(undefined) };
  const service = new AdminCourseAccessService(
    repo as never,
    enrollment as never,
    notifications as never,
    payments as never,
    orders as never,
  );
  return { service, repo, enrollment, notifications, payments, orders, tx };
}

describe("AdminCourseAccessService.grant", () => {
  let s: ReturnType<typeof setup>;
  beforeEach(() => {
    s = setup();
  });

  it("enrolls through the normal enrollment path, audits and notifies", async () => {
    const res = await s.service.grant("u1", ["c1"], "admin");
    expect(res).toEqual({ granted: [{ courseId: "c1", courseTitle: "ISO 9001 Lead Auditor" }], skipped: [] });
    expect(s.enrollment.enrollMany).toHaveBeenCalledWith(s.tx, "u1", ["c1"]);
    expect(s.repo.recordAccessEvent).toHaveBeenCalledWith(
      expect.objectContaining({
        action: COURSE_ACCESS_GRANTED,
        entity: "Course",
        entityId: "c1",
        affectedUserId: "u1",
        actorUserId: "admin",
      }),
      s.tx,
    );
    expect(s.notifications.notify).toHaveBeenCalledWith(
      expect.objectContaining({ userId: "u1", event: "COURSE_ACCESS_GRANTED" }),
    );
  });

  it("skips a course with a payment still in progress, and enrolls nothing", async () => {
    s.repo.findPendingOrders.mockResolvedValue([{ id: "o1" }]);
    s.payments.reconcilePendingPayment.mockResolvedValue({ status: "RESUME" });
    const res = await s.service.grant("u1", ["c1"], "admin");
    expect(res.granted).toEqual([]);
    expect(res.skipped[0].reason).toMatch(/payment in progress/);
    expect(s.repo.markOrderFailedIfPending).not.toHaveBeenCalled();
    expect(s.enrollment.enrollMany).not.toHaveBeenCalled();
  });

  it("fulfils a payment that already went through instead of giving the course free", async () => {
    s.repo.findPendingOrders.mockResolvedValue([{ id: "o1" }]);
    s.payments.reconcilePendingPayment.mockResolvedValue({ status: "PAID", providerPaymentId: "pi_1" });
    const res = await s.service.grant("u1", ["c1"], "admin");
    expect(s.orders.fulfill).toHaveBeenCalledWith("o1", "pi_1");
    expect(res.skipped[0].reason).toMatch(/just paid/);
    expect(s.enrollment.enrollMany).not.toHaveBeenCalled();
    expect(s.repo.recordAccessEvent).not.toHaveBeenCalled();
  });

  it("fails the whole grant, and sends no notification, if its record can't be written", async () => {
    s.repo.recordAccessEvent.mockRejectedValue(new Error("db down"));
    await expect(s.service.grant("u1", ["c1"], "admin")).rejects.toThrow("db down");
    expect(s.notifications.notify).not.toHaveBeenCalled();
  });

  it("closes an abandoned payment, then gives the course", async () => {
    s.repo.findPendingOrders.mockResolvedValue([{ id: "o1" }]);
    s.payments.reconcilePendingPayment.mockResolvedValue({ status: "ABANDONED" });
    const res = await s.service.grant("u1", ["c1"], "admin");
    expect(s.repo.markOrderFailedIfPending).toHaveBeenCalledWith("o1", "u1");
    expect(res.granted).toHaveLength(1);
    expect(s.enrollment.enrollMany).toHaveBeenCalled();
  });

  it("skips courses that can't or needn't be given, and enrolls nothing for them", async () => {
    s.repo.findCourses.mockResolvedValue([
      course({ id: "draft", status: "DRAFT" }),
      course({ id: "archived", archivedAt: new Date() }),
      course({ id: "org", ownerOrgId: "o1" }),
      course({ id: "own", instructorId: "u1" }),
      course({ id: "have" }),
    ]);
    s.repo.findEnrollments.mockResolvedValue([{ id: "e", courseId: "have", certificate: null }]);
    const res = await s.service.grant("u1", ["draft", "archived", "org", "own", "have", "missing"], "admin");
    expect(res.granted).toEqual([]);
    expect(res.skipped.map((x) => x.courseId)).toEqual(["draft", "archived", "org", "own", "have", "missing"]);
    expect(s.enrollment.enrollMany).not.toHaveBeenCalled();
    expect(s.notifications.notify).not.toHaveBeenCalled();
  });

  it("skips a course whose access an organization revoked, instead of creating a dead enrollment", async () => {
    s.enrollment.adminGrantBlockReason.mockResolvedValue("Access to this course was revoked");
    const res = await s.service.grant("u1", ["c1"], "admin");
    expect(res.granted).toEqual([]);
    expect(res.skipped[0].reason).toMatch(/revoked.*Memberships/);
    expect(s.enrollment.enrollMany).not.toHaveBeenCalled();
  });

  it("only gives courses to student accounts", async () => {
    s.repo.findUser.mockResolvedValue({ id: "u1", role: "INSTRUCTOR" });
    await expect(s.service.grant("u1", ["c1"], "admin")).rejects.toThrow(/student accounts/);
    s.repo.findUser.mockResolvedValue(null);
    await expect(s.service.grant("u1", ["c1"], "admin")).rejects.toThrow(/not found/);
  });

  it("keeps the grant when the notification fails", async () => {
    s.notifications.notify.mockRejectedValue(new Error("queue down"));
    const res = await s.service.grant("u1", ["c1"], "admin");
    expect(res.granted).toHaveLength(1);
  });
});

describe("AdminCourseAccessService.remove", () => {
  let s: ReturnType<typeof setup>;
  beforeEach(() => {
    s = setup();
    s.repo.findEnrollments.mockResolvedValue([{ id: "e1", courseId: "c1", certificate: null }]);
    s.repo.findGrantEvents.mockResolvedValue([{ action: COURSE_ACCESS_GRANTED, entityId: "c1" }]);
  });

  it("removes a course an admin gave and records it", async () => {
    await expect(s.service.remove("u1", "c1", "admin")).resolves.toEqual({ ok: true });
    expect(s.repo.deleteEnrollment).toHaveBeenCalledWith("e1", "c1", s.tx);
    expect(s.repo.recordAccessEvent).toHaveBeenCalledWith(
      expect.objectContaining({ action: COURSE_ACCESS_REMOVED, entityId: "c1", affectedUserId: "u1" }),
      s.tx,
    );
  });

  it("refuses courses an admin didn't give (bought, free, organization)", async () => {
    s.repo.findGrantEvents.mockResolvedValue([]);
    await expect(s.service.remove("u1", "c1", "admin")).rejects.toThrow(/Only courses an admin gave/);
    s.repo.findGrantEvents.mockResolvedValue([{ action: COURSE_ACCESS_REMOVED, entityId: "c1" }]);
    await expect(s.service.remove("u1", "c1", "admin")).rejects.toThrow(/Only courses an admin gave/);
    expect(s.repo.deleteEnrollment).not.toHaveBeenCalled();
  });

  it("refuses when the student paid, has another path, or holds a certificate", async () => {
    s.enrollment.hasUnrefundedPurchase.mockResolvedValueOnce(true);
    await expect(s.service.remove("u1", "c1", "admin")).rejects.toThrow(/paid/);

    s.repo.hasActiveOrgOrPartnerPath.mockResolvedValueOnce(true);
    await expect(s.service.remove("u1", "c1", "admin")).rejects.toThrow(/organization or delivery partner/);

    s.repo.findEnrollments.mockResolvedValue([{ id: "e1", courseId: "c1", certificate: { id: "cert" } }]);
    await expect(s.service.remove("u1", "c1", "admin")).rejects.toThrow(/certificate/);
    expect(s.repo.deleteEnrollment).not.toHaveBeenCalled();
  });

  it("404s when the student doesn't have the course", async () => {
    s.repo.findEnrollments.mockResolvedValue([]);
    await expect(s.service.remove("u1", "c1", "admin")).rejects.toThrow(/doesn't have this course/);
  });
});

describe("AdminCourseAccessService.list", () => {
  it("shows only grants still in place, with the remove block reason", async () => {
    const s = setup();
    const at = new Date("2026-12-16T10:00:00Z");
    s.repo.findGrantEvents.mockResolvedValue([
      { action: COURSE_ACCESS_GRANTED, entityId: "c1", actorUserId: "admin", createdAt: at },
      { action: COURSE_ACCESS_REMOVED, entityId: "c2", actorUserId: "admin", createdAt: at },
      { action: COURSE_ACCESS_GRANTED, entityId: "c2", actorUserId: "admin", createdAt: at },
    ]);
    s.repo.findCourses.mockResolvedValue([course({ id: "c1" })]);
    s.repo.findEnrollments.mockResolvedValue([{ id: "e1", courseId: "c1", certificate: { id: "x" } }]);
    const rows = await s.service.list("u1");
    expect(rows).toEqual([
      {
        courseId: "c1",
        courseTitle: "ISO 9001 Lead Auditor",
        grantedAt: at.toISOString(),
        grantedBy: { id: "admin", name: "Admin One" },
        removeBlockedReason: "The student has a certificate for this course.",
      },
    ]);
  });
});
