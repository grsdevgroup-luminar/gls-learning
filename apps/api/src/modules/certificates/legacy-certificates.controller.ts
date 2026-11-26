import { Body, Controller, Get, Post } from "@nestjs/common";
import { ApiBearerAuth, ApiTags } from "@nestjs/swagger";
import { CurrentUser, Roles, type RequestUser } from "../../common/decorators/decorators";
import { LegacyCertificatesService } from "./legacy-certificates.service";

@ApiTags("admin certificates")
@ApiBearerAuth()
@Roles("ADMIN")
@Controller("admin/legacy-certificates")
export class LegacyCertificatesController {
  constructor(private readonly certificates: LegacyCertificatesService) {}

  @Get()
  list() {
    return this.certificates.list();
  }

  @Post()
  add(@Body() body: unknown, @CurrentUser() user: RequestUser) {
    return this.certificates.add(body, user.id);
  }
}
