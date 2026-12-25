import { ConflictException } from "@nestjs/common";

/** Which kind of role application an email has under review. One email may
 *  have only one open application at a time — organization, instructor or
 *  delivery partner — until an admin rejects it. */
export type PendingApplicationKind = "organization" | "instructor" | "delivery partner";

const ARTICLE: Record<PendingApplicationKind, string> = {
  organization: "an organization",
  instructor: "an instructor",
  "delivery partner": "a delivery partner",
};

export function pendingApplicationConflict(kind: PendingApplicationKind): ConflictException {
  return new ConflictException(
    `This email already has ${ARTICLE[kind]} application under review. You can apply for another role once it has been reviewed.`,
  );
}

/** A learner account can't be turned into another role: applying needs a
 *  different email. The only exception is an instructor applicant whose
 *  application was rejected — they may reapply with the same account. */
export function learnerAccountConflict(): ConflictException {
  return new ConflictException(
    "This email is already registered as a learner account, so it can't be used to apply for another role. Use a different email to apply.",
  );
}
