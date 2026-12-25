import { OrgApplicationLinks } from "./org-application-links";
import { forwardRef, Module } from "@nestjs/common";
import { AdminModule } from "../admin/admin.module";
import { OrganizationsController } from "./organizations.controller";
import { OrganizationsService } from "./organizations.service";
import { OrganizationsRepository } from "./organizations.repository";
import { OrgCertificateBrandingService } from "./org-certificate-branding.service";
import { StorageModule } from "../storage/storage.module";
import { CoursesModule } from "../courses/courses.module";

@Module({
  // forwardRef: AdminModule now also imports OrganizationsModule (to
  // delegate the platform-admin student-memberships/restore endpoints to
  // OrganizationsService) — this and AdminModule's matching forwardRef break
  // that cycle.
  imports: [forwardRef(() => AdminModule), StorageModule, CoursesModule],
  controllers: [OrganizationsController],
  providers: [OrganizationsService, OrganizationsRepository, OrgCertificateBrandingService, OrgApplicationLinks],
  exports: [OrganizationsService],
})
export class OrganizationsModule {}
