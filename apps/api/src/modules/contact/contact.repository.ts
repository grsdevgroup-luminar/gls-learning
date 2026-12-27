import { Injectable } from "@nestjs/common";
import { PrismaService } from "../../prisma/prisma.service";

@Injectable()
export class ContactRepository {
  constructor(private readonly prisma: PrismaService) {}

  /** The inbox set in Admin → Settings, if settings have been saved. */
  async findSupportEmail(): Promise<string | null> {
    const settings = await this.prisma.platformSettings.findUnique({
      where: { id: "singleton" },
      select: { supportEmail: true },
    });
    return settings?.supportEmail ?? null;
  }
}
