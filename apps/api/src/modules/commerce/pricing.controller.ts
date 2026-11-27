import { Controller, Get, Req } from "@nestjs/common";
import { ApiTags } from "@nestjs/swagger";
import type { Request } from "express";
import { Public } from "../../common/decorators/decorators";
import { clientIp } from "../../common/utils/client-ip";
import { GeoIpService } from "../geoip/geoip.service";
import { PricingService } from "./pricing.service";

@ApiTags("pricing")
@Controller("pricing")
export class PricingController {
  constructor(
    private readonly pricing: PricingService,
    private readonly geoIp: GeoIpService,
  ) {}

  @Public()
  @Get("regions")
  regions() {
    return this.pricing.getRegions();
  }

  /** Country for the caller's IP when it is a pricing region; otherwise null. */
  @Public()
  @Get("geo")
  async geo(@Req() req: Request): Promise<{ country: string | null }> {
    const code = this.geoIp.lookupCountry(clientIp(req))?.toUpperCase() ?? null;
    if (!code) return { country: null };
    const regions = await this.pricing.getRegions();
    const known = regions.some((region) => region.code === code);
    return { country: known ? code : null };
  }
}
