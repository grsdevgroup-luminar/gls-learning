import { Injectable, NotFoundException } from "@nestjs/common";
import type { BlogPost } from "@prisma/client";
import {
  slugifyBlogTitle,
  type BlogPostDto,
  type BlogPostInput,
  type BlogPostSummaryDto,
  type Paginated,
  type PaginationQuery,
  type UpdateBlogPostInput,
} from "@grslearning/shared";
import { BlogRepository } from "./blog.repository";

type SummaryRow = Pick<BlogPost, "id" | "slug" | "title" | "summary" | "coverImage" | "publishedAt" | "updatedAt">;

function toSummary(row: SummaryRow): BlogPostSummaryDto {
  return {
    id: row.id,
    slug: row.slug,
    title: row.title,
    summary: row.summary,
    coverImage: row.coverImage,
    publishedAt: row.publishedAt?.toISOString() ?? null,
    updatedAt: row.updatedAt.toISOString(),
  };
}

function toDto(row: BlogPost): BlogPostDto {
  return { ...toSummary(row), content: row.content };
}

@Injectable()
export class BlogService {
  constructor(private readonly repo: BlogRepository) {}

  // ── public ──────────────────────────────────────────────────────────────
  async listPublished(query: PaginationQuery): Promise<Paginated<BlogPostSummaryDto>> {
    const [rows, total] = await this.repo.findPublishedPage((query.page - 1) * query.pageSize, query.pageSize);
    return {
      items: rows.map(toSummary),
      page: query.page,
      pageSize: query.pageSize,
      total,
      totalPages: Math.max(1, Math.ceil(total / query.pageSize)),
    };
  }

  async publishedBySlug(slug: string): Promise<BlogPostDto> {
    const row = await this.repo.findPublishedBySlug(slug);
    if (!row) throw new NotFoundException("Post not found");
    return toDto(row);
  }

  // ── admin ───────────────────────────────────────────────────────────────
  async adminList(): Promise<BlogPostSummaryDto[]> {
    return (await this.repo.findAllForAdmin()).map(toSummary);
  }

  async adminGet(id: string): Promise<BlogPostDto> {
    const row = await this.repo.findById(id);
    if (!row) throw new NotFoundException("Post not found");
    return toDto(row);
  }

  async create(input: BlogPostInput): Promise<BlogPostDto> {
    const row = await this.repo.create({
      slug: await this.uniqueSlug(input.title),
      title: input.title,
      summary: input.summary,
      content: input.content,
      coverImage: input.coverImage ?? null,
      publishedAt: input.published ? new Date() : null,
    });
    return toDto(row);
  }

  async update(id: string, input: UpdateBlogPostInput): Promise<BlogPostDto> {
    const existing = await this.repo.findById(id);
    if (!existing) throw new NotFoundException("Post not found");
    // The address stays fixed once published, so shared links keep working;
    // drafts follow their title.
    const slug =
      input.title !== undefined && !existing.publishedAt
        ? await this.uniqueSlug(input.title, id)
        : undefined;
    const publishedAt =
      input.published === undefined
        ? undefined
        : input.published
          ? (existing.publishedAt ?? new Date())
          : null;
    const row = await this.repo.update(id, {
      slug,
      title: input.title,
      summary: input.summary,
      content: input.content,
      coverImage: input.coverImage,
      publishedAt,
    });
    return toDto(row);
  }

  async remove(id: string): Promise<{ ok: true }> {
    if (!(await this.repo.findById(id))) throw new NotFoundException("Post not found");
    await this.repo.delete(id);
    return { ok: true };
  }

  private async uniqueSlug(title: string, exceptId?: string): Promise<string> {
    const base = slugifyBlogTitle(title);
    for (let n = 1; ; n++) {
      const slug = n === 1 ? base : `${base}-${n}`;
      if (!(await this.repo.slugExists(slug, exceptId))) return slug;
    }
  }
}
