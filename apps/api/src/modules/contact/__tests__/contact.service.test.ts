import { contactMessageSchema, type ContactMessageInput } from "@grslearning/shared";
import { describe, expect, it, vi } from "vitest";
import type { EmailService } from "../../email/email.service";
import type { ContactRepository } from "../contact.repository";
import { ContactService } from "../contact.service";

const message: ContactMessageInput = {
  name: "Priya Nair",
  email: "priya@example.com",
  topic: "Certificates",
  message: "I can't find my certificate.",
};

function setup(supportEmail: string | null = "help@example.com") {
  const sendContactMessage = vi.fn().mockResolvedValue(undefined);
  const service = new ContactService(
    { findSupportEmail: vi.fn().mockResolvedValue(supportEmail) } as unknown as ContactRepository,
    { sendContactMessage } as unknown as EmailService,
  );
  return { service, sendContactMessage };
}

describe("ContactService", () => {
  it("sends to the support email from the admin settings", async () => {
    const { service, sendContactMessage } = setup();
    await expect(service.submit(message)).resolves.toEqual({ ok: true });
    expect(sendContactMessage).toHaveBeenCalledWith("help@example.com", message);
  });

  it("uses the company address when no settings are saved", async () => {
    const { service, sendContactMessage } = setup(null);
    await service.submit(message);
    expect(sendContactMessage).toHaveBeenCalledWith("support@grslearning.com", message);
  });

  it("drops messages that fill in the spam trap", async () => {
    const { service, sendContactMessage } = setup();
    await expect(service.submit({ ...message, trap: "x" })).resolves.toEqual({ ok: true });
    expect(sendContactMessage).not.toHaveBeenCalled();
  });

  it("reports a failure instead of claiming the message was sent", async () => {
    const { service, sendContactMessage } = setup();
    sendContactMessage.mockRejectedValue(new Error("queue down"));
    await expect(service.submit(message)).rejects.toThrow("queue down");
  });
});

describe("contactMessageSchema", () => {
  it("rejects a name with a line break, which could alter the email's headers", () => {
    expect(contactMessageSchema.safeParse({ ...message, name: "A\r\nBcc: x@y.com" }).success).toBe(false);
  });
});
