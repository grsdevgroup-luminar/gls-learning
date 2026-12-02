import { Injectable } from "@nestjs/common";
import { Prisma } from "@prisma/client";
import { DEFAULT_REGION } from "@grslearning/shared";
import { PrismaService } from "../../prisma/prisma.service";
import type { Db } from "../../common/types";

@Injectable()
export class PricingRepository {
  constructor(private readonly prisma: PrismaService) {}

  private db(tx?: Db) {
    return tx ?? this.prisma;
  }

  findAllRegions() {
    return this.prisma.region.findMany({ orderBy: { country: "asc" } });
  }

  findRegionByCode(code: string) {
    return this.prisma.region.findUnique({ where: { code } });
  }

  findFxRates() {
    return this.prisma.fxRate.findMany();
  }

  findFxRate(currency: string) {
    return this.prisma.fxRate.findUnique({ where: { currency } });
  }

  async findUserCountry(userId: string): Promise<string | null> {
    const user = await this.prisma.user.findUnique({
      where: { id: userId },
      select: { country: true },
    });
    return user?.country ?? null;
  }

  findAllTiersAndRegions() {
    return this.prisma.$transaction([
      this.prisma.pricingTier.findMany({ orderBy: { multiplier: "desc" } }),
      this.prisma.region.findMany({ orderBy: { country: "asc" } }),
    ]);
  }

  createTier(data: Prisma.PricingTierCreateInput, tx?: Db) {
    return this.db(tx).pricingTier.create({ data });
  }

  findTierById(id: string) {
    return this.prisma.pricingTier.findUnique({ where: { id } });
  }

  updateTier(id: string, data: Prisma.PricingTierUpdateInput, tx?: Db) {
    return this.db(tx).pricingTier.update({ where: { id }, data });
  }

  updateRegionsMultiplierForTier(tierId: string, multiplier: number, tx?: Db) {
    return this.db(tx).region.updateMany({
      // The base region always stays at multiplier 1, whatever tier it sits in.
      where: { tierId, override: false, code: { not: DEFAULT_REGION } },
      data: { multiplier },
    });
  }

  countRegionsByTier(tierId: string) {
    return this.prisma.region.count({ where: { tierId } });
  }

  deleteTier(id: string, tx?: Db) {
    return this.db(tx).pricingTier.delete({ where: { id } });
  }

  updateRegion(
    code: string,
    data: Prisma.RegionUpdateInput | Prisma.RegionUncheckedUpdateInput,
    tx?: Db,
  ) {
    return this.db(tx).region.update({ where: { code }, data });
  }

  createRegion(data: Prisma.RegionCreateInput, tx?: Db) {
    return this.db(tx).region.create({ data });
  }

  deleteRegion(code: string, tx?: Db) {
    return this.db(tx).region.delete({ where: { code } });
  }
}
