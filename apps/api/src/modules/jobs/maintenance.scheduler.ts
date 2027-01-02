import { InjectQueue } from "@nestjs/bullmq";
import { Injectable, Logger, OnModuleInit } from "@nestjs/common";
import { ConfigService } from "@nestjs/config";
import { Queue } from "bullmq";
import type { Env } from "../../config/env";
import {
  automationSweepCronPattern,
  formatAutomationSweepTime,
} from "../../config/automation-schedule";
import { MAINTENANCE_QUEUE } from "./jobs.constants";

/** Registers repeatable maintenance jobs and runs selected ones on boot. */
@Injectable()
export class MaintenanceScheduler implements OnModuleInit {
  private readonly logger = new Logger(MaintenanceScheduler.name);

  constructor(
    @InjectQueue(MAINTENANCE_QUEUE) private readonly queue: Queue,
    private readonly config: ConfigService<Env, true>,
  ) {}

  async onModuleInit(): Promise<void> {
    try {
      const sweepTime = this.config.get("AUTOMATION_SWEEP_TIME", { infer: true });
      const sweepCron = automationSweepCronPattern(sweepTime);

      await this.queue.add(
        "rollup",
        {},
        {
          repeat: { every: 60 * 60 * 1000 }, // hourly
          jobId: "maintenance-rollup", // dedupes the repeatable
          removeOnComplete: 50,
          removeOnFail: 50,
        },
      );
      // Marketing automation: evaluate active rules once per day at server local time.
      await this.queue.add(
        "automation-sweep",
        {},
        {
          repeat: { pattern: sweepCron },
          jobId: "automation-sweep",
          removeOnComplete: 50,
          removeOnFail: 50,
        },
      );
      this.logger.log(
        `Scheduled automation-sweep daily at ${formatAutomationSweepTime(sweepTime)} server time (cron: ${sweepCron})`,
      );
      // FX rates: display-only, and the bank's own spread dwarfs a day of
      // drift — daily is plenty, and it keeps us well inside the free feed's
      // rate limit.
      await this.queue.add(
        "fx-refresh",
        {},
        {
          repeat: { every: 24 * 60 * 60 * 1000 },
          jobId: "fx-refresh",
          removeOnComplete: 50,
          removeOnFail: 50,
        },
      );
      // Admin digests (revenue summary + at-risk students). Daily, and only
      // actually emailed when the matching toggle is on in platform settings.
      await this.queue.add(
        "admin-digest",
        {},
        {
          repeat: { every: 24 * 60 * 60 * 1000 },
          jobId: "admin-digest",
          removeOnComplete: 50,
          removeOnFail: 50,
        },
      );
      // Org invites that expired unclaimed since the last sweep — notifies
      // the org's own admins. See NOTIFICATION_SYSTEM_PLAN.md Phase 3.
      // Org plans: daily expiry notices + downgrade to Free after grace;
      // hourly streaming usage from Bunny (see OrgBillingService).
      await this.queue.add(
        "org-plan-sweep",
        {},
        { repeat: { every: 24 * 60 * 60 * 1000 }, jobId: "org-plan-sweep", removeOnComplete: 50, removeOnFail: 50 },
      );
      // Hourly, so a plan renews within about an hour of its period ending.
      await this.queue.add(
        "org-auto-renew",
        {},
        { repeat: { every: 60 * 60 * 1000 }, jobId: "org-auto-renew", removeOnComplete: 50, removeOnFail: 50 },
      );
      await this.queue.add(
        "org-usage-sync",
        {},
        { repeat: { every: 60 * 60 * 1000 }, jobId: "org-usage-sync", removeOnComplete: 50, removeOnFail: 50 },
      );
      await this.queue.add(
        "org-invite-expiry",
        {},
        {
          repeat: { every: 24 * 60 * 60 * 1000 },
          jobId: "org-invite-expiry",
          removeOnComplete: 50,
          removeOnFail: 50,
        },
      );
      // Notification/ReminderLog retention purge — see Scale & retention.
      await this.queue.add(
        "notification-retention",
        {},
        {
          repeat: { every: 24 * 60 * 60 * 1000 },
          jobId: "notification-retention",
          removeOnComplete: 50,
          removeOnFail: 50,
        },
      );
      // Early-warning table-size check ahead of the eventual partitioning
      // conversion — see Scale & retention. Cheap to run daily; debounced to
      // a weekly admin alert internally once the threshold is crossed.
      await this.queue.add(
        "table-size-check",
        {},
        {
          repeat: { every: 24 * 60 * 60 * 1000 },
          jobId: "table-size-check",
          removeOnComplete: 50,
          removeOnFail: 50,
        },
      );
      // Upload orphan / expiry sweep — see video-upload-tus-plan Phase 7.
      await this.queue.add(
        "upload-sweep",
        {},
        {
          repeat: { every: 60 * 60 * 1000 },
          jobId: "upload-sweep",
          removeOnComplete: 50,
          removeOnFail: 50,
        },
      );
      // Video processing safety net: settles uploads whose Bunny webhook
      // never arrived (or arrived while the API was down).
      await this.queue.add(
        "video-status-sync",
        {},
        {
          repeat: { every: 2 * 60 * 1000 },
          jobId: "video-status-sync",
          removeOnComplete: 50,
          removeOnFail: 50,
        },
      );
      // Kick one off immediately so fresh deploys reconcile right away.
      await this.queue.add("rollup", {}, { removeOnComplete: true });
      // Ditto for FX: a repeatable's first run is one interval away, which would
      // leave a fresh deploy on seeded rates for 24h.
      await this.queue.add("fx-refresh", {}, { removeOnComplete: true });
    } catch (err) {
      this.logger.warn(
        `Could not schedule maintenance job (is Redis up?): ${(err as Error).message}`,
      );
    }
  }
}
