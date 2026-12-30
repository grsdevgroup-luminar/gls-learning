import { describe, expect, it, vi } from "vitest";
import { RateLimitedEmailProvider } from "../../email/providers/rate-limited.provider";
import { NotificationsProcessor } from "../notifications.processor";
import { NotificationsService } from "../../notifications/notifications.service";

describe("RateLimitedEmailProvider", () => {
  it("spaces a burst of sends evenly at the configured rate", async () => {
    let clock = 0;
    const waits: number[] = [];
    const inner = { send: vi.fn().mockResolvedValue({ id: "x" }) };
    const provider = new RateLimitedEmailProvider(inner, 2, () => clock, async (ms) => { waits.push(ms); });
    // 5 emails requested at the same moment (e.g. a bulk course grant).
    await Promise.all(Array.from({ length: 5 }, (_, i) => provider.send({ to: `s${i}@x.test`, subject: "s", html: "h", text: "t" })));
    expect(inner.send).toHaveBeenCalledTimes(5);
    expect(waits).toEqual([500, 1000, 1500, 2000]); // 2 per second, none refused
  });

  it("doesn't wait when sends are already spread out", async () => {
    let clock = 0;
    const sleep = vi.fn();
    const provider = new RateLimitedEmailProvider({ send: vi.fn().mockResolvedValue({}) }, 2, () => clock, sleep);
    await provider.send({ to: "a@x.test", subject: "s", html: "h", text: "t" });
    clock = 5_000;
    await provider.send({ to: "b@x.test", subject: "s", html: "h", text: "t" });
    expect(sleep).not.toHaveBeenCalled();
  });
});

describe("notification emails without a template", () => {
  it("are not queued (the in-app notice is enough)", async () => {
    const queue = { add: vi.fn() };
    const service = new NotificationsService({} as never, {} as never, queue as never);
    await service.notifyEmailAfterCommit({ userId: "u1", event: "ORG_MEMBER_RESTORED" as never, title: "t", body: "b" });
    expect(queue.add).not.toHaveBeenCalled();
    await service.notifyEmailAfterCommit({ userId: "u1", event: "COURSE_ACCESS_GRANTED" as never, title: "t", body: "b" });
    expect(queue.add).toHaveBeenCalledWith("reminder", expect.anything(), expect.objectContaining({ attempts: 5 }));
  });
});

describe("NotificationsProcessor when an email runs out of retries", () => {
  function setup() {
    const repo = { createReminderLog: vi.fn().mockResolvedValue({}) };
    const notifications = { notifyAdmins: vi.fn().mockResolvedValue([]) };
    const processor = new NotificationsProcessor(repo as never, {} as never, {} as never, notifications as never);
    return { processor, repo, notifications };
  }
  const job = (data: Record<string, unknown>, attemptsMade = 5) =>
    ({ attemptsMade, opts: { attempts: 5 }, data: { userId: "u1", channel: "EMAIL", subject: "You have a new course", ...data } }) as never;

  it("records the failure and alerts admins for a transactional email", async () => {
    const { processor, repo, notifications } = setup();
    await processor.onFailed(job({ trigger: "COURSE_ACCESS_GRANTED", body: "b" }), new Error("Too many requests"));
    expect(repo.createReminderLog).toHaveBeenCalledWith(expect.objectContaining({ userId: "u1", trigger: "COURSE_ACCESS_GRANTED", status: "FAILED" }));
    expect(notifications.notifyAdmins).toHaveBeenCalledWith(expect.objectContaining({ event: "EMAIL_DELIVERY_FAILED" }));
  });

  it("does nothing while retries are left", async () => {
    const { processor, repo } = setup();
    await processor.onFailed(job({ trigger: "COURSE_ACCESS_GRANTED" }, 2));
    expect(repo.createReminderLog).not.toHaveBeenCalled();
  });

  it("only logs automation reminders and failed alerts (no alert loops or floods)", async () => {
    const { processor, repo, notifications } = setup();
    await processor.onFailed(job({ trigger: "IDLE", ruleId: "r1" }));
    await processor.onFailed(job({ trigger: "EMAIL_DELIVERY_FAILED", body: "b" }));
    expect(repo.createReminderLog).toHaveBeenCalledTimes(2);
    expect(notifications.notifyAdmins).not.toHaveBeenCalled();
  });
});
