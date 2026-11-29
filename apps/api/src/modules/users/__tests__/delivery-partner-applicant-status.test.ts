import { describe, expect, it, vi } from "vitest";
import type { PrismaService } from "../../../prisma/prisma.service";
import { UsersRepository } from "../users.repository";

describe("delivery partner applicant status", () => {
  it.each(["PENDING", "REJECTED", "APPROVED", null])(
    "uses the latest application when its status is %s",
    async (status) => {
      const findFirst = vi.fn().mockResolvedValue(status ? { status } : null);
      const prisma = { deliveryPartnerApplication: { findFirst } } as unknown as PrismaService;
      const repo = new UsersRepository(prisma);

      expect(await repo.hasDeliveryPartnerApplicantStatus("user_1"))
        .toBe(status === "PENDING" || status === "REJECTED");
      expect(findFirst).toHaveBeenCalledWith(expect.objectContaining({
        where: { userId: "user_1" },
        orderBy: [{ appliedAt: "desc" }, { id: "desc" }],
      }));
    },
  );
});
