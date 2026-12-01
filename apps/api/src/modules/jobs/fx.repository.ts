import { Injectable } from "@nestjs/common";
import { PrismaService } from "../../prisma/prisma.service";

@Injectable()
export class FxRepository {
  constructor(private readonly prisma: PrismaService) {}

  findAllRegions() {
    return this.prisma.region.findMany({
      select: { code: true, currency: true, fxRate: true },
    });
  }

  /** Whole feed in one transaction so readers never see a half-written map. */
  upsertFxRates(rates: { currency: string; rate: number }[], updatedAt: Date) {
    return this.prisma.$transaction(
      rates.map(({ currency, rate }) =>
        this.prisma.fxRate.upsert({
          where: { currency },
          create: { currency, rate, updatedAt },
          update: { rate, updatedAt },
        }),
      ),
    );
  }

  updateRegionRate(code: string, fxRate: number, fxUpdatedAt: Date) {
    return this.prisma.region.update({
      where: { code },
      data: { fxRate, fxUpdatedAt },
    });
  }
}
