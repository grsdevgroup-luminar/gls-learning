import { Module } from "@nestjs/common";
import { CommerceModule } from "../commerce/commerce.module";
import { MediaModule } from "../media/media.module";
import { NotificationsModule } from "../notifications/notifications.module";
import { OrganizationsModule } from "../organizations/organizations.module";
import { OrgAutoRenewService } from "./org-auto-renew.service";
import { OrgBillingController } from "./org-billing.controller";
import { OrgBillingService } from "./org-billing.service";
import { OrgPlanOptionsService } from "./org-plan-options.service";

// OrgSubscriptionActivator (payment → plan time) is provided by CommerceModule
// so OrdersService.fulfill can reach it without a module cycle.
@Module({
  imports: [CommerceModule, MediaModule, NotificationsModule, OrganizationsModule],
  controllers: [OrgBillingController],
  providers: [OrgBillingService, OrgAutoRenewService, OrgPlanOptionsService],
  exports: [OrgBillingService, OrgAutoRenewService],
})
export class OrgBillingModule {}
