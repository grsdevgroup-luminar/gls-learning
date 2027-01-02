# Organization Auto-Renew Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Opt-in automatic monthly/yearly renewal of organization plans by saved card.

**Architecture:** Stripe Checkout saves the card during a normal plan payment; `OrgAutoRenewal` records what the cardholder agreed to. An hourly job reminds, then charges one `Order` per period through one Stripe PaymentIntent, and fulfils it through the existing `OrdersService.fulfill` funnel.

**Tech Stack:** NestJS, Prisma/Postgres, stripe 17.7, Next.js, vitest.

**Spec:** `docs/superpowers/specs/2027-01-02-org-auto-renew-design.md`

## Global Constraints
- Stripe only. No new dependencies.
- `apps/api/.env` points at a remote database: never run migrate/seed commands; write the migration by hand.
- No network calls inside a database transaction. Lock order: organization, then order.
- Reminder from 7 days before the period end; never charge sooner than a day after the reminder.
- Attempts at 0, 3 and 5 days after the period end; never after the 7-day grace.
- Card and customer IDs never appear in API responses.

## Review Focus
- The charge times out: look the payment up, never create a second one.
- The owner pays by hand between two attempts: no automatic charge on top.
- Two job runs overlap: one charge.
- A webhook is redelivered after auto-renew was turned off: it stays off.
- The plan changes and later changes back: the old consent doesn't come back.

---

### Task 1: Data model and contract
**Files:** `apps/api/prisma/schema.prisma`, `apps/api/prisma/migrations/20270102120000_org_auto_renew/migration.sql`, `packages/shared/src/contracts/{billing,admin}.ts`

**Produces:** model `OrgAutoRenewal { id, orgId @unique, userId, planId, interval, maxCents, stripeCustomerId, stripePaymentMethodId, cardLabel, consentAt, remindedFor?, stopReason? }`; `Order.autoRenewRequested Boolean`, `Order.renewalFor DateTime?`, `Order.renewalAttempts Int`, unique `(orgId, renewalFor)`; `PlatformSettings.orgAutoRenewEnabled Boolean default true`; `OrgBillingCheckoutInput.autoRenew?: boolean`; `OrgBillingDto.autoRenewAvailable: boolean` and `autoRenew: OrgAutoRenewDto | null`.

- [ ] Write schema, SQL and contract. Run `prisma validate`, `prisma generate`; apply every migration to a throwaway Postgres and check the unique constraint rejects a second renewal for one period.

### Task 2: Stripe gateway and PaymentsService
**Files:** `payment/interfaces/payment-gateway.interface.ts`, `payment/gateways/stripe/stripe.gateway.ts`, `payment/payments.service.ts`; test `payment/__tests__/renewal-payments.test.ts`

**Produces:** gateway `savedCard(paymentId)`, `createRenewalPayment(order, card, attempt)`, `confirmRenewalPayment(ref, card)`, `lookupRenewalPayment(ref)`, `removeSavedCard(id)`; `PaymentsService.chargeRenewal(order, card)`, `checkRenewal(order)`, `removeSavedCard(id)`.

- [ ] Tests first: checkout saves the card only when asked; a timeout is looked up and returns PAID; an existing reference is reused; a wrong amount is not fulfilled; approval-needed is final; `payment_intent.succeeded` maps only renewal payments; cancelling a pending renewal reports PAID when the charge won.
- [ ] Implement, run, pass.

### Task 3: Consent
**Files:** create `billing/org-auto-renew.ts` (`autoRenewStopReason(consent, org, cardholderActive)`); modify `billing/org-subscription.activator.ts` (`startAutoRenew(order, card): Promise<string[]>` = cards to remove; stop on reverse/flag; renewals aren't stale by age), `commerce/orders.service.ts`, `billing/org-billing.service.ts` (checkout flag, billing DTO); test `billing/__tests__/org-auto-renew.test.ts`

- [ ] Tests first: every stop reason; the flag is used once; a refused consent returns the new card for removal; checkout refuses auto-renew off Stripe or with the switch off.
- [ ] Implement, run, pass.

### Task 4: Hourly run and turning off
**Files:** create `billing/org-auto-renew.service.ts` (`run(now): Promise<{ checked: number; charged: number; failed: number }>`, `turnOff(user, idOrSlug)`); modify controller, module, `org-billing.service.ts` (`sweep` skips organizations that renew themselves), `jobs/maintenance.processor.ts`, email registry.

- [ ] Tests first: remind then charge; no charge without a reminder; waits between attempts; stops after the third; unknown result doesn't charge again; switch off means no charge; non-members can't turn it off; handled organizations get no "ends soon" notice.
- [ ] Implement, run, pass.

### Task 5: Screens and guide
**Files:** org billing page, admin settings page, `apps/web/lib/api/endpoints.ts`, `docs/ORG_SUBSCRIPTION_PLANS.md`, `org-portal-banners.tsx` if its text becomes wrong.

- [ ] Implement; typecheck and lint both apps; full API test run; end-to-end run of the service against a throwaway Postgres with a fake Stripe.
