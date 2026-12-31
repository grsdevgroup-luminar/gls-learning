import { z } from "zod";

/** Shown as-is in the contact form and in the email to the support inbox. */
export const CONTACT_TOPICS = [
  "Courses and training",
  "Training for my organisation",
  "Certificates",
  "Payments and refunds",
  "Careers",
  "Something else",
] as const;
export type ContactTopic = (typeof CONTACT_TOPICS)[number];

export const MAX_CONTACT_MESSAGE_LENGTH = 3000;

/** One line only: the name and topic end up in the email's subject. */
const singleLine = /^[^\r\n]*$/;

export const contactMessageSchema = z.object({
  name: z.string().trim().min(2, "Enter your name").max(100, "Name cannot exceed 100 characters").regex(singleLine, "Enter your name on one line"),
  email: z.string().trim().min(1, "Enter your email address").max(254).email("Enter a valid email address"),
  phone: z
    .string()
    .trim()
    .max(30, "Phone number cannot exceed 30 characters")
    .regex(/^[0-9+()\-. ]*$/, "Enter a valid phone number")
    .optional(),
  topic: z.enum(CONTACT_TOPICS, { errorMap: () => ({ message: "Choose a topic" }) }),
  message: z
    .string()
    .trim()
    .min(10, "Tell us a little more (at least 10 characters)")
    .max(MAX_CONTACT_MESSAGE_LENGTH, `Message cannot exceed ${MAX_CONTACT_MESSAGE_LENGTH} characters`),
  /** Spam trap: hidden from people, so only bots fill it in. */
  trap: z.string().max(500).optional(),
});
export type ContactMessageInput = z.infer<typeof contactMessageSchema>;
