import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Inject,
  Injectable,
  Logger,
  NotFoundException,
  UnauthorizedException,
} from "@nestjs/common";
import { UserRole } from "@prisma/client";
import { ulid } from "ulid";
import { normalizeEmail } from "@grslearning/shared";
import type {
  AuthUserDto,
  DeliveryPartnerSignupInput,
  InstructorSignupInput,
  LoginInput,
  OrganizationSignupInput,
  RegisterInput,
  RequestOtpInput,
  RequestOtpResultDto,
  UpdateProfileInput,
} from "@grslearning/shared";
import { UsersService } from "../users/users.service";
import { TokenService } from "./token.service";
import { OTP_RESEND_COOLDOWN_SECONDS, OTP_TTL_MINUTES, OtpService } from "./otp.service";
import { AuthRepository } from "./auth.repository";
import { OrgApplicationLinks } from "../organizations/org-application-links";
import { learnerAccountConflict, pendingApplicationConflict } from "../../common/utils/pending-application";
import { EmailService } from "../email/email.service";
import { EnrollmentService } from "../enrollment/enrollment.service";
import { InstructorService } from "../instructor/instructor.service";
import { DeliveryPartnerService } from "../delivery-partner/delivery-partner.service";
import { NotificationsService } from "../notifications/notifications.service";
import {
  AVATAR_KEY_PREFIX,
  STORAGE_DRIVER,
} from "../storage/storage.constants";
import type { StorageDriver } from "../storage/storage.driver";
import type { ValidatedAvatarFile } from "./pipes/avatar-file.pipe";

export interface SessionMeta {
  userAgent?: string;
  ip?: string;
}

const INVALID_CODE = "Invalid or expired code";
const SUSPENDED = "Your account has been suspended. Please contact support.";

@Injectable()
export class AuthService {
  private readonly logger = new Logger(AuthService.name);

  constructor(
    private readonly users: UsersService,
    private readonly tokens: TokenService,
    private readonly otp: OtpService,
    private readonly repo: AuthRepository,
    private readonly email: EmailService,
    private readonly instructor: InstructorService,
    private readonly deliveryPartners: DeliveryPartnerService,
    @Inject(STORAGE_DRIVER) private readonly storage: StorageDriver,
    private readonly notifications: NotificationsService,
    private readonly applicationLinks: OrgApplicationLinks,
    private readonly enrollment: EnrollmentService,
  ) {}

  /** In-person certificates issued to this email before it had an account.
   *  Never blocks sign-in: a failed attempt is retried at the next login. */
  private async claimCertificates(user: { id: string; email: string }): Promise<void> {
    await this.enrollment
      .claimCertificates(user.id, user.email)
      .catch((err) => this.logger.error("Could not add earlier certificates to the account", err as Error));
  }

  /** Emails a one-time code. For "login" an unknown address is refused
   *  outright (signup already reveals registered emails via its conflict). */
  async requestOtp(input: RequestOtpInput): Promise<RequestOtpResultDto> {
    const email = normalizeEmail(input.email);
    const user = await this.users.findByEmail(email);
    if (input.intent === "login") {
      if (!user) throw new NotFoundException("No account exists with this email");
      if (user.suspendedAt) throw new ForbiddenException(SUSPENDED);
    }
    if (input.intent === "organization") await this.assertCanApplyForOrganization(email, !!user);
    if (input.intent === "signup") {
      await this.assertNoPendingApplication(email);
      // An existing account can't sign up again or apply for a role, except
      // a rejected instructor applicant reapplying through the teach form.
      if (user && !(user.role === "STUDENT" && (await this.repo.canReapplyAsInstructor(user.id)))) {
        throw user.role === "STUDENT"
          ? learnerAccountConflict()
          : new ConflictException("This email already has a GRS Learning account. Log in instead.");
      }
    }
    const { id, code } = await this.otp.issue(email);
    await this.email.sendLoginCode(email, user?.name ?? null, code, id, OTP_TTL_MINUTES, input.intent);
    return { ok: true, resendAfter: OTP_RESEND_COOLDOWN_SECONDS };
  }

  private async consumeOtpOrThrow(email: string, code: string): Promise<void> {
    if (!(await this.otp.verify(email, code))) throw new UnauthorizedException(INVALID_CODE);
  }

  /** Conflict check runs before the code is spent, so a taken email doesn't
   *  burn the user's code. The code proves inbox ownership → emailVerified. */
  private async createStudentAccount(input: {
    name: string;
    email: string;
    code: string;
    country: string;
    phone?: string;
  }) {
    const email = normalizeEmail(input.email);
    await this.assertNoPendingApplication(email);
    if (await this.users.findByEmail(email)) throw new ConflictException("Email already registered");
    await this.consumeOtpOrThrow(email, input.code);
    return this.users.create({
      email,
      name: input.name,
      country: input.country,
      ...(input.phone ? { phone: input.phone } : {}),
      role: "STUDENT",
      emailVerified: true,
      studentProfile: { create: {} },
    });
  }

  async register(input: RegisterInput, meta: SessionMeta) {
    const user = await this.createStudentAccount(input);
    // Fire welcome email (non-blocking — don't fail registration on email error).
    this.email.sendWelcome(user.email, user.name).catch(() => {});
    await this.claimCertificates(user);
    return this.issueSession(user.id, user.email, user.role, meta);
  }

  /**
   * An existing account for this email can resume an application (rather
   * than being blocked outright) only if the caller proves ownership via a
   * code sent to that inbox, and the account hasn't taken on a different
   * role since — the same "one user, one role" safety the delivery-partner
   * flow enforces by restricting applications to brand-new accounts
   * entirely (see docs/DELIVERY_PARTNER_MEMBER_FLOW_PLAN.md §2.2: an
   * unconditional `updateUserRole` on approval could otherwise silently
   * overwrite an existing INSTRUCTOR/ORG_ADMIN/etc. identity).
   */
  private async resolveInstructorApplicantAccount(input: {
    name: string;
    email: string;
    code: string;
    country: string;
    phone?: string;
  }) {
    const email = normalizeEmail(input.email);
    const existing = await this.users.findByEmail(email);
    if (!existing) return this.createStudentAccount(input);
    if (existing.role !== "STUDENT") throw new ConflictException("Email already registered");
    await this.assertNoPendingApplication(email);
    if (!(await this.repo.canReapplyAsInstructor(existing.id))) throw learnerAccountConflict();
    await this.consumeOtpOrThrow(email, input.code);
    if (existing.suspendedAt) throw new ForbiddenException(SUSPENDED);
    if (!existing.emailVerified) await this.repo.markEmailVerified(existing.id);
    return existing;
  }

  async registerInstructor(input: InstructorSignupInput, meta: SessionMeta) {
    const user = await this.resolveInstructorApplicantAccount(input);
    const application = await this.instructor.createSignupApplication(
      user.id,
      user.name,
      user.email,
      input,
    );
    // Not the generic student welcome — this account isn't "welcomed as a
    // learner" yet, it's a pending application (mirrors registerDeliveryPartner
    // below). The approval/rejection notification fires from approve()/reject()
    // once an admin decides.
    this.email
      .sendInstructorApplicationSubmitted(user.email, user.name, application.id)
      .catch(() => {});
    return this.issueSession(user.id, user.email, user.role, meta);
  }

  async registerDeliveryPartner(input: DeliveryPartnerSignupInput, meta: SessionMeta) {
    const user = await this.createStudentAccount(input);
    await this.deliveryPartners.createSignupApplication(
      user.id,
      user.name,
      user.email,
      input,
    );
    // No welcome email here — this account isn't "welcomed as a student" yet;
    // it's a pending application. The approval/rejection notification (with
    // its own email) fires from reviewApplication() once an admin decides.
    this.email.sendPartnerApplicationSubmitted(user.email, user.name).catch(() => {});
    return this.issueSession(user.id, user.email, user.role, meta);
  }

  /** No account yet: an admin approves the application through the normal
   *  create-organization flow, which provisions the ORG_ADMIN account. The
   *  code still proves inbox ownership so nobody applies under another's email. */
  async registerOrganization(input: OrganizationSignupInput): Promise<{ ok: true }> {
    const email = normalizeEmail(input.email);
    await this.assertCanApplyForOrganization(email, !!(await this.users.findByEmail(email)));
    await this.consumeOtpOrThrow(email, input.code);
    const application = await this.repo.createOrganizationApplication({ ...input, email });
    void this.notifications
      .notifyAdmins({
        event: "ORG_APPLICATION_SUBMITTED",
        title: "New organization application",
        body: `${input.name} applied to register ${input.orgName}.`,
        href: "/admin/organizations",
      })
      .catch(() => undefined);
    this.email
      .sendNotificationEmail(
        "ORG_APPLICATION_RECEIVED", email, input.name,
        "We've received your organization application",
        `Thanks for registering ${input.orgName}. We'll review it and email you as soon as it's approved.`,
        this.applicationLinks.statusPath(application.id),
      )
      .catch(() => {});
    return { ok: true };
  }

  /** One application at a time per email, same as instructor and delivery
   *  partner applications: while one is PENDING the applicant can't apply
   *  again; once an admin rejects it they may start a new one. An approved
   *  application has an account, which the first check catches. */
  private async assertCanApplyForOrganization(email: string, hasAccount: boolean): Promise<void> {
    const pending = await this.repo.findPendingOrganizationApplication(email);
    if (pending) {
      throw new ConflictException(
        `Your application for ${pending.orgName} is already under review. We'll email you as soon as it has been reviewed.`,
      );
    }
    await this.assertNoPendingApplication(email);
    if (hasAccount) {
      throw new ConflictException(
        "This email already has a GRS Learning account. Use a different email to register your organization.",
      );
    }
  }

  /** Learner, instructor and delivery partner sign-up are all refused while
   *  this email has any role application under review — and a learner account
   *  created now would also block approval of a pending organization. */
  private async assertNoPendingApplication(email: string): Promise<void> {
    const kind = await this.repo.findPendingApplicationKind(email);
    if (kind) throw pendingApplicationConflict(kind);
  }

  async login(input: LoginInput, meta: SessionMeta) {
    const email = normalizeEmail(input.email);
    const user = await this.users.findByEmail(email);
    if (!user) throw new UnauthorizedException(INVALID_CODE);
    await this.consumeOtpOrThrow(email, input.code);
    if (user.suspendedAt) throw new ForbiddenException(SUSPENDED);
    if (!user.emailVerified) await this.repo.markEmailVerified(user.id);
    // Not while an instructor or partner application is pending: those accounts
    // can't hold enrollments.
    if (user.role === "STUDENT" && !(await this.users.hasPendingRoleApplication(user.id)))
      await this.claimCertificates(user);
    return this.issueSession(user.id, user.email, user.role, meta);
  }

  async refresh(rawRefreshToken: string | undefined, meta: SessionMeta) {
    if (!rawRefreshToken) throw new UnauthorizedException("Missing refresh token");
    const rotated = await this.tokens.rotateRefreshToken(rawRefreshToken, meta);
    if (!rotated) throw new UnauthorizedException("Invalid refresh token");
    const user = await this.users.findById(rotated.userId);
    if (!user) throw new UnauthorizedException();
    if (user.suspendedAt) throw new UnauthorizedException("Your account has been suspended");
    const accessToken = this.tokens.signAccessToken({
      sub: user.id,
      email: user.email,
      role: user.role,
    });
    return {
      accessToken,
      refreshToken: rotated.newToken,
      expiresIn: this.tokens.accessTtlSeconds,
    };
  }

  async logout(rawRefreshToken: string | undefined) {
    if (rawRefreshToken) await this.tokens.revokeRefreshToken(rawRefreshToken);
  }

  async me(userId: string): Promise<AuthUserDto> {
    const user = await this.users.findWithProfiles(userId);
    if (!user) throw new UnauthorizedException();
    // Platform-uploaded avatars: re-resolve via the storage driver so signed S3
    // URLs are always fresh. External URLs (avatar without avatarKey) are
    // passed through unchanged so legacy rows keep working.
    const avatar = user.avatarKey
      ? await this.storage.getUrl(user.avatarKey).catch((err) => {
          this.logger.warn(
            `Failed to resolve avatar key ${user.avatarKey}: ${(err as Error).message}`,
          );
          return user.avatar;
        })
      : user.avatar;
    return {
      id: user.id,
      email: user.email,
      name: user.name,
      avatar,
      country: user.country,
      phone: user.phone,
      role: user.role,
      emailVerified: user.emailVerified,
      // No InstructorProfile row yet means either a pure student or a
      // pending/rejected applicant — check the latest application so the
      // frontend can route applicants to /instructor instead of /dashboard
      // right after login, without a second request.
      instructorStatus:
        user.instructorProfile?.status ??
        (await this.instructor.latestApplicationStatus(userId)),
      // Same idea, but delivery partners have no separate "profile" row
      // distinct from their application — DeliveryPartner.status *is* the
      // approved state, and the application record already carries it before
      // that, so the latest application alone is the full answer.
      deliveryPartnerStatus: await this.deliveryPartners.latestApplicationStatus(userId),
    };
  }

  async updateProfile(userId: string, input: UpdateProfileInput): Promise<AuthUserDto> {
    // The profile country sets the buyer's regional price, so a user may fill
    // it in once but never change (or clear) it — admins correct it via
    // PATCH /admin/students/:id/country.
    if (input.country !== undefined) {
      const current = await this.users.findById(userId);
      if (current?.country && input.country !== current.country) {
        throw new BadRequestException(
          "Your country is used for regional pricing and can't be changed. Contact support.",
        );
      }
    }
    if (input.name !== undefined) {
      const currentUser = await this.users.findById(userId);
      if (currentUser?.role === UserRole.INSTRUCTOR) {
        throw new BadRequestException("Instructor names must be changed through an admin-verified request");
      }
    }
    // `?? undefined` would swallow an explicit null, leaving no way to clear
    // a field the schema declares nullable — only an absent key means "leave".
    // When `avatar` is set explicitly the caller is choosing an external URL
    // (or clearing) — either way any previous platform-uploaded object is now
    // orphaned. Drop the storage handle so /me stops trying to re-sign it,
    // and best-effort delete the underlying object.
    let previousAvatarKey: string | null = null;
    if (input.avatar !== undefined) {
      const current = await this.users.findById(userId);
      previousAvatarKey = current?.avatarKey ?? null;
    }
    await this.repo.updateUserProfile(userId, {
      name: input.name,
      ...(input.avatar !== undefined ? { avatar: input.avatar, avatarKey: null } : {}),
      ...(input.country !== undefined ? { country: input.country } : {}),
      ...(input.phone !== undefined ? { phone: input.phone } : {}),
    });
    if (previousAvatarKey) {
      await this.storage.delete(previousAvatarKey).catch((err) => {
        this.logger.warn(
          `Failed to delete previous avatar ${previousAvatarKey}: ${(err as Error).message}`,
        );
      });
    }
    return this.me(userId);
  }

  async uploadAvatar(
    userId: string,
    file: ValidatedAvatarFile,
  ): Promise<AuthUserDto> {
    // Key layout mirrors lesson resources: `avatars/{userId}/{ulid}.{ext}` —
    // same shape for local + S3 so swapping the driver never rewrites the DB.
    const key = `${AVATAR_KEY_PREFIX}/${userId}/${ulid()}.${file.extension}`;
    const stored = await this.storage.put({
      key,
      body: file.buffer,
      contentType: file.mimeType,
      contentLength: file.size,
      originalName: file.originalName,
      disposition: "inline",
    });

    // Read the current key before overwriting so the previous object can be
    // reaped. Cheap — findById is a single indexed lookup.
    const current = await this.users.findById(userId);
    const previousKey = current?.avatarKey ?? null;

    await this.repo.updateUserProfile(userId, {
      avatar: stored.url,
      avatarKey: stored.key,
    });

    if (previousKey && previousKey !== stored.key) {
      // Best-effort — a leftover object costs pennies, but never surface it
      // to the user because their DB row is already updated.
      await this.storage.delete(previousKey).catch((err) => {
        this.logger.warn(
          `Failed to delete previous avatar ${previousKey}: ${(err as Error).message}`,
        );
      });
    }

    return this.me(userId);
  }

  async deleteAvatar(userId: string): Promise<AuthUserDto> {
    const current = await this.users.findById(userId);
    if (!current) throw new UnauthorizedException();
    const previousKey = current.avatarKey;
    await this.repo.updateUserProfile(userId, {
      avatar: null,
      avatarKey: null,
    });
    if (previousKey) {
      await this.storage.delete(previousKey).catch((err) => {
        this.logger.warn(
          `Failed to delete avatar ${previousKey}: ${(err as Error).message}`,
        );
      });
    }
    return this.me(userId);
  }

  private async issueSession(
    userId: string,
    email: string,
    role: UserRole,
    meta: SessionMeta,
  ) {
    const accessToken = this.tokens.signAccessToken({ sub: userId, email, role });
    const refreshToken = await this.tokens.issueRefreshToken(userId, meta);
    return {
      accessToken,
      refreshToken,
      expiresIn: this.tokens.accessTtlSeconds,
    };
  }
}
