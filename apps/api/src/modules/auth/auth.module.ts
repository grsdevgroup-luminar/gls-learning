import { Module } from "@nestjs/common";
import { JwtModule } from "@nestjs/jwt";
import { PassportModule } from "@nestjs/passport";
import { UsersModule } from "../users/users.module";
import { StorageModule } from "../storage/storage.module";
import { EnrollmentModule } from "../enrollment/enrollment.module";
import { InstructorModule } from "../instructor/instructor.module";
import { DeliveryPartnerModule } from "../delivery-partner/delivery-partner.module";
import { AuthController } from "./auth.controller";
import { AuthService } from "./auth.service";
import { JwtStrategy } from "./jwt.strategy";
import { TokenService } from "./token.service";
import { OtpService } from "./otp.service";
import { AuthRepository } from "./auth.repository";
import { AvatarFilePipe } from "./pipes/avatar-file.pipe";
import { EnvAdminBootstrap } from "./env-admin.bootstrap";
import { OrgApplicationLinks } from "../organizations/org-application-links";

@Module({
  imports: [
    UsersModule,
    PassportModule,
    JwtModule.register({}),
    StorageModule,
    InstructorModule,
    DeliveryPartnerModule,
    EnrollmentModule,
  ],
  controllers: [AuthController],
  providers: [
    AuthService,
    TokenService,
    OtpService,
    JwtStrategy,
    AuthRepository,
    AvatarFilePipe,
    EnvAdminBootstrap,
    OrgApplicationLinks,
  ],
  exports: [AuthService, TokenService],
})
export class AuthModule {}
