import { Injectable, Logger, OnApplicationBootstrap } from "@nestjs/common";
import { ConfigService } from "@nestjs/config";
import type { Env } from "../../config/env";
import { PrismaService } from "../../prisma/prisma.service";
import { syncEnvAdmin } from "./env-admin";

/** Ensures the ADMIN_EMAIL account exists on every boot. */
@Injectable()
export class EnvAdminBootstrap implements OnApplicationBootstrap {
  private readonly logger = new Logger("EnvAdmin");

  constructor(
    private readonly prisma: PrismaService,
    private readonly config: ConfigService<Env, true>,
  ) {}

  async onApplicationBootstrap(): Promise<void> {
    const email = this.config.get("ADMIN_EMAIL", { infer: true });
    if (!email) return;
    try {
      const name = this.config.get("ADMIN_NAME", { infer: true });
      this.logger.log(await syncEnvAdmin(this.prisma, { email, name }));
    } catch (error) {
      // Don't take the whole API down over the admin account; shout instead.
      this.logger.error(`Admin sync failed: ${error instanceof Error ? error.message : error}`);
    }
  }
}
