import { describe, expect, it, vi } from "vitest";
import { ConflictException, UnauthorizedException } from "@nestjs/common";
import { OrganizationSignupSchema } from "@grslearning/shared";
import { AuthService } from "../auth.service";

const input = { orgName: "Acme", name: "Ann Lee", email: "Ann@Acme.co", code: "123456", country: "AU", seatCount: 25, businessNumber: "51 824 753 556", customFields: [{ label: "Industry", value: "Mining" }] };

function setup({ existingUser = null as unknown, pending = null as unknown, codeOk = true } = {}) {
  const users = { findByEmail: vi.fn().mockResolvedValue(existingUser) };
  const otp = { verify: vi.fn().mockResolvedValue(codeOk) };
  const repo = {
    findPendingOrganizationApplication: vi.fn().mockResolvedValue(pending),
    createOrganizationApplication: vi.fn().mockResolvedValue({ id: "app_1" }),
  };
  const email = { sendNotificationEmail: vi.fn().mockResolvedValue(undefined) };
  const notifications = { notifyAdmins: vi.fn().mockResolvedValue(undefined) };
  const service = new AuthService(
    users as never, {} as never, otp as never, repo as never, email as never,
    {} as never, {} as never, {} as never, notifications as never,
  );
  return { service, otp, repo, email, notifications };
}

describe("registerOrganization", () => {
  it("stores the application under the normalised email, without creating an account, and notifies admins", async () => {
    const { service, repo, notifications, email } = setup();
    await expect(service.registerOrganization(input)).resolves.toEqual({ ok: true });
    expect(repo.createOrganizationApplication).toHaveBeenCalledWith(expect.objectContaining({ email: "ann@acme.co", orgName: "Acme", seatCount: 25 }));
    expect(notifications.notifyAdmins).toHaveBeenCalledWith(expect.objectContaining({ event: "ORG_APPLICATION_SUBMITTED" }));
    expect(email.sendNotificationEmail).toHaveBeenCalledWith("ORG_APPLICATION_RECEIVED", "ann@acme.co", "Ann Lee", expect.any(String), expect.any(String), "/");
  });

  it("refuses an existing account or a pending application before spending the code", async () => {
    for (const opts of [{ existingUser: { id: "u1" } }, { pending: { id: "app_0" } }]) {
      const { service, otp, repo } = setup(opts);
      await expect(service.registerOrganization(input)).rejects.toBeInstanceOf(ConflictException);
      expect(otp.verify).not.toHaveBeenCalled();
      expect(repo.createOrganizationApplication).not.toHaveBeenCalled();
    }
  });

  it("refuses a wrong code", async () => {
    const { service, repo } = setup({ codeOk: false });
    await expect(service.registerOrganization(input)).rejects.toBeInstanceOf(UnauthorizedException);
    expect(repo.createOrganizationApplication).not.toHaveBeenCalled();
  });
});

describe("OrganizationSignupSchema business number", () => {
  it("checks the ABN checksum only for Australia", () => {
    expect(OrganizationSignupSchema.safeParse(input).success).toBe(true);
    expect(OrganizationSignupSchema.safeParse({ ...input, businessNumber: "51 824 753 557" }).success).toBe(false);
    expect(OrganizationSignupSchema.safeParse({ ...input, country: "GB", businessNumber: "SC123456" }).success).toBe(true);
    expect(OrganizationSignupSchema.safeParse({ ...input, country: "GB", businessNumber: "" }).success).toBe(false);
  });
});
