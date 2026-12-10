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
import * as argon2 from "argon2";
import { UserRole } from "@prisma/client";
import { ulid } from "ulid";
import { normalizeEmail } from "@grslearning/shared";
import type {
  AuthUserDto,
  ChangePasswordInput,
  DeliveryPartnerSignupInput,
  ForcePasswordChangeInput,
  ForgotPasswordInput,
  InstructorSignupInput,
  LoginInput,
  RegisterInput,
  ResetPasswordInput,
  UpdateProfileInput,
} from "@grslearning/shared";
import { UsersService } from "../users/users.service";
import { TokenService } from "./token.service";
import { AuthRepository } from "./auth.repository";
import { EmailService } from "../email/email.service";
import { InstructorService } from "../instructor/instructor.service";
import { DeliveryPartnerService } from "../delivery-partner/delivery-partner.service";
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

// Verified against a real argon2id hash even when the account doesn't exist,
// so a login attempt against an unknown email takes the same time as a wrong
// password on a known one (otherwise the branch is a timing side-channel that
// lets an attacker enumerate registered emails).
const DUMMY_HASH =
  "$argon2id$v=19$m=65536,t=3,p=4$qG3iYM79HzmML4nYYbNiIw$wQtTB/quYQc5M3BK7ciJ5h0BoT7NJzD3fCT+t+2Ra3g";

@Injectable()
export class AuthService {
  private readonly logger = new Logger(AuthService.name);

  constructor(
    private readonly users: UsersService,
    private readonly tokens: TokenService,
    private readonly repo: AuthRepository,
    private readonly email: EmailService,
    private readonly instructor: InstructorService,
    private readonly deliveryPartners: DeliveryPartnerService,
    @Inject(STORAGE_DRIVER) private readonly storage: StorageDriver,
  ) {}

  private async createStudentAccount(input: {
    name: string;
    email: string;
    password: string;
    country: string;
    phone?: string;
  }) {
    const email = normalizeEmail(input.email);
    const existing = await this.users.findByEmail(email);
    if (existing) throw new ConflictException("Email already registered");

    const passwordHash = await argon2.hash(input.password, {
      type: argon2.argon2id,
    });
    return this.users.create({
      email,
      name: input.name,
      country: input.country,
      ...(input.phone ? { phone: input.phone } : {}),
      passwordHash,
      role: "STUDENT",
      studentProfile: { create: {} },
    });
  }

  async register(input: RegisterInput, meta: SessionMeta) {
    const user = await this.createStudentAccount(input);
    // Fire welcome email (non-blocking — don't fail registration on email error).
    this.email.sendWelcome(user.email, user.name).catch(() => {});
    return this.issueSession(user.id, user.email, user.role, meta);
  }

  /**
   * An existing account for this email can resume an application (rather
   * than being blocked outright) only if the caller proves ownership via
   * the account's own password, and the account hasn't taken on a different
   * role since — the same "one user, one role" safety the delivery-partner
   * flow enforces by restricting applications to brand-new accounts
   * entirely (see docs/DELIVERY_PARTNER_MEMBER_FLOW_PLAN.md §2.2: an
   * unconditional `updateUserRole` on approval could otherwise silently
   * overwrite an existing INSTRUCTOR/ORG_ADMIN/etc. identity). Both checks
   * collapse to the exact same "Email already registered" conflict so
   * neither leaks which one failed — a distinct message for "wrong role,
   * right password" would itself leak that the password was correct.
   */
  private async resolveInstructorApplicantAccount(input: {
    name: string;
    email: string;
    password: string;
    country: string;
    phone?: string;
  }) {
    try {
      return await this.createStudentAccount(input);
    } catch (err) {
      if (!(err instanceof ConflictException)) throw err;
      const email = normalizeEmail(input.email);
      const existing = await this.users.findByEmail(email);
      if (!existing) throw err;
      const passwordOk = await argon2.verify(existing.passwordHash, input.password);
      if (!passwordOk || existing.role !== "STUDENT") throw err;
      if (existing.suspendedAt)
        throw new ForbiddenException("Your account has been suspended. Please contact support.");
      if (await this.users.hasPendingRoleApplication(existing.id)) {
        throw new BadRequestException("You already have a pending application");
      }
      return existing;
    }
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

  async login(input: LoginInput, meta: SessionMeta) {
    const user = await this.users.findByEmail(normalizeEmail(input.email));
    const valid = await argon2.verify(user?.passwordHash ?? DUMMY_HASH, input.password);
    if (!user || !valid) throw new UnauthorizedException("Invalid credentials");
    if (user.suspendedAt)
      throw new ForbiddenException("Your account has been suspended. Please contact support.");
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
      mustChangePassword: user.mustChangePassword,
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

  async forgotPassword(input: ForgotPasswordInput): Promise<{ ok: true }> {
    const user = await this.users.findByEmail(normalizeEmail(input.email));
    // Deliberately reveals non-existence (register already does via
    // "email exists"); the controller's 3/min throttle limits probing.
    if (!user) throw new NotFoundException("No account exists with this email");

    const token = await this.tokens.issuePasswordResetToken(user.id);
    await this.email.sendPasswordReset(user.email, user.name, token);
    return { ok: true };
  }

  async checkResetToken(token: string): Promise<{ valid: boolean }> {
    return { valid: await this.tokens.isPasswordResetTokenValid(token) };
  }

  async resetPassword(input: ResetPasswordInput): Promise<{ ok: true }> {
    // Single-use, DB-backed token: consuming it here means a captured/replayed
    // link can never reset the password a second time, unlike a stateless JWT.
    const userId = await this.tokens.consumePasswordResetToken(input.token);
    if (!userId) throw new BadRequestException("Invalid or expired reset token");

    const passwordHash = await argon2.hash(input.password, { type: argon2.argon2id });
    await this.repo.updateUserPassword(userId, passwordHash);
    // Revoke all existing sessions so old sessions can't be reused.
    await this.repo.deleteRefreshTokensByUser(userId);
    return { ok: true };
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

  async changePassword(userId: string, input: ChangePasswordInput): Promise<{ ok: true }> {
    const user = await this.users.findById(userId);
    if (!user) throw new UnauthorizedException();
    const valid = await argon2.verify(user.passwordHash, input.currentPassword);
    if (!valid) throw new BadRequestException("Current password is incorrect");
    const passwordHash = await argon2.hash(input.newPassword, { type: argon2.argon2id });
    await this.repo.updateUserPassword(userId, passwordHash);
    return { ok: true };
  }

  async forcePasswordChange(
    userId: string,
    input: ForcePasswordChangeInput,
    meta: SessionMeta,
  ) {
    const user = await this.users.findById(userId);
    if (!user) throw new UnauthorizedException();
    const passwordHash = await argon2.hash(input.newPassword, { type: argon2.argon2id });
    await this.repo.updateUserPassword(userId, passwordHash);
    await this.repo.clearMustChangePassword(userId);
    await this.repo.deleteRefreshTokensByUser(userId);
    return this.issueSession(user.id, user.email, user.role, meta);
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
