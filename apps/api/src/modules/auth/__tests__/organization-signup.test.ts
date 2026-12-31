import { describe, expect, it, vi } from "vitest";
import { ConflictException, UnauthorizedException } from "@nestjs/common";
import { OrganizationSignupSchema } from "@grslearning/shared";
import { AuthService } from "../auth.service";

const input = { orgName: "Acme", name: "Ann Lee", email: "Ann@Acme.co", code: "123456", country: "AU", seatCount: 25, businessNumber: "51 824 753 556", customFields: [{ label: "Industry", value: "Mining" }] };

function setup({ existingUser = null as unknown, pending = null as unknown, pendingKind = null as unknown, codeOk = true } = {}) {
  const users = { findByEmail: vi.fn().mockResolvedValue(existingUser) };
  const otp = { verify: vi.fn().mockResolvedValue(codeOk), issue: vi.fn().mockResolvedValue({ id: "otp_1", code: "123456" }) };
  const repo = {
    findPendingOrganizationApplication: vi.fn().mockResolvedValue(pending),
    findPendingApplicationKind: vi.fn().mockResolvedValue(pendingKind ?? (pending ? "organization" : null)),
    createOrganizationApplication: vi.fn().mockResolvedValue({ id: "app_1" }),
    canReapplyAsInstructor: vi.fn().mockResolvedValue(false),
  };
  const email = { sendNotificationEmail: vi.fn().mockResolvedValue(undefined), sendLoginCode: vi.fn().mockResolvedValue(undefined) };
  const notifications = { notifyAdmins: vi.fn().mockResolvedValue(undefined) };
  const service = new AuthService(
    users as never, {} as never, otp as never, repo as never, email as never,
    {} as never, {} as never, {} as never, notifications as never,
    { statusPath: (id: string) => `/organization-application/${id}?key=k` } as never,
    {} as never,
  );
  return { service, otp, repo, email, notifications };
}

describe("registerOrganization", () => {
  it("stores the application under the normalised email, without creating an account, and notifies admins", async () => {
    const { service, repo, notifications, email } = setup();
    await expect(service.registerOrganization(input)).resolves.toEqual({ ok: true });
    expect(repo.createOrganizationApplication).toHaveBeenCalledWith(expect.objectContaining({ email: "ann@acme.co", orgName: "Acme", seatCount: 25 }));
    expect(notifications.notifyAdmins).toHaveBeenCalledWith(expect.objectContaining({ event: "ORG_APPLICATION_SUBMITTED" }));
    expect(email.sendNotificationEmail).toHaveBeenCalledWith("ORG_APPLICATION_RECEIVED", "ann@acme.co", "Ann Lee", expect.any(String), expect.any(String), "/organization-application/app_1?key=k");
  });

  it("refuses an existing account or a pending application before spending the code", async () => {
    for (const opts of [{ existingUser: { id: "u1" } }, { pending: { id: "app_0", orgName: "Acme" } }]) {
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

describe("requestOtp with the organization intent", () => {
  it("sends no code while an application is under review, and says so", async () => {
    const { service, otp, email } = setup({ pending: { id: "app_0", orgName: "Acme" } });
    await expect(service.requestOtp({ email: "ann@acme.co", intent: "organization" })).rejects.toThrow(
      "Your application for Acme is already under review",
    );
    expect(otp.issue).not.toHaveBeenCalled();
    expect(email.sendLoginCode).not.toHaveBeenCalled();
  });

  it("sends no code to an email that already has an account", async () => {
    const { service, otp } = setup({ existingUser: { id: "u1", name: "Ann" } });
    await expect(service.requestOtp({ email: "ann@acme.co", intent: "organization" })).rejects.toBeInstanceOf(ConflictException);
    expect(otp.issue).not.toHaveBeenCalled();
  });

  it("sends a code when nothing is pending (e.g. after a rejection)", async () => {
    const { service, otp, email } = setup();
    await expect(service.requestOtp({ email: "Ann@Acme.co", intent: "organization" })).resolves.toMatchObject({ ok: true });
    expect(otp.issue).toHaveBeenCalledWith("ann@acme.co");
    expect(email.sendLoginCode).toHaveBeenCalledWith("ann@acme.co", null, "123456", "otp_1", 10, "organization");
  });

  it("names the other role when an instructor or partner application is pending", async () => {
    const { service, otp } = setup({ existingUser: { id: "u1", name: "Ann" }, pendingKind: "instructor" });
    await expect(service.requestOtp({ email: "ann@acme.co", intent: "organization" })).rejects.toThrow(
      "This email already has an instructor application under review",
    );
    expect(otp.issue).not.toHaveBeenCalled();
  });
});

describe("one open application per email across roles", () => {
  for (const kind of ["organization", "instructor", "delivery partner"] as const) {
    it(`sends no sign-up code while ${kind} application is pending`, async () => {
      const { service, otp } = setup({ pendingKind: kind });
      await expect(service.requestOtp({ email: "ann@acme.co", intent: "signup" })).rejects.toThrow(
        `already has ${kind === "delivery partner" ? "a" : "an"} ${kind} application under review`,
      );
      expect(otp.issue).not.toHaveBeenCalled();
    });
  }

  it("sends no sign-up code to an existing learner account, unless it is a rejected instructor applicant", async () => {
    const learner = setup({ existingUser: { id: "u1", name: "Ann", role: "STUDENT" } });
    await expect(learner.service.requestOtp({ email: "ann@acme.co", intent: "signup" })).rejects.toThrow(
      "already registered as a learner account",
    );
    expect(learner.otp.issue).not.toHaveBeenCalled();

    const rejected = setup({ existingUser: { id: "u1", name: "Ann", role: "STUDENT" } });
    rejected.repo.canReapplyAsInstructor.mockResolvedValue(true);
    await expect(rejected.service.requestOtp({ email: "ann@acme.co", intent: "signup" })).resolves.toMatchObject({ ok: true });
  });

  it("sends a sign-up code when nothing is pending", async () => {
    const { service, otp } = setup();
    await expect(service.requestOtp({ email: "ann@acme.co", intent: "signup" })).resolves.toMatchObject({ ok: true });
    expect(otp.issue).toHaveBeenCalled();
  });

  it("refuses learner, instructor and partner sign-up while an organization application is pending, before spending the code", async () => {
    const base = { name: "Ann Lee", email: "ann@acme.co", code: "123456", country: "AU" };
    const calls = [
      (s: AuthService) => s.register(base as never, {} as never),
      (s: AuthService) => s.registerInstructor(base as never, {} as never),
      (s: AuthService) => s.registerDeliveryPartner(base as never, {} as never),
    ];
    for (const call of calls) {
      const { service, otp } = setup({ pendingKind: "organization" });
      await expect(call(service)).rejects.toThrow("already has an organization application under review");
      expect(otp.verify).not.toHaveBeenCalled();
    }
  });
});

describe("OrganizationSignupSchema business number", () => {
  it("is optional, but checks the ABN when Australia gives one", () => {
    expect(OrganizationSignupSchema.safeParse(input).success).toBe(true);
    expect(OrganizationSignupSchema.safeParse({ ...input, businessNumber: "51 824 753 557" }).success).toBe(false);
    expect(OrganizationSignupSchema.safeParse({ ...input, country: "GB", businessNumber: "SC123456" }).success).toBe(true);
    expect(OrganizationSignupSchema.safeParse({ ...input, businessNumber: "" }).success).toBe(true);
    expect(OrganizationSignupSchema.safeParse({ ...input, country: "DK", businessNumber: "" }).success).toBe(true);
  });
});
