import { describe, expect, it, vi } from "vitest";
import { blogPostInputSchema, slugifyBlogTitle } from "@grslearning/shared";
import { BlogService } from "../blog.service";
import type { BlogRepository } from "../blog.repository";

const row = (over: Record<string, unknown> = {}) => ({
  id: "p1",
  slug: "hello-world",
  title: "Hello world",
  summary: "",
  content: "Text",
  coverImage: null,
  publishedAt: null as Date | null,
  createdAt: new Date("2026-12-01"),
  updatedAt: new Date("2026-12-01"),
  ...over,
});

function makeService(existing = row(), takenSlugs: string[] = []) {
  const repo = {
    slugExists: vi.fn((slug: string) => Promise.resolve(takenSlugs.includes(slug))),
    create: vi.fn((data) => Promise.resolve(row({ ...data }))),
    findById: vi.fn().mockResolvedValue(existing),
    update: vi.fn((_id, data) => Promise.resolve(row({ ...existing, ...Object.fromEntries(Object.entries(data).filter(([, v]) => v !== undefined)) }))),
  };
  return { service: new BlogService(repo as unknown as BlogRepository), repo };
}

describe("BlogService", () => {
  it("creates a draft with a unique address", async () => {
    const { service, repo } = makeService(undefined, ["hello-world"]);
    await service.create(blogPostInputSchema.parse({ title: "Hello world!", content: "Hi" }));
    expect(repo.create).toHaveBeenCalledWith(expect.objectContaining({ slug: "hello-world-2", publishedAt: null }));
  });

  it("keeps the first publish date and address once published", async () => {
    const publishedAt = new Date("2026-12-10");
    const { service, repo } = makeService(row({ publishedAt }));
    await service.update("p1", { title: "A new title", published: true });
    expect(repo.update).toHaveBeenCalledWith("p1", expect.objectContaining({ slug: undefined, publishedAt }));
  });

  it("moves a post back to drafts when unpublished", async () => {
    const { service, repo } = makeService(row({ publishedAt: new Date() }));
    await service.update("p1", { published: false });
    expect(repo.update).toHaveBeenCalledWith("p1", expect.objectContaining({ publishedAt: null }));
  });
});

describe("blog contracts", () => {
  it("slugifies titles", () => {
    expect(slugifyBlogTitle("ISO 9001:2026 — What's new?")).toBe("iso-9001-2026-what-s-new");
    expect(slugifyBlogTitle("!!!")).toBe("post");
  });

  it("accepts only image data URLs or https covers", () => {
    const base = { title: "Title", content: "x" };
    expect(blogPostInputSchema.safeParse({ ...base, coverImage: "data:image/jpeg;base64,AAAA" }).success).toBe(true);
    expect(blogPostInputSchema.safeParse({ ...base, coverImage: "javascript:alert(1)" }).success).toBe(false);
  });
});
