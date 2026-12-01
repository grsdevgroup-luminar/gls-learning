import {
  Body,
  Controller,
  HttpCode,
  Param,
  Post,
  RawBodyRequest,
  Req,
} from "@nestjs/common";
import { ApiTags } from "@nestjs/swagger";
import type { Request } from "express";
import {
  CurrentUser,
  Public,
  type RequestUser,
} from "../../common/decorators/decorators";
import { PaymentsService } from "./payments.service";

@ApiTags("payments")
@Controller()
export class PaymentsController {
  constructor(private readonly payments: PaymentsService) {}

  @Public()
  @Post("webhooks/stripe")
  @HttpCode(200)
  async stripe(
    @Req() req: RawBodyRequest<Request>,
  ): Promise<{ received: true }> {
    await this.payments.handleStripeWebhook(
      req.rawBody as Buffer,
      req.headers["stripe-signature"] as string | undefined,
    );
    return { received: true };
  }

  @Public()
  @Post("webhooks/paypal")
  @HttpCode(200)
  async paypal(
    @Req() req: RawBodyRequest<Request>,
    @Body() body: unknown,
  ): Promise<{ received: true }> {
    await this.payments.handlePaypalWebhook(
      body,
      req.rawBody,
      req.headers as Record<string, string | undefined>,
    );
    return { received: true };
  }

  // SSLCommerz posts IPN as form-urlencoded, not JSON. Nest's default parsers
  // handle both — the gateway calls their validator API before trusting these
  // fields, so the shape is checked there.
  @Public()
  @Post("webhooks/sslcommerz")
  @HttpCode(200)
  async sslcommerz(@Body() body: unknown): Promise<{ received: true }> {
    await this.payments.handleSslcommerzWebhook(body);
    return { received: true };
  }

  /** Called by the checkout success page when the buyer returns from the
   *  provider, so a PayPal approval is captured without waiting on a webhook. */
  @Post("payments/settle/:orderId")
  @HttpCode(200)
  settle(
    @CurrentUser() user: RequestUser,
    @Param("orderId") orderId: string,
  ) {
    return this.payments.settlePendingOrder(user.id, orderId);
  }

  @Post("payments/dev/simulate/:orderId")
  @HttpCode(200)
  devSimulate(
    @CurrentUser() user: RequestUser,
    @Param("orderId") orderId: string,
  ) {
    return this.payments.devSimulate(user.id, orderId);
  }
}
