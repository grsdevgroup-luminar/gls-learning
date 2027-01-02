import { Controller, Delete, Get, Headers, Param, Post, Put, UseGuards } from "@nestjs/common";
import { ApiBearerAuth, ApiTags } from "@nestjs/swagger";
import { Throttle } from "@nestjs/throttler";
import {
  AssignOrgPlanSchema,
  OrgBillingCheckoutSchema,
  DeclineCustomPlanRequestSchema,
  UpsertOrgPlanOptionSchema,
  type DeclineCustomPlanRequestInput,
  type UpsertOrgPlanOptionInput,
  RefundOrgSubscriptionSchema,
  RequestCustomPlanSchema,
  UpsertOrgPlanSchema,
  type AssignOrgPlanInput,
  type OrgBillingCheckoutInput,
  type RefundOrgSubscriptionInput,
  type RequestCustomPlanInput,
  type UpsertOrgPlanInput,
} from "@grslearning/shared";
import { CurrentUser, Roles, type RequestUser } from "../../common/decorators/decorators";
import { JsonBodyGuard } from "../../common/guards/json-body.guard";
import { ZodBody } from "../../common/utils/swagger";
import { OrganizationsService } from "../organizations/organizations.service";
import { OrgAutoRenewService } from "./org-auto-renew.service";
import { OrgBillingService } from "./org-billing.service";
import { OrgPlanOptionsService } from "./org-plan-options.service";

@ApiTags("org-billing")
@ApiBearerAuth()
@Controller()
export class OrgBillingController {
  constructor(
    private readonly billing: OrgBillingService,
    private readonly orgs: OrganizationsService,
    private readonly options: OrgPlanOptionsService,
    private readonly autoRenew: OrgAutoRenewService,
  ) {}

  // ── custom plan options (platform admin) ────────────────────────────────
  @Roles("ADMIN")
  @Get("admin/org-plan-options")
  listOptions() {
    return this.options.adminList();
  }

  @Roles("ADMIN")
  @UseGuards(JsonBodyGuard)
  @Post("admin/org-plan-options")
  createOption(@CurrentUser() user: RequestUser, @ZodBody(UpsertOrgPlanOptionSchema) body: UpsertOrgPlanOptionInput) {
    return this.options.create(user.id, body);
  }

  @Roles("ADMIN")
  @UseGuards(JsonBodyGuard)
  @Put("admin/org-plan-options/:id")
  updateOption(
    @CurrentUser() user: RequestUser,
    @Param("id") id: string,
    @ZodBody(UpsertOrgPlanOptionSchema) body: UpsertOrgPlanOptionInput,
  ) {
    return this.options.update(user.id, id, body);
  }

  @Roles("ADMIN")
  @Delete("admin/org-plan-options/:id")
  deleteOption(@CurrentUser() user: RequestUser, @Param("id") id: string) {
    return this.options.remove(user.id, id);
  }

  // ── platform admin ──────────────────────────────────────────────────────
  @Roles("ADMIN")
  @Get("admin/org-plans")
  listPlans() {
    return this.billing.listPlans();
  }

  @Roles("ADMIN")
  @UseGuards(JsonBodyGuard)
  @Post("admin/org-plans")
  createPlan(@CurrentUser() user: RequestUser, @ZodBody(UpsertOrgPlanSchema) body: UpsertOrgPlanInput) {
    return this.billing.createPlan(user.id, body);
  }

  @Roles("ADMIN")
  @UseGuards(JsonBodyGuard)
  @Put("admin/org-plans/:id")
  updatePlan(
    @CurrentUser() user: RequestUser,
    @Param("id") id: string,
    @ZodBody(UpsertOrgPlanSchema) body: UpsertOrgPlanInput,
  ) {
    return this.billing.updatePlan(user.id, id, body);
  }

  @Roles("ADMIN")
  @Delete("admin/org-plans/:id")
  deletePlan(@CurrentUser() user: RequestUser, @Param("id") id: string) {
    return this.billing.deletePlan(user.id, id);
  }

  @Roles("ADMIN")
  @UseGuards(JsonBodyGuard)
  @Put("admin/organizations/:id/plan")
  async assignPlan(
    @CurrentUser() user: RequestUser,
    @Param("id") id: string,
    @ZodBody(AssignOrgPlanSchema) body: AssignOrgPlanInput,
  ) {
    await this.billing.assignPlan(user.id, id, body);
    return this.orgs.get(user, id);
  }

  @Roles("ADMIN")
  @UseGuards(JsonBodyGuard)
  @Post("admin/organizations/:id/custom-plan-request/decline")
  declineCustomPlanRequest(
    @CurrentUser() user: RequestUser,
    @Param("id") id: string,
    @ZodBody(DeclineCustomPlanRequestSchema) body: DeclineCustomPlanRequestInput,
  ) {
    return this.billing.declineCustomPlanRequest(user.id, id, body);
  }

  @Roles("ADMIN")
  @UseGuards(JsonBodyGuard)
  @Post("admin/org-billing/orders/:orderId/refund")
  refund(
    @CurrentUser() user: RequestUser,
    @Param("orderId") orderId: string,
    @ZodBody(RefundOrgSubscriptionSchema) body: RefundOrgSubscriptionInput,
  ) {
    return this.billing.refundOrder(user.id, orderId, body.reason);
  }

  // ── org owner ───────────────────────────────────────────────────────────
  @Roles("ORG_ADMIN", "ADMIN")
  @Get("organizations/:id/billing")
  get(@CurrentUser() user: RequestUser, @Param("id") id: string) {
    return this.billing.billing(user, id);
  }

  @Roles("ORG_ADMIN")
  @Throttle({ default: { limit: 5, ttl: 60_000 } })
  @UseGuards(JsonBodyGuard)
  @Post("organizations/:id/billing/custom-plan-request")
  requestCustomPlan(
    @CurrentUser() user: RequestUser,
    @Param("id") id: string,
    @ZodBody(RequestCustomPlanSchema) body: RequestCustomPlanInput,
  ) {
    return this.billing.requestCustomPlan(user, id, body);
  }

  @Roles("ORG_ADMIN")
  @Throttle({ default: { limit: 5, ttl: 60_000 } })
  @Post("organizations/:id/billing/custom-plan-request/cancel")
  cancelCustomPlanRequest(@CurrentUser() user: RequestUser, @Param("id") id: string) {
    return this.billing.cancelCustomPlanRequest(user, id);
  }

  @Roles("ORG_ADMIN")
  @Throttle({ default: { limit: 5, ttl: 60_000 } })
  @UseGuards(JsonBodyGuard)
  @Post("organizations/:id/billing/checkout")
  checkout(
    @CurrentUser() user: RequestUser,
    @Param("id") id: string,
    @ZodBody(OrgBillingCheckoutSchema) body: OrgBillingCheckoutInput,
    @Headers("idempotency-key") idempotencyKey?: string,
  ) {
    return this.billing.checkout(user, id, body, idempotencyKey);
  }

  /** Turning it on happens only at checkout, by paying with the box ticked. */
  @Roles("ORG_ADMIN")
  @Throttle({ default: { limit: 5, ttl: 60_000 } })
  @UseGuards(JsonBodyGuard)
  @Post("organizations/:id/billing/auto-renew/off")
  turnOffAutoRenew(@CurrentUser() user: RequestUser, @Param("id") id: string) {
    return this.autoRenew.turnOff(user, id);
  }
}
