import { Module } from "@nestjs/common";
import { EnrollmentModule } from "../enrollment/enrollment.module";
import { AdminQuizReviewController, QuizController, QuizReviewController } from "./quiz.controller";
import { QuizService } from "./quiz.service";
import { QuizRepository } from "./quiz.repository";

@Module({
  imports: [EnrollmentModule],
  controllers: [QuizController, QuizReviewController, AdminQuizReviewController],
  providers: [QuizService, QuizRepository],
})
export class QuizModule {}
