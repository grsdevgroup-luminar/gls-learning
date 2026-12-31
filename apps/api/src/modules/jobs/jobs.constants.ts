// Queue names live in their own module so processors/schedulers can import them
// without creating a circular dependency with jobs.module.ts.
export const MAINTENANCE_QUEUE = "maintenance";
export const NOTIFICATIONS_QUEUE = "notifications";
export const STREAM_CLEANUP_QUEUE = "stream-cleanup";
export const MAIL_QUEUE = "mail";

/** Retry policy for every queued email (mail, notification and automation
 *  queues): 5 tries about 1, 2, 4 and 8 minutes apart. The jitter spreads a
 *  bulk send's retries out so they don't all hit the email service again at
 *  the same moment. */
export const EMAIL_JOB_RETRY = {
  attempts: 5,
  backoff: { type: "exponential" as const, delay: 60_000, jitter: 0.5 },
};
