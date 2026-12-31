import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  ConflictException,
  ForbiddenException,
  HttpException,
  NotFoundException,
  UnauthorizedException,
} from "@nestjs/common";
import { AuthService } from "../auth.service";
import { OTP_MAX_ATTEMPTS, OTP_MAX_PER_DAY, OTP_MAX_PER_HOUR, OtpService } from "../otp.service";

/** In-memory stand-in for the AuthRepository OTP ops, with the same atomic
 *  semantics (conditional updateMany → count). */
function fakeOtpRepo() {
  type Row = {
    id: string;
    email: string;
    codeHash: string;
    attempts: number;
    expiresAt: Date;
    consumedAt: Date | null;
    createdAt: Date;
  };
  let rows: Row[] = [];
  let seq = 0;
  return {
    rows: () => rows,
    async findLatestOtp(email: string) {
      return rows.filter((r) => r.email === email).at(-1) ?? null;
    },
    locked: true,
    async withOtpEmailLock<T>(_email: string, fn: (tx: unknown, locked: boolean) => Promise<T>) {
      return fn(undefined, this.locked);
    },
    async countOtpsSince(email: string, since: Date) {
      return rows.filter((r) => r.email === email && r.createdAt > since).length;
    },
    async deleteOtpsBefore(email: string, before: Date) {
      rows = rows.filter((r) => !(r.email === email && r.createdAt <= before));
    },
    async createOtp(data: { email: string; codeHash: string; expiresAt: Date }) {
      const row = { id: `otp_${++seq}`, attempts: 0, consumedAt: null, createdAt: new Date(), ...data };
      rows.push(row);
      return row;
    },
    async spendOtpAttempt(id: string, max: number) {
      const row = rows.find((r) => r.id === id && r.attempts < max);
      if (row) row.attempts += 1;
      return { count: row ? 1 : 0 };
    },
    async consumeOtp(id: string, now: Date) {
      const row = rows.find((r) => r.id === id && !r.consumedAt && r.expiresAt > now);
      if (row) row.consumedAt = now;
      return { count: row ? 1 : 0 };
    },
  };
}

function makeOtp() {
  const repo = fakeOtpRepo();
  const otp = new OtpService(repo as never, { get: () => "test-secret" } as never);
  return { otp, repo };
}

describe("OtpService", () => {
  it("issues a 6-digit code that verifies exactly once", async () => {
    const { otp, repo } = makeOtp();
    const { code } = await otp.issue("a@b.co");
    expect(code).toMatch(/^\d{6}$/);
    expect(repo.rows()[0]!.codeHash).not.toContain(code);
    await expect(otp.verify("a@b.co", code)).resolves.toBe(true);
    await expect(otp.verify("a@b.co", code)).resolves.toBe(false);
  });

  it("binds the code to its email", async () => {
    const { otp } = makeOtp();
    const { code } = await otp.issue("a@b.co");
    await expect(otp.verify("other@b.co", code)).resolves.toBe(false);
  });

  it(`locks the code after ${OTP_MAX_ATTEMPTS} wrong guesses, even for the right one`, async () => {
    const { otp } = makeOtp();
    const { code } = await otp.issue("a@b.co");
    const wrong = code === "000000" ? "111111" : "000000";
    for (let i = 0; i < OTP_MAX_ATTEMPTS; i++) await expect(otp.verify("a@b.co", wrong)).resolves.toBe(false);
    await expect(otp.verify("a@b.co", code)).resolves.toBe(false);
  });

  it("rejects an expired code", async () => {
    const { otp, repo } = makeOtp();
    const { code } = await otp.issue("a@b.co");
    repo.rows()[0]!.expiresAt = new Date(Date.now() - 1);
    await expect(otp.verify("a@b.co", code)).resolves.toBe(false);
  });

  it("enforces the resend cooldown, then retires the old code on reissue", async () => {
    const { otp, repo } = makeOtp();
    const first = await otp.issue("a@b.co");
    await expect(otp.issue("a@b.co")).rejects.toBeInstanceOf(HttpException);
    repo.rows()[0]!.createdAt = new Date(Date.now() - 61_000);
    const second = await otp.issue("a@b.co");
    if (first.code !== second.code) await expect(otp.verify("a@b.co", first.code)).resolves.toBe(false);
    await expect(otp.verify("a@b.co", second.code)).resolves.toBe(true);
  });

  /** Ages every row so the 60s cooldown never blocks, leaving only the quota. */
  const age = (repo: ReturnType<typeof fakeOtpRepo>, ms: number) =>
    repo.rows().forEach((r) => (r.createdAt = new Date(r.createdAt.getTime() - ms)));

  it("refuses (never waits) while a parallel request holds the email's lock", async () => {
    const { otp, repo } = makeOtp();
    repo.locked = false;
    await expect(otp.issue("a@b.co")).rejects.toThrow(/Please wait/);
    expect(repo.rows()).toHaveLength(0);
  });

  it(`caps codes at ${OTP_MAX_PER_HOUR}/hour per email, independent of IP`, async () => {
    const { otp, repo } = makeOtp();
    for (let i = 0; i < OTP_MAX_PER_HOUR; i++) {
      await otp.issue("a@b.co");
      age(repo, 61_000);
    }
    await expect(otp.issue("a@b.co")).rejects.toThrow(/Too many codes/);
    await expect(otp.issue("other@b.co")).resolves.toBeTruthy();
    age(repo, 3_600_000);
    await expect(otp.issue("a@b.co")).resolves.toBeTruthy();
  });

  it(`caps codes at ${OTP_MAX_PER_DAY}/day, bounding guesses to ${OTP_MAX_PER_DAY * OTP_MAX_ATTEMPTS}/day`, async () => {
    const { otp, repo } = makeOtp();
    for (let i = 0; i < OTP_MAX_PER_DAY; i++) {
      await otp.issue("a@b.co");
      age(repo, 3_600_001 / OTP_MAX_PER_HOUR + 61_000);
    }
    await expect(otp.issue("a@b.co")).rejects.toThrow(/Too many codes/);
    age(repo, 24 * 3_600_000);
    await expect(otp.issue("a@b.co")).resolves.toBeTruthy();
    expect(repo.rows().filter((r) => r.email === "a@b.co")).toHaveLength(1); // stale history pruned
  });
});

describe("AuthService passwordless flows", () => {
  const student = { id: "u1", email: "a@b.co", name: "Ann Lee", role: "STUDENT", suspendedAt: null, emailVerified: false };
  let users: Record<string, ReturnType<typeof vi.fn>>;
  let otp: { issue: ReturnType<typeof vi.fn>; verify: ReturnType<typeof vi.fn> };
  let repo: Record<string, ReturnType<typeof vi.fn>>;
  let email: Record<string, ReturnType<typeof vi.fn>>;
  let instructor: Record<string, ReturnType<typeof vi.fn>>;
  let enrollment: { claimCertificates: ReturnType<typeof vi.fn> };
  let service: AuthService;
  const meta = {};

  beforeEach(() => {
    users = {
      findByEmail: vi.fn().mockResolvedValue(null),
      create: vi.fn(async ({ email: e, name, role }) => ({ id: "new", email: e, name, role })),
      hasPendingRoleApplication: vi.fn().mockResolvedValue(false),
    };
    otp = { issue: vi.fn().mockResolvedValue({ id: "otp_1", code: "123456" }), verify: vi.fn().mockResolvedValue(true) };
    repo = { markEmailVerified: vi.fn().mockResolvedValue(undefined), findPendingApplicationKind: vi.fn().mockResolvedValue(null), canReapplyAsInstructor: vi.fn().mockResolvedValue(true) };
    email = {
      sendLoginCode: vi.fn().mockResolvedValue(undefined),
      sendWelcome: vi.fn().mockResolvedValue(undefined),
      sendInstructorApplicationSubmitted: vi.fn().mockResolvedValue(undefined),
    };
    instructor = { createSignupApplication: vi.fn().mockResolvedValue({ id: "app_1" }) };
    enrollment = { claimCertificates: vi.fn().mockResolvedValue(undefined) };
    const tokens = { signAccessToken: () => "access", issueRefreshToken: async () => "refresh", accessTtlSeconds: 900 };
    service = new AuthService(
      users as never,
      tokens as never,
      otp as never,
      repo as never,
      email as never,
      instructor as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      enrollment as never,
    );
  });

  describe("requestOtp", () => {
    it("emails a code to a known account for login, normalising the address", async () => {
      users.findByEmail!.mockResolvedValue(student);
      await expect(service.requestOtp({ email: "A@B.co", intent: "login" })).resolves.toEqual({ ok: true, resendAfter: 60 });
      expect(otp.issue).toHaveBeenCalledWith("a@b.co");
      expect(email.sendLoginCode).toHaveBeenCalledWith("a@b.co", "Ann Lee", "123456", "otp_1", 10, "login");
    });

    it("refuses login codes for unknown or suspended accounts without issuing one", async () => {
      await expect(service.requestOtp({ email: "a@b.co", intent: "login" })).rejects.toBeInstanceOf(NotFoundException);
      users.findByEmail!.mockResolvedValue({ ...student, suspendedAt: new Date() });
      await expect(service.requestOtp({ email: "a@b.co", intent: "login" })).rejects.toBeInstanceOf(ForbiddenException);
      expect(otp.issue).not.toHaveBeenCalled();
    });

    it("sends signup codes to new addresses", async () => {
      await service.requestOtp({ email: "new@b.co", intent: "signup" });
      expect(email.sendLoginCode).toHaveBeenCalledWith("new@b.co", null, "123456", "otp_1", 10, "signup");
    });
  });

  describe("login", () => {
    it("issues a session for a valid code and marks the email verified", async () => {
      users.findByEmail!.mockResolvedValue(student);
      await expect(service.login({ email: "a@b.co", code: "123456" }, meta)).resolves.toMatchObject({ accessToken: "access" });
      expect(otp.verify).toHaveBeenCalledWith("a@b.co", "123456");
      expect(repo.markEmailVerified).toHaveBeenCalledWith("u1");
    });

    it("adds earlier in-person certificates, and still signs in when that fails", async () => {
      users.findByEmail!.mockResolvedValue(student);
      enrollment.claimCertificates.mockRejectedValue(new Error("db down"));
      await expect(service.login({ email: "a@b.co", code: "123456" }, meta)).resolves.toMatchObject({ accessToken: "access" });
      expect(enrollment.claimCertificates).toHaveBeenCalledWith("u1", "a@b.co");
    });

    it("doesn't add certificates for other roles or while a role application is pending", async () => {
      users.findByEmail!.mockResolvedValue({ ...student, role: "INSTRUCTOR" });
      await service.login({ email: "a@b.co", code: "123456" }, meta);
      users.findByEmail!.mockResolvedValue(student);
      users.hasPendingRoleApplication!.mockResolvedValue(true);
      await service.login({ email: "a@b.co", code: "123456" }, meta);
      expect(enrollment.claimCertificates).not.toHaveBeenCalled();
    });

    it("rejects a bad code, and an unknown email without spending a code", async () => {
      users.findByEmail!.mockResolvedValue(student);
      otp.verify.mockResolvedValue(false);
      await expect(service.login({ email: "a@b.co", code: "000000" }, meta)).rejects.toBeInstanceOf(UnauthorizedException);
      users.findByEmail!.mockResolvedValue(null);
      otp.verify.mockClear();
      await expect(service.login({ email: "x@b.co", code: "123456" }, meta)).rejects.toBeInstanceOf(UnauthorizedException);
      expect(otp.verify).not.toHaveBeenCalled();
    });

    it("blocks suspended accounts", async () => {
      users.findByEmail!.mockResolvedValue({ ...student, suspendedAt: new Date() });
      await expect(service.login({ email: "a@b.co", code: "123456" }, meta)).rejects.toBeInstanceOf(ForbiddenException);
    });
  });

  describe("register", () => {
    const input = { name: "Ann", email: "a@b.co", code: "123456", country: "US" };

    it("creates a verified, passwordless student", async () => {
      await service.register(input, meta);
      const data = users.create!.mock.calls[0]![0];
      expect(data).toMatchObject({ email: "a@b.co", role: "STUDENT", emailVerified: true });
      expect(data).not.toHaveProperty("passwordHash");
      expect(enrollment.claimCertificates).toHaveBeenCalledWith("new", "a@b.co");
    });

    it("refuses a taken email before spending the code", async () => {
      users.findByEmail!.mockResolvedValue(student);
      await expect(service.register(input, meta)).rejects.toBeInstanceOf(ConflictException);
      expect(otp.verify).not.toHaveBeenCalled();
    });

    it("refuses a bad code without creating the account", async () => {
      otp.verify.mockResolvedValue(false);
      await expect(service.register(input, meta)).rejects.toBeInstanceOf(UnauthorizedException);
      expect(users.create).not.toHaveBeenCalled();
    });
  });

  describe("registerInstructor resuming an existing account", () => {
    const input = { name: "Ann", email: "a@b.co", code: "123456", country: "US", phone: "+15555550100" } as never;

    it("refuses a learner account that never applied to teach, before spending the code", async () => {
      users.findByEmail!.mockResolvedValue(student);
      repo.canReapplyAsInstructor!.mockResolvedValue(false);
      await expect(service.registerInstructor(input, meta)).rejects.toThrow("already registered as a learner account");
      expect(otp.verify).not.toHaveBeenCalled();
      expect(instructor.createSignupApplication).not.toHaveBeenCalled();
    });

    it("lets a rejected instructor applicant reapply once the code proves inbox ownership", async () => {
      users.findByEmail!.mockResolvedValue(student);
      await service.registerInstructor(input, meta);
      expect(otp.verify).toHaveBeenCalledWith("a@b.co", "123456");
      expect(users.create).not.toHaveBeenCalled();
      expect(instructor.createSignupApplication).toHaveBeenCalledWith("u1", "Ann Lee", "a@b.co", input);
    });

    it("refuses a non-student account and a wrong code", async () => {
      users.findByEmail!.mockResolvedValue({ ...student, role: "INSTRUCTOR" });
      await expect(service.registerInstructor(input, meta)).rejects.toBeInstanceOf(ConflictException);
      users.findByEmail!.mockResolvedValue(student);
      otp.verify.mockResolvedValue(false);
      await expect(service.registerInstructor(input, meta)).rejects.toBeInstanceOf(UnauthorizedException);
      expect(instructor.createSignupApplication).not.toHaveBeenCalled();
    });
  });
});

describe.each(["login_code", "signup_code", "org_signup_code"])("%s email", (key) => {
  it("keeps the code out of the subject and editable copy, but in both html and text bodies", async () => {
    const { EmailTemplatesService } = await import("../../email/email-templates.service");
    const { EMAIL_TEMPLATES } = await import("../../email/email-templates.registry");
    const { otpCodeBoxHtml } = await import("../../email/email-layout");
    const def = EMAIL_TEMPLATES[key]!;
    expect(def.variables.map((v) => v.name)).not.toContain("code");

    const templates = new EmailTemplatesService({ emailTemplate: { findUnique: async () => null } } as never);
    const out = await templates.render(
      key,
      { first_name: "Ann", expires_minutes: "10" },
      { protectedHtml: otpCodeBoxHtml("482913"), protectedText: "Your code: 482913" },
    );
    expect(out.subject).not.toContain("482913");
    expect(/\bsign[- ]in\b/i.test(out.subject + out.text)).toBe(key === "login_code");
    expect(out.html).toContain("482913");
    expect(out.text).toContain("Your code: 482913");
  });
});
