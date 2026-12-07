import { Body, Controller, Delete, Get, Param, Patch, Post, Query, UseGuards } from "@nestjs/common";
import { ApiBearerAuth, ApiTags } from "@nestjs/swagger";
import { Throttle } from "@nestjs/throttler";
import { CurrentUser, Roles, type RequestUser } from "../../common/decorators/decorators";
import { JsonBodyGuard } from "../../common/guards/json-body.guard";
import { LegacyCertificatesService } from "./legacy-certificates.service";

@ApiTags("admin certificates")
@ApiBearerAuth()
@Roles("ADMIN")
@Controller("admin/legacy-certificates")
export class LegacyCertificatesController {
  constructor(private readonly certificates: LegacyCertificatesService) {}

  @Get()
  list(@Query("page") page?: string, @Query("pageSize") pageSize?: string, @Query("q") q?: string) {
    return this.certificates.list({ page, pageSize, q });
  }

  @UseGuards(JsonBodyGuard)
  @Post()
  add(@Body() body: unknown, @CurrentUser() user: RequestUser) {
    return this.certificates.add(body, user.id);
  }

  /** Body: the printed fields plus `reason`. */
  @Throttle({ default: { limit: 30, ttl: 60_000 } })
  @UseGuards(JsonBodyGuard)
  @Patch(":id")
  update(@Param("id") id: string, @Body() body: unknown, @CurrentUser() user: RequestUser) {
    return this.certificates.update(id, body, user.id);
  }

  /** Body: `{ confirmSerial, reason }` — the exact Certificate Number and why. */
  @Throttle({ default: { limit: 10, ttl: 60_000 } })
  @UseGuards(JsonBodyGuard)
  @Delete(":id")
  remove(@Param("id") id: string, @Body() body: unknown, @CurrentUser() user: RequestUser) {
    return this.certificates.remove(id, body, user.id);
  }
}
