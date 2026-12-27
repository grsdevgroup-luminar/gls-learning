import { Controller, HttpCode, Post } from "@nestjs/common";
import { ApiTags } from "@nestjs/swagger";
import { Throttle } from "@nestjs/throttler";
import { contactMessageSchema, type ContactMessageInput } from "@grslearning/shared";
import { Public } from "../../common/decorators/decorators";
import { ZodBody } from "../../common/utils/swagger";
import { ContactService } from "./contact.service";

@ApiTags("contact")
@Controller("contact")
export class ContactController {
  constructor(private readonly contact: ContactService) {}

  @Public()
  @Throttle({ default: { limit: 5, ttl: 60_000 } })
  @Post()
  @HttpCode(200)
  submit(@ZodBody(contactMessageSchema) body: ContactMessageInput) {
    return this.contact.submit(body);
  }
}
