import { describe, expect, it, vi } from "vitest";
import * as argon2 from "argon2";
import { syncEnvAdmin } from "../env-admin";

function fakePrisma(user: { id: string; role: string; passwordHash: string } | null) {
  const prisma = {
    user: {
      findUnique: vi.fn().mockResolvedValue(user),
      create: vi.fn().mockResolvedValue({}),
      update: vi.fn().mockReturnValue("update-op"),
    },
    refreshToken: { updateMany: vi.fn().mockReturnValue("revoke-op") },
    $transaction: vi.fn().mockResolvedValue([]),
  };
  return prisma as typeof prisma & any;
}

const env = { email: " Admin@Example.com ", password: "a-strong-password" };

describe("syncEnvAdmin", () => {
  it("creates a lowercase ADMIN when missing", async () => {
    const prisma = fakePrisma(null);
    await syncEnvAdmin(prisma, env);
    const data = prisma.user.create.mock.calls[0][0].data;
    expect(data).toMatchObject({ email: "admin@example.com", role: "ADMIN", emailVerified: true });
    expect(await argon2.verify(data.passwordHash, env.password)).toBe(true);
  });

  it("does nothing when the password already matches", async () => {
    const prisma = fakePrisma({ id: "u1", role: "ADMIN", passwordHash: await argon2.hash(env.password) });
    await syncEnvAdmin(prisma, env);
    expect(prisma.$transaction).not.toHaveBeenCalled();
  });

  it("rotates the password and revokes sessions when env changed", async () => {
    const prisma = fakePrisma({ id: "u1", role: "ADMIN", passwordHash: await argon2.hash("old-password-123") });
    await syncEnvAdmin(prisma, env);
    expect(prisma.$transaction).toHaveBeenCalledWith(["update-op", "revoke-op"]);
    expect(prisma.refreshToken.updateMany.mock.calls[0][0].where).toEqual({ userId: "u1", revokedAt: null });
  });

  it("refuses to promote a non-admin account", async () => {
    const prisma = fakePrisma({ id: "u1", role: "STUDENT", passwordHash: "x" });
    await expect(syncEnvAdmin(prisma, env)).rejects.toThrow(/refusing to promote/);
    expect(prisma.user.update).not.toHaveBeenCalled();
  });

  it("rejects short passwords", async () => {
    await expect(syncEnvAdmin(fakePrisma(null), { email: "a@b.co", password: "short" })).rejects.toThrow(/12/);
  });
});
