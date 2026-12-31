import { describe, expect, it, vi } from "vitest";
import { NotificationsProcessor } from "../notifications.processor";
import type { NotificationsRepository } from "../notifications.repository";
import type { EmailService } from "../../email/email.service";
import type { NotificationPreferencesService } from "../../notifications/notification-preferences.service";
import type { NotificationsService } from "../../notifications/notifications.service";

describe("student email reminders", () => {
  function setup(wantsEmail: boolean) {
    const repo = {
      findUserForReminder: vi.fn().mockResolvedValue({ email: "student@example.com", name: "Ada" }),
      createReminderLog: vi.fn().mockResolvedValue({ id: "log_1" }),
    } as unknown as NotificationsRepository;
    const email = {
      sendReminder: vi.fn().mockResolvedValue(undefined),
    } as unknown as EmailService;
    const prefs = {
      wantsChannel: vi.fn().mockResolvedValue(wantsEmail),
    } as unknown as NotificationPreferencesService;
    const notifications = { notifyAdmins: vi.fn().mockResolvedValue([]) } as unknown as NotificationsService;
    return { processor: new NotificationsProcessor(repo, email, prefs, notifications), repo, email, prefs, notifications };
  }

  const emailJob = {
    name: "reminder",
    data: {
      userId: "student_1",
      channel: "EMAIL" as const,
      trigger: "IDLE",
      subject: "Continue your course",
      href: "/learn/course-1",
      ctaLabel: "Continue learning",
      ruleId: "rule_1",
    },
  };

  it("sends an opted-in email and logs successful delivery", async () => {
    const { processor, repo, email, prefs } = setup(true);
    expect(await processor.process(emailJob as Parameters<typeof processor.process>[0])).toEqual({ ok: true });
    expect(prefs.wantsChannel).toHaveBeenCalledWith("student_1", "IDLE", "EMAIL");
    expect(email.sendReminder).toHaveBeenCalledWith(
      "student@example.com", "Ada", "Continue your course",
      { href: "/learn/course-1", ctaLabel: "Continue learning" },
    );
    expect(repo.createReminderLog).toHaveBeenCalledWith(expect.objectContaining({ channel: "EMAIL", trigger: "IDLE" }));
  });

  it("respects the student's email opt-out", async () => {
    const { processor, repo, email } = setup(false);
    expect(await processor.process(emailJob as Parameters<typeof processor.process>[0])).toEqual({ ok: false, reason: "opted out" });
    expect(email.sendReminder).not.toHaveBeenCalled();
    expect(repo.createReminderLog).not.toHaveBeenCalled();
  });

  it("ignores old SMS jobs without recording a send", async () => {
    const { processor, repo, email, prefs } = setup(true);
    const smsJob = { ...emailJob, data: { ...emailJob.data, channel: "SMS" as const } };
    expect(await processor.process(smsJob as Parameters<typeof processor.process>[0])).toEqual({ ok: false, reason: "SMS reminders paused" });
    expect(prefs.wantsChannel).not.toHaveBeenCalled();
    expect(email.sendReminder).not.toHaveBeenCalled();
    expect(repo.createReminderLog).not.toHaveBeenCalled();
  });
});
