import { describe, expect, it, vi } from "vitest";
import { BadRequestException } from "@nestjs/common";
import { AuthService } from "../auth.service";

// The profile country drives regional pricing: settable once, then locked.
function make(country: string | null) {
  const user = { id: "u1", role: "STUDENT", country };
  const users = { findById: vi.fn().mockResolvedValue(user) };
  const repo = { updateUserProfile: vi.fn().mockResolvedValue(undefined) };
  const service = new AuthService(users as never, {} as never, {} as never, repo as never, {} as never, {} as never, {} as never, {} as never, {} as never, {} as never, {} as never);
  vi.spyOn(service, "me").mockResolvedValue({} as never);
  return { service, repo };
}

describe("AuthService.updateProfile country lock", () => {
  it("lets a user set a missing country", async () => {
    const { service, repo } = make(null);
    await service.updateProfile("u1", { country: "DK" });
    expect(repo.updateUserProfile).toHaveBeenCalledWith("u1", expect.objectContaining({ country: "DK" }));
  });

  it("accepts re-sending the same country", async () => {
    const { service, repo } = make("DK");
    await service.updateProfile("u1", { country: "DK", name: "A" });
    expect(repo.updateUserProfile).toHaveBeenCalled();
  });

  it.each([["changing", "IN"], ["clearing", null]])("rejects %s a set country", async (_l, next) => {
    const { service, repo } = make("DK");
    await expect(service.updateProfile("u1", { country: next })).rejects.toBeInstanceOf(BadRequestException);
    expect(repo.updateUserProfile).not.toHaveBeenCalled();
  });
});
