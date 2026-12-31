import { describe, expect, it, vi } from "vitest";
import { IssuedCertificatesService } from "../issued-certificates.service";
import type { PrismaService } from "../../../prisma/prisma.service";
import type { NotificationsService } from "../../notifications/notifications.service";

const stored = {
  id: "cert-1",
  serial: "CERT-ABC123",
  uniqueId: "UID-XYZ789",
  learnerName: "Ada Lovelace",
  courseNumber: "CRS-1",
  issuedAt: new Date("2026-11-15T10:30:00.000Z"),
  courseStartDate: null as Date | null,
  courseEndDate: null as Date | null,
  revokedAt: null as Date | null,
  revokedReason: null as string | null,
  issuedBy: { name: "Grace", role: "ADMIN" },
  learnerEmail: null as string | null,
  course: null as { title: string; isoStandard: string } | null,
  enrollment: {
    userId: "learner-1",
    enrolledAt: new Date("2026-11-01T08:00:00.000Z"),
    completedAt: new Date("2026-11-15T10:29:00.000Z"),
    user: { email: "ada@example.com" },
    course: { title: "ISO 9001 Lead Auditor", isoStandard: "ISO 9001:2015 — Quality Management" },
  },
};

const fields = {
  learnerName: "Ada Lovelace",
  serial: "CERT-ABC123",
  uniqueId: "UID-XYZ789",
  courseNumber: "CRS-1",
  courseStartDate: "2026-11-01",
  courseEndDate: "2026-11-15",
  issuedAt: "2026-11-15",
};

type Stored = Omit<typeof stored, "enrollment"> & { enrollment: typeof stored.enrollment | null };

function setup(row: Stored = stored) {
  const certificate = {
    count: vi.fn().mockResolvedValue(1),
    findMany: vi.fn().mockResolvedValue([row]),
    findUnique: vi.fn().mockResolvedValue(row),
    findFirst: vi.fn().mockResolvedValue(null),
    update: vi.fn().mockImplementation(({ data }) => Promise.resolve({ ...row, ...data })),
  };
  const legacyCertificate = { findFirst: vi.fn().mockResolvedValue(null) };
  const auditLog = { create: vi.fn().mockResolvedValue({}) };
  const prisma = { certificate, legacyCertificate, auditLog } as Record<string, unknown>;
  prisma.$transaction = vi.fn((fn: (tx: unknown) => unknown) => fn(prisma));
  const notifications = {
    notify: vi.fn().mockResolvedValue(undefined),
    notifyEmailAfterCommit: vi.fn().mockResolvedValue(undefined),
  };
  const email = { sendGuestNotice: vi.fn().mockResolvedValue(undefined) };
  const service = new IssuedCertificatesService(
    prisma as unknown as PrismaService,
    notifications as unknown as NotificationsService,
    email as never,
  );
  return { email, service, certificate, legacyCertificate, audit: auditLog, notifications };
}

describe("issued certificate admin", () => {
  it("lists active certificates by default with printed dates", async () => {
    const { service, certificate } = setup();
    const result = await service.list({});
    expect(certificate.count.mock.calls[0][0].where).toMatchObject({ revokedAt: null });
    expect(result.items[0]).toMatchObject({
      courseStartDate: "2026-11-01", courseEndDate: "2026-11-15", issuedAt: "2026-11-15",
      courseTitle: "ISO 9001 Lead Auditor", learnerEmail: "ada@example.com",
      issuedBy: { name: "Grace", role: "ADMIN" },
      standard: "ISO 9001:2015 — Quality Management",
    });
  });

  it("edits the name without touching dates or the issue timestamp", async () => {
    const { service, certificate, audit } = setup();
    await service.update("cert-1", { ...fields, learnerName: "Ada King", reason: "Legal name change" }, "admin-1");
    const data = certificate.update.mock.calls[0][0].data;
    expect(data).toMatchObject({ learnerName: "Ada King", courseStartDate: null, courseEndDate: null, pdfUrl: null });
    expect(data).not.toHaveProperty("issuedAt");
    expect(audit.create).toHaveBeenCalledWith({ data: expect.objectContaining({
      action: "CERTIFICATE_UPDATED",
      metadata: expect.objectContaining({ reason: "Legal name change" }),
    }) });
  });

  it("stores a changed course date as a correction on the certificate only", async () => {
    const { service, certificate } = setup();
    await service.update("cert-1", { ...fields, courseStartDate: "2026-10-28", reason: "Started earlier in class" }, "admin-1");
    expect(certificate.update.mock.calls[0][0].data.courseStartDate).toEqual(new Date("2026-10-28T00:00:00.000Z"));
  });

  it("fails the change when its audit entry can't be written", async () => {
    const { service, audit } = setup();
    audit.create.mockRejectedValue(new Error("audit table unavailable"));
    await expect(service.update("cert-1", { ...fields, learnerName: "Ada King", reason: "Legal name change" }, "admin-1"))
      .rejects.toThrow("audit table unavailable");
  });

  it("blocks numbers already used by a legacy certificate", async () => {
    const { service, legacyCertificate, certificate } = setup();
    legacyCertificate.findFirst.mockResolvedValue({ id: "legacy-9" });
    await expect(service.update("cert-1", { ...fields, serial: "OLD/1", reason: "Fix number" }, "admin-1"))
      .rejects.toThrow(/already uses/);
    expect(certificate.update).not.toHaveBeenCalled();
  });

  it("revokes only with the typed number and a reason, and can restore", async () => {
    const { service, certificate, audit } = setup();
    await expect(service.revoke("cert-1", { confirmSerial: "nope", reason: "Issued in error" }, "admin-1")).rejects.toThrow();
    await expect(service.revoke("cert-1", { confirmSerial: "CERT-ABC123" }, "admin-1")).rejects.toThrow(/reason/i);
    expect(certificate.update).not.toHaveBeenCalled();

    await service.revoke("cert-1", { confirmSerial: "cert-abc123", reason: "Issued in error" }, "admin-1");
    expect(certificate.update.mock.calls[0][0].data).toMatchObject({ revokedReason: "Issued in error" });
    expect(audit.create).toHaveBeenCalledWith({ data: expect.objectContaining({ action: "CERTIFICATE_REVOKED" }) });

    const revoked = setup({ ...stored, revokedAt: new Date(), revokedReason: "Issued in error" });
    await revoked.service.restore("cert-1", { reason: "Revoked by mistake" }, "admin-1");
    expect(revoked.certificate.update.mock.calls[0][0].data).toEqual({ revokedAt: null, revokedReason: null });
  });

  it("tells the learner when their certificate is revoked, without the internal reason", async () => {
    const { service, notifications } = setup();
    await service.revoke("cert-1", { confirmSerial: "CERT-ABC123", reason: "Assessment misconduct" }, "admin-1");
    const [notice, tx] = notifications.notify.mock.calls[0];
    expect(notice).toMatchObject({ userId: "learner-1", event: "CERTIFICATE_REVOKED", href: "/dashboard/certificates" });
    expect(notice.body).toContain("CERT-ABC123");
    expect(notice.body).toContain("ISO 9001 Lead Auditor");
    expect(notice.body).not.toContain("misconduct");
    expect(tx).toBeDefined(); // in-app notice saved with the revocation
    expect(notifications.notifyEmailAfterCommit).toHaveBeenCalledWith(notice);
  });

  it("tells the learner when their certificate is restored", async () => {
    const { service, notifications } = setup({ ...stored, revokedAt: new Date(), revokedReason: "Issued in error" });
    await service.restore("cert-1", { reason: "Revoked by mistake" }, "admin-1");
    expect(notifications.notify).toHaveBeenCalledWith(
      expect.objectContaining({ userId: "learner-1", event: "CERTIFICATE_RESTORED" }),
      expect.anything(),
    );
    expect(notifications.notifyEmailAfterCommit).toHaveBeenCalledWith(expect.objectContaining({ event: "CERTIFICATE_RESTORED" }));
  });

  it("sends no email if the revocation fails", async () => {
    const { service, notifications, audit } = setup();
    audit.create.mockRejectedValue(new Error("db down"));
    await expect(service.revoke("cert-1", { confirmSerial: "CERT-ABC123", reason: "Issued in error" }, "admin-1")).rejects.toThrow();
    expect(notifications.notifyEmailAfterCommit).not.toHaveBeenCalled();
  });

  it("handles a certificate issued without an account: lists, edits, removes and restores it", async () => {
    const guest = {
      ...stored, enrollment: null, learnerEmail: "ben@example.com" as string | null,
      course: { title: "ISO 9001 Lead Auditor", isoStandard: "ISO 9001:2015" },
      courseStartDate: new Date("2026-11-01T00:00:00.000Z"), courseEndDate: new Date("2026-11-15T00:00:00.000Z"),
    };
    const { service, certificate, notifications, email } = setup(guest);
    expect((await service.list({})).items[0]).toMatchObject({
      hasAccount: false, learnerEmail: "ben@example.com", courseTitle: "ISO 9001 Lead Auditor", courseStartDate: "2026-11-01",
    });

    // The dates exist only on the certificate, so an edit must never clear them.
    await service.update("cert-1", { ...fields, learnerName: "Ben King", reason: "Name fix" }, "admin-1");
    expect(certificate.update.mock.calls[0][0].data).toMatchObject({ courseStartDate: guest.courseStartDate, courseEndDate: guest.courseEndDate });

    await service.revoke("cert-1", { confirmSerial: guest.serial, reason: "Issued in error" }, "admin-1");
    expect(notifications.notify).not.toHaveBeenCalled();
    expect(email.sendGuestNotice).toHaveBeenCalledWith("CERTIFICATE_REVOKED", "ben@example.com", "Ada Lovelace", expect.any(String), expect.any(String), "/contact", expect.any(String));

    const silent = setup({ ...guest, learnerEmail: null, revokedAt: new Date() });
    await silent.service.restore("cert-1", { reason: "Mistake" }, "admin-1");
    expect(silent.email.sendGuestNotice).not.toHaveBeenCalled();
  });
});
