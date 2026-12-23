import type { PrismaClient } from "@prisma/client";

export interface EnvAdmin {
  email: string;
  name?: string;
}

/**
 * Makes ADMIN_EMAIL the source of truth for the platform admin: creates the
 * account if missing. Sign-in is passwordless (an OTP to that inbox), so
 * there is nothing else to sync. Never touches a non-admin account (a typo in
 * ADMIN_EMAIL must not hijack a student's login). Returns a log line.
 */
export async function syncEnvAdmin(prisma: PrismaClient, admin: EnvAdmin): Promise<string> {
  const email = admin.email.trim().toLowerCase();
  if (!email.includes("@")) throw new Error("ADMIN_EMAIL is not a valid email");

  const existing = await prisma.user.findUnique({ where: { email }, select: { role: true } });
  if (!existing) {
    await prisma.user.create({
      data: {
        email,
        name: admin.name?.trim() || "Platform Admin",
        role: "ADMIN",
        emailVerified: true,
      },
    });
    return `Admin ${email} created from env`;
  }
  if (existing.role !== "ADMIN") {
    throw new Error(`${email} belongs to a ${existing.role} account; refusing to promote it to ADMIN`);
  }
  return `Admin ${email} already exists`;
}

/** Reads ADMIN_* from a plain env object; null when not configured. */
export function envAdminFrom(env: Record<string, string | undefined>): EnvAdmin | null {
  const email = env.ADMIN_EMAIL?.trim();
  return email ? { email, name: env.ADMIN_NAME } : null;
}
