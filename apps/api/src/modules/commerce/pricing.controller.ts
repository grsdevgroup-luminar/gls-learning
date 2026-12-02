import { Controller, Get, Header, Req } from "@nestjs/common";
import { ApiTags } from "@nestjs/swagger";
import type { Request } from "express";
import type { PricingContextDto } from "@grslearning/shared";
import { CurrentUser, Public, type RequestUser } from "../../common/decorators/decorators";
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

  /** Raw rows — includes `fxUpdatedAt` so the storefront can date estimates. */
  @Public()
  @Get("regions")
  regions() {
    return this.pricing.getRegions();
  }

  /** ISO country for the caller's IP (listed as a pricing region or not); null if unknown. */
  @Public()
  @Get("geo")
  geo(@Req() req: Request): { country: string | null } {
    return { country: this.geoIp.lookupCountry(clientIp(req))?.toUpperCase() ?? null };
  }

  /**
   * The caller's pricing region + local-currency estimate. @Public means
   * auth-optional here (see JwtAuthGuard): a valid token still populates the
   * user, so signed-in buyers are priced by their profile country.
   */
  @Public()
  @Get("context")
  @Header("Cache-Control", "private, no-store")
  context(
    @Req() req: Request,
    @CurrentUser() user: RequestUser | undefined,
  ): Promise<PricingContextDto> {
    return this.pricing.resolveContext({ userId: user?.id ?? null, ip: clientIp(req) });
  }
}
