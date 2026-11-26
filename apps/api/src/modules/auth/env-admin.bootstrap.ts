import { Injectable, Logger, OnApplicationBootstrap } from "@nestjs/common";
import { ConfigService } from "@nestjs/config";
import type { Env } from "../../config/env";
import { PrismaService } from "../../prisma/prisma.service";
import { syncEnvAdmin } from "./env-admin";

/** Syncs the ADMIN_EMAIL / ADMIN_PASSWORD account on every boot. */
@Injectable()
export class EnvAdminBootstrap implements OnApplicationBootstrap {
  private readonly logger = new Logger("EnvAdmin");

  constructor(
    private readonly prisma: PrismaService,
    private readonly config: ConfigService<Env, true>,
  ) {}

  async onApplicationBootstrap(): Promise<void> {
    const email = this.config.get("ADMIN_EMAIL", { infer: true });
    const password = this.config.get("ADMIN_PASSWORD", { infer: true });
    if (!email || !password) return;
    try {
      const name = this.config.get("ADMIN_NAME", { infer: true });
      this.logger.log(await syncEnvAdmin(this.prisma, { email, password, name }));
    } catch (error) {
      // Don't take the whole API down over the admin account; shout instead.
      this.logger.error(`Admin sync failed: ${error instanceof Error ? error.message : error}`);
    }
  }
}
