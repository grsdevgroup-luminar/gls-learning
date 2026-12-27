import { z } from "zod";

/** Cover images are stored as resized data: URLs (like course thumbnails), or an https URL. */
const coverImageSchema = z
  .string()
  .max(400_000, "The cover image is too large")
  .regex(/^(data:image\/(png|jpe?g|webp);base64,|https:\/\/)/, "Upload a PNG, JPG or WebP image");

export const blogPostInputSchema = z.object({
  title: z.string().trim().min(3, "Title must be at least 3 characters").max(160),
  summary: z.string().trim().max(400).default(""),
  /** Plain text; blank lines separate paragraphs. */
  content: z.string().trim().min(1, "Write the post text").max(60_000),
  coverImage: coverImageSchema.nullable().optional(),
  published: z.boolean().default(false),
});
export type BlogPostInput = z.infer<typeof blogPostInputSchema>;

export const updateBlogPostSchema = blogPostInputSchema.partial();
export type UpdateBlogPostInput = z.infer<typeof updateBlogPostSchema>;

/** A post in lists (public /blog and Admin → Blog). */
export interface BlogPostSummaryDto {
  id: string;
  slug: string;
  title: string;
  summary: string;
  coverImage: string | null;
  /** null = draft (admin lists only). */
  publishedAt: string | null;
  updatedAt: string;
}

export interface BlogPostDto extends BlogPostSummaryDto {
  content: string;
}

/** "My first post!" → "my-first-post". */
export function slugifyBlogTitle(title: string): string {
  return (
    title
      .normalize("NFKD")
      .replace(/[\u0300-\u036f]/g, "")
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-+|-+$/g, "")
      .slice(0, 80)
      .replace(/-+$/, "") || "post"
  );
}
