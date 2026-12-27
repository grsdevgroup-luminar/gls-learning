import { Controller, Get, Param, Query } from "@nestjs/common";
import { ApiTags } from "@nestjs/swagger";
import { courseListQuerySchema, type CourseListQuery } from "@grslearning/shared";
import { CurrentUser, Public, type RequestUser } from "../../common/decorators/decorators";
import { ZodQuery } from "../../common/utils/swagger";
import { CoursesService } from "./courses.service";
import { UsersService } from "../users/users.service";

@ApiTags("catalog")
@Controller()
export class CatalogController {
  constructor(
    private readonly courses: CoursesService,
    private readonly users: UsersService,
  ) {}

  @Public()
  @Get("courses")
  list(
    @ZodQuery(courseListQuerySchema) query: CourseListQuery,
    @CurrentUser() user?: RequestUser,
  ) {
    return this.courses.list(query, user);
  }

  @Get("me/recommendations")
  async recommendations(
    @CurrentUser() user: RequestUser,
    @Query("limit") limit?: string,
  ) {
    const preferences = await this.users.learningPreferences(user.id);
    return this.courses.recommendedFor(user.id, preferences.categories, preferences.keywords, Number(limit) || 8);
  }

  /** Admin-picked home page courses (Admin → Settings → Home page courses). */
  @Public()
  @Get("courses/home")
  home() {
    return this.courses.homeCourses();
  }

  @Public()
  @Get("courses/bestsellers")
  bestsellers() {
    return this.courses.bestsellers();
  }
  @Public()
  @Get("courses/:slug")
  bySlug(@Param("slug") slug: string, @CurrentUser() user?: RequestUser) {
    return this.courses.bySlug(slug, user);
  }

  @Get("me/courses/:courseId/learning")
  learning(
    @CurrentUser() user: RequestUser,
    @Param("courseId") courseId: string,
  ) {
    return this.courses.learning(user, courseId);
  }

  @Get("me/delivery-partner/courses/:courseId/preview")
  partnerPreview(@CurrentUser() user: RequestUser, @Param("courseId") courseId: string) {
    return this.courses.partnerPreview(user, courseId);
  }
}
