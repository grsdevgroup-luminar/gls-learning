import { Body, Controller, Get, Param, Patch, Post, Query, UseGuards } from "@nestjs/common";
import { ApiBearerAuth, ApiTags } from "@nestjs/swagger";
import { Throttle } from "@nestjs/throttler";
import { CurrentUser, Roles, type RequestUser } from "../../common/decorators/decorators";
import { JsonBodyGuard } from "../../common/guards/json-body.guard";
import { IssuedCertificatesService } from "./issued-certificates.service";

/** Certificates issued on this platform (legacy ones: admin/legacy-certificates). */
@ApiTags("admin certificates")
@ApiBearerAuth()
@Roles("ADMIN")
@Controller("admin/certificates")
export class IssuedCertificatesController {
  constructor(private readonly certificates: IssuedCertificatesService) {}

  /** `status`: active (default) | revoked | all. */
  @Get()
  list(
    @Query("page") page?: string,
    @Query("pageSize") pageSize?: string,
    @Query("q") q?: string,
    @Query("status") status?: string,
  ) {
    return this.certificates.list({ page, pageSize, q, status });
  }

  /** Body: the printed fields plus `reason`. */
  @Throttle({ default: { limit: 30, ttl: 60_000 } })
  @UseGuards(JsonBodyGuard)
  @Patch(":id")
  update(@Param("id") id: string, @Body() body: unknown, @CurrentUser() user: RequestUser) {
    return this.certificates.update(id, body, user.id);
  }

  /** Body: `{ confirmSerial, reason }`. */
  @Throttle({ default: { limit: 10, ttl: 60_000 } })
  @UseGuards(JsonBodyGuard)
  @Post(":id/revoke")
  revoke(@Param("id") id: string, @Body() body: unknown, @CurrentUser() user: RequestUser) {
    return this.certificates.revoke(id, body, user.id);
  }

  /** Body: `{ reason }`. */
  @Throttle({ default: { limit: 10, ttl: 60_000 } })
  @UseGuards(JsonBodyGuard)
  @Post(":id/restore")
  restore(@Param("id") id: string, @Body() body: unknown, @CurrentUser() user: RequestUser) {
    return this.certificates.restore(id, body, user.id);
  }
}
