# Organization plan auto-renew: design

Status: approved 2027-01-02.

## Why
Owners have to pay again by hand every month or year. They want to pay once and have the plan renew itself, without opening a way to overcharge, double charge or abuse a saved card.

## Goals
- Opt-in automatic renewal, monthly or yearly, for card (Stripe) payments.
- One renewal date: `Organization.planPeriodEnd`. Upgrades, refunds and admin changes keep moving it as they do today.
- A failed charge never costs the organization more than today's behaviour: 7-day grace, then Free.

## Non-goals
- PayPal and SSLCommerz auto-renew (they stay manual).
- Proration, invoices/GST documents, a card management page.

## Must never happen
- Two charges for one period.
- A charge above the amount the cardholder agreed to, or for a different plan or interval.
- A charge after the cardholder turned it off or left the team.
- Card details reaching our server, logs or API responses.

## Approaches
1. **Save the card at Stripe, charge from our own scheduled job. Chosen.** One renewal date, and renewals reuse the order, amount check, activation and refund code. We build the retries.
2. Stripe Subscriptions. Stripe does the retries but keeps a second renewal date that can drift after upgrades, refunds or admin changes.
3. Also PayPal and SSLCommerz. A separate saved-payment integration each; deferred.

## How it works
- **Turn on:** an unticked "Renew automatically" box at card checkout, showing the amount and frequency. Stripe Checkout saves the card for off-session use. Auto-renew starts only once that payment is confirmed and applied.
- **Consent record:** organization, cardholder, plan, interval, maximum amount, Stripe customer and payment method IDs. One per organization.
- **Turn off:** any team user, one click. The saved card is removed at Stripe.
- **Reminder:** about 7 days before the charge, with amount and date.
- **Charge:** within about an hour of the period ending, and never sooner than a day after the reminder. Up to 2 retries (3 and 5 days later), inside the grace period. If the bank wants the cardholder's approval, we email a link to Billing to pay by hand.
- **Price changes:** lower price, charge the lower price. Higher price, pause and ask the cardholder to accept it by renewing.
- **Stops when:** the plan or interval changes, the organization is suspended, a payment is refunded or disputed, or the cardholder leaves the team.
- **Admin switch:** a platform setting stops all automatic charges.
- **Audit:** every on, off, charge and failure.

## Security decisions
- The server sets every amount from the database; the client's figure is only a stale-price guard.
- A database unique constraint allows one renewal order per organization and period. Every attempt uses a provider idempotency key.
- An unknown result (timeout) is never treated as a failure: it is looked up at Stripe before anything else is charged.
- Money is applied only through the existing amount-checked path, from the charge response or the signed webhook, whichever comes first.
- Endpoints need an organization team membership and are rate limited.

## Left to the builder
Names, wording, and where the switch sits in Admin → Settings.
