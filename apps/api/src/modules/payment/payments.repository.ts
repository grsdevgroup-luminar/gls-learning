import { Injectable } from "@nestjs/common";
import { Prisma } from "@prisma/client";
import { PrismaService } from "../../prisma/prisma.service";

@Injectable()
export class PaymentsRepository {
  constructor(private readonly prisma: PrismaService) {}

  updateOrderProviderRef(
    orderId: string,
    providerRef: string,
    providerRedirectUrl?: string,
  ) {
    return this.prisma.order.update({
      where: { id: orderId },
      data: {
        providerRef,
        // Cache the gateway URL so a replayed startPayment (client retry with
        // the same Idempotency-Key) can short-circuit and return the original
        // session URL instead of opening a second session at the provider.
        ...(providerRedirectUrl !== undefined ? { providerRedirectUrl } : {}),
      },
    });
  }

  /** Dedupe on processedAt, not on receipt: an event whose handling threw
   *  must stay retryable when the provider redelivers it. */
  async isWebhookProcessed(provider: string, eventId: string): Promise<boolean> {
    const row = await this.prisma.webhookEvent.findUnique({
      where: { provider_eventId: { provider, eventId } },
      select: { processedAt: true },
    });
    return !!row?.processedAt;
  }

  markWebhookProcessed(provider: string, eventId: string) {
    const processedAt = new Date();
    return this.prisma.webhookEvent.upsert({
      where: { provider_eventId: { provider, eventId } },
      create: {
        provider,
        eventId,
        payload: {} as Prisma.InputJsonValue,
        processedAt,
      },
      update: { processedAt },
    });
  }
}
