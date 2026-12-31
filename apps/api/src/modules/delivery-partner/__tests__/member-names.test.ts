import { expect, it, vi } from "vitest";
import type { RequestUser } from "../../../common/decorators/decorators";
import { DeliveryPartnerService } from "../delivery-partner.service";

const partner: RequestUser = { id: "p_1", email: "p@x.io", role: "DELIVERY_PARTNER" };
const course = { title: "First aid" };
const member = { courseAssignmentId: "a_1", email: "l@x.io", joinedAt: new Date(), courseAssignment: { course } };
const rows = [
  { ...member, id: "m_1", userId: "u_1", name: "Old Name", user: { name: "New Name" } },
  { ...member, id: "m_2", userId: null, name: "Kept Name", user: null },
];

it("shows learners' current names, or the one from joining once their account is gone", async () => {
  const service = Object.assign(Object.create(DeliveryPartnerService.prototype), {
    repo: {
      findPartnerByUserId: vi.fn().mockResolvedValue({ id: "dp_1", status: "APPROVED" }),
      findMembersForPartner: vi.fn().mockResolvedValue(rows),
      findMembersForAssignment: vi.fn().mockResolvedValue(rows),
    },
    assertOwnAssignment: vi.fn().mockResolvedValue({ assignment: { course } }),
  }) as DeliveryPartnerService;
  const names = ["New Name", "Kept Name"];
  expect((await service.myMembers(partner)).map((m) => m.name)).toEqual(names);
  expect((await service.listMembers(partner, "a_1")).map((m) => m.name)).toEqual(names);
});
