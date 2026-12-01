import { describe, expect, it } from "vitest";
import { notificationHref } from "../notifications.service";

describe("delivery partner notification destinations", () => {
  it("opens campaigns for an approval notification saved with the former Members link", () => {
    expect(notificationHref({ event: "DELIVERY_PARTNER_APPLICATION_APPROVED", href: "/delivery-partner/referrals" }))
      .toBe("/delivery-partner/campaigns");
  });

  it.each(["DELIVERY_PARTNER_MEMBER_JOINED", "DELIVERY_PARTNER_INVITE_DECLINED"] as const)(
    "opens Direct invites for an older %s notification",
    (event) => {
      expect(notificationHref({ event, href: "/delivery-partner/courses" }))
        .toBe("/delivery-partner/referrals?tab=direct-invites");
    },
  );

  it("keeps a purchase referral on the Members page", () => {
    expect(notificationHref({ event: "REFERRAL_CONFIRMED", href: "/delivery-partner/referrals" }))
      .toBe("/delivery-partner/referrals");
  });
});
