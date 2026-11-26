import type { PrismaClient } from "@prisma/client";
import * as argon2 from "argon2";

export const ADMIN_MIN_PASSWORD_LENGTH = 12;

export interface EnvAdmin {
  email: string;
  password: string;
  name?: string;
}

/**
 * Makes ADMIN_EMAIL / ADMIN_PASSWORD the source of truth for the platform admin.
 * Creates the account if missing; if ADMIN_PASSWORD changed, re-hashes it and
 * revokes every refresh token so old sessions die. Never touches a non-admin
 * account (a typo in ADMIN_EMAIL must not hijack a student's login).
 * Returns a log line — never contains the password.
 */
export async function syncEnvAdmin(prisma: PrismaClient, admin: EnvAdmin): Promise<string> {
  const email = admin.email.trim().toLowerCase();
  if (!email.includes("@")) throw new Error("ADMIN_EMAIL is not a valid email");
  if (admin.password.length < ADMIN_MIN_PASSWORD_LENGTH) {
    throw new Error(`ADMIN_PASSWORD must be at least ${ADMIN_MIN_PASSWORD_LENGTH} characters`);
  }
  const hash = () => argon2.hash(admin.password, { type: argon2.argon2id });

  const existing = await prisma.user.findUnique({
    where: { email },
    select: { id: true, role: true, passwordHash: true },
  });

  if (!existing) {
    await prisma.user.create({
      data: {
        email,
        name: admin.name?.trim() || "Platform Admin",
        passwordHash: await hash(),
        role: "ADMIN",
        emailVerified: true,
      },
    });
    return `Admin ${email} created from env`;
  }

  if (existing.role !== "ADMIN") {
    throw new Error(`${email} belongs to a ${existing.role} account; refusing to promote it to ADMIN`);
  }

  if (await argon2.verify(existing.passwordHash, admin.password).catch(() => false)) {
    return `Admin ${email} already matches env`;
  }

  await prisma.$transaction([
    prisma.user.update({
      where: { id: existing.id },
      data: { passwordHash: await hash(), mustChangePassword: false },
    }),
    prisma.refreshToken.updateMany({
      where: { userId: existing.id, revokedAt: null },
      data: { revokedAt: new Date() },
    }),
  ]);
  return `Admin ${email} password rotated from env; existing sessions revoked`;
}

/** Reads ADMIN_* from a plain env object; null when not configured. */
export function envAdminFrom(env: Record<string, string | undefined>): EnvAdmin | null {
  const email = env.ADMIN_EMAIL?.trim();
  const password = env.ADMIN_PASSWORD;
  if (!email && !password) return null;
  if (!email || !password) throw new Error("Set both ADMIN_EMAIL and ADMIN_PASSWORD, or neither");
  return { email, password, name: env.ADMIN_NAME };
}
