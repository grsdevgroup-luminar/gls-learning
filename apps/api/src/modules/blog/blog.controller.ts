import { Controller, Delete, Get, Param, Patch, Post } from "@nestjs/common";
import { ApiBearerAuth, ApiTags } from "@nestjs/swagger";
import {
  blogPostInputSchema,
  paginationQuerySchema,
  updateBlogPostSchema,
  type BlogPostInput,
  type PaginationQuery,
  type UpdateBlogPostInput,
} from "@grslearning/shared";
import { Public, Roles } from "../../common/decorators/decorators";
import { ZodBody, ZodQuery } from "../../common/utils/swagger";
import { BlogService } from "./blog.service";

@ApiTags("blog")
@Controller()
export class BlogController {
  constructor(private readonly blog: BlogService) {}

  @Public()
  @Get("blog")
  list(@ZodQuery(paginationQuerySchema) query: PaginationQuery) {
    return this.blog.listPublished(query);
  }

  @Public()
  @Get("blog/:slug")
  bySlug(@Param("slug") slug: string) {
    return this.blog.publishedBySlug(slug);
  }

  @ApiBearerAuth()
  @Roles("ADMIN")
  @Get("admin/blog")
  adminList() {
    return this.blog.adminList();
  }

  @ApiBearerAuth()
  @Roles("ADMIN")
  @Get("admin/blog/:id")
  adminGet(@Param("id") id: string) {
    return this.blog.adminGet(id);
  }

  @ApiBearerAuth()
  @Roles("ADMIN")
  @Post("admin/blog")
  create(@ZodBody(blogPostInputSchema) body: BlogPostInput) {
    return this.blog.create(body);
  }

  @ApiBearerAuth()
  @Roles("ADMIN")
  @Patch("admin/blog/:id")
  update(@Param("id") id: string, @ZodBody(updateBlogPostSchema) body: UpdateBlogPostInput) {
    return this.blog.update(id, body);
  }

  @ApiBearerAuth()
  @Roles("ADMIN")
  @Delete("admin/blog/:id")
  remove(@Param("id") id: string) {
    return this.blog.remove(id);
  }
}
