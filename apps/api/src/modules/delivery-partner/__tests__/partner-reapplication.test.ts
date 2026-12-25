import { describe, expect, it, vi } from "vitest";
import { ConflictException, ForbiddenException } from "@nestjs/common";
import type { RequestUser } from "../../../common/decorators/decorators";
import type { AuditService } from "../../../common/audit/audit.service";
import type { EmailService } from "../../email/email.service";
import type { NotificationsService } from "../../notifications/notifications.service";
import type { StorageDriver } from "../../storage/storage.driver";
import { DeliveryPartnerService } from "../delivery-partner.service";
import type { DeliveryPartnerRepository } from "../delivery-partner.repository";

const user: RequestUser = { id: "student_1", email: "learner@example.com", role: "STUDENT" };
const details = { country: "BD", customFields: [{ label: "Company", value: "New company" }], expectedCommissionPercent: 12 };
const old = { id: "old_1", userId: user.id, status: "REJECTED" };
const created = {
  id: "new_1", userId: user.id, name: "Learner", email: user.email,
  country: "BD", customFields: details.customFields, documents: [],
  expectedCommissionPercent: 12, status: "PENDING",
  appliedAt: new Date(), reviewedAt: null, note: null,
};

function setup(latest: unknown = old, role = "STUDENT") {
  const tx = {} as never;
  const repo = {
    findUserByIdOrThrow: vi.fn().mockResolvedValue({ id: user.id, name: "Learner", email: user.email, role }),
    findPartnerByUserId: vi.fn().mockResolvedValue(null),
    findApplicationById: vi.fn().mockResolvedValue(null),
    findLatestApplicationByUser: vi.fn().mockResolvedValue(latest),
    findPendingInstructorApplication: vi.fn().mockResolvedValue(null),
    findLatestApprovedApplicationByUser: vi.fn().mockResolvedValue({ country: "BD" }),
    createApplication: vi.fn().mockResolvedValue(created),
    updateApplication: vi.fn().mockResolvedValue({ ...created, status: "APPROVED" }),
    updateUserRole: vi.fn().mockResolvedValue(undefined),
    upsertDeliveryPartner: vi.fn().mockResolvedValue(undefined),
    runTransaction: vi.fn((fn: (tx: never) => unknown) => fn(tx)),
  } as unknown as DeliveryPartnerRepository;
  const notifications = { notifyAdmins: vi.fn().mockResolvedValue(undefined), notify: vi.fn().mockResolvedValue(undefined) } as unknown as NotificationsService;
  const email = { sendPartnerApplicationSubmitted: vi.fn().mockResolvedValue(undefined) } as unknown as EmailService;
  const service = new DeliveryPartnerService(repo, notifications, email, {} as AuditService, {} as StorageDriver);
  return { service, repo, notifications, email, tx };
}

describe("delivery partner reapplication", () => {
  it("creates a new pending record for the same account and retains the rejected record", async () => {
    const { service, repo, notifications, email, tx } = setup();
    const result = await service.reapply(user, details);

    expect(result).toMatchObject({ id: "new_1", status: "PENDING", documents: [] });
    expect(repo.findLatestApplicationByUser).toHaveBeenCalledWith(user.id, tx);
    expect(repo.createApplication).toHaveBeenCalledWith(expect.objectContaining({
      userId: user.id, email: user.email, status: "PENDING", customFields: details.customFields,
    }), tx);
    expect(notifications.notifyAdmins).toHaveBeenCalledOnce();
    expect(email.sendPartnerApplicationSubmitted).toHaveBeenCalledWith(user.email, "Learner");
  });

  it.each([null, { ...old, status: "PENDING" }, { ...old, status: "APPROVED" }])(
    "refuses reapplication unless the latest record was rejected: %j",
    async (latest) => {
      const { service, repo } = setup(latest);
      await expect(service.reapply(user, details)).rejects.toBeInstanceOf(ConflictException);
      expect(repo.createApplication).not.toHaveBeenCalled();
    },
  );

  it("rejects an account whose database role is no longer student", async () => {
    const { service, repo } = setup(old, "INSTRUCTOR");
    await expect(service.reapply(user, details)).rejects.toBeInstanceOf(ForbiddenException);
    expect(repo.createApplication).not.toHaveBeenCalled();
  });

  it("does not permit reviewing a rejected historical application again", async () => {
    const { service, repo } = setup();
    vi.mocked(repo.findApplicationById).mockResolvedValue(old as never);
    await expect(service.reviewApplication(old.id, { status: "APPROVED", commissionPercent: 10 }))
      .rejects.toBeInstanceOf(ConflictException);
  });

  it("copies the application's country to a newly approved partner profile", async () => {
    const { service, repo, tx } = setup();
    vi.mocked(repo.findApplicationById).mockResolvedValue({ ...created, status: "PENDING" } as never);
    await service.reviewApplication(created.id, { status: "APPROVED", commissionPercent: 15 });
    expect(repo.upsertDeliveryPartner).toHaveBeenCalledWith(user.id, 15, "BD", tx);
  });

  it("shows the approved application country when an older partner's region is blank", async () => {
    const { service, repo } = setup();
    vi.mocked(repo.findPartnerByUserId).mockResolvedValue({
      id: "partner_1", userId: user.id, region: "", commissionPercent: 10,
      status: "APPROVED", totalEarningsCents: 0, pendingEarningsCents: 0,
      paidEarningsCents: 0, referralCount: 0, createdAt: new Date(),
      user: { name: "Learner", email: user.email, avatar: null, avatarKey: null },
    } as never);
    expect(await service.me(user)).toMatchObject({ region: "BD" });
    expect(repo.findLatestApprovedApplicationByUser).toHaveBeenCalledWith(user.id);
  });

  it("refuses reapplication while an instructor application is pending", async () => {
    const { service, repo } = setup({ ...old, status: "REJECTED" });
    vi.mocked(repo.findPendingInstructorApplication).mockResolvedValue({ id: "ia_1" } as never);
    await expect(service.reapply({ id: "student_1", role: "STUDENT" } as never, {} as never)).rejects.toThrow(
      "already has an instructor application under review",
    );
  });
});
