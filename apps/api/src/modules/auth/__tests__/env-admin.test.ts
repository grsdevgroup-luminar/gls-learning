import { describe, expect, it, vi } from "vitest";
import { envAdminFrom, syncEnvAdmin } from "../env-admin";

function fakePrisma(user: { role: string } | null) {
  const prisma = {
    user: {
      findUnique: vi.fn().mockResolvedValue(user),
      create: vi.fn().mockResolvedValue({}),
    },
  };
  return prisma as typeof prisma & any;
}

describe("syncEnvAdmin", () => {
  it("creates a lowercase, verified, passwordless ADMIN when missing", async () => {
    const prisma = fakePrisma(null);
    await syncEnvAdmin(prisma, { email: " Admin@Example.com " });
    const data = prisma.user.create.mock.calls[0][0].data;
    expect(data).toMatchObject({ email: "admin@example.com", role: "ADMIN", emailVerified: true });
    expect(data.passwordHash).toBeUndefined();
  });

  it("leaves an existing admin alone", async () => {
    const prisma = fakePrisma({ role: "ADMIN" });
    await expect(syncEnvAdmin(prisma, { email: "a@b.co" })).resolves.toMatch(/already exists/);
    expect(prisma.user.create).not.toHaveBeenCalled();
  });

  it("refuses to promote a non-admin account", async () => {
    await expect(syncEnvAdmin(fakePrisma({ role: "STUDENT" }), { email: "a@b.co" })).rejects.toThrow(
      /refusing to promote/,
    );
  });

  it("is disabled without ADMIN_EMAIL and ignores a stale ADMIN_PASSWORD", () => {
    expect(envAdminFrom({ ADMIN_PASSWORD: "x" })).toBeNull();
    expect(envAdminFrom({ ADMIN_EMAIL: "a@b.co" })).toEqual({ email: "a@b.co", name: undefined });
  });
});
