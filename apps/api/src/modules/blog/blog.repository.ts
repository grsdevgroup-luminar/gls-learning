import { Injectable } from "@nestjs/common";
import type { Prisma } from "@prisma/client";
import { PrismaService } from "../../prisma/prisma.service";

const SUMMARY_SELECT = {
  id: true,
  slug: true,
  title: true,
  summary: true,
  coverImage: true,
  publishedAt: true,
  updatedAt: true,
} satisfies Prisma.BlogPostSelect;

@Injectable()
export class BlogRepository {
  constructor(private readonly prisma: PrismaService) {}

  findPublishedPage(skip: number, take: number) {
    const where = { publishedAt: { not: null, lte: new Date() } } satisfies Prisma.BlogPostWhereInput;
    return Promise.all([
      this.prisma.blogPost.findMany({ where, orderBy: { publishedAt: "desc" }, skip, take, select: SUMMARY_SELECT }),
      this.prisma.blogPost.count({ where }),
    ]);
  }

  findPublishedBySlug(slug: string) {
    return this.prisma.blogPost.findFirst({ where: { slug, publishedAt: { not: null, lte: new Date() } } });
  }

  findAllForAdmin() {
    return this.prisma.blogPost.findMany({
      orderBy: [{ updatedAt: "desc" }],
      select: SUMMARY_SELECT,
    });
  }

  findById(id: string) {
    return this.prisma.blogPost.findUnique({ where: { id } });
  }

  slugExists(slug: string, exceptId?: string) {
    return this.prisma.blogPost
      .count({ where: { slug, ...(exceptId ? { id: { not: exceptId } } : {}) } })
      .then((n) => n > 0);
  }

  create(data: Prisma.BlogPostCreateInput) {
    return this.prisma.blogPost.create({ data });
  }

  update(id: string, data: Prisma.BlogPostUpdateInput) {
    return this.prisma.blogPost.update({ where: { id }, data });
  }

  delete(id: string) {
    return this.prisma.blogPost.delete({ where: { id } });
  }
}
