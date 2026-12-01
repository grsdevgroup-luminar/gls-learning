# AUD base-currency cutover

The platform base currency moved from USD to AUD.

## What changed

- **Every order is charged in AUD** on every gateway (Stripe, PayPal, SSLCommerz).
  The local-currency figure is a display estimate only.
- **Prices keep the same numbers.** `Course.basePriceCents`, `originalPriceCents`,
  and fixed coupon values are now read as AUD. A $59.99 course is A$59.99.
- **Pricing country is resolved on the server** (`PricingService.resolveContext`,
  `GET /pricing/context`). It uses the signed-in user's profile country first,
  then GeoIP for guests and users without a country, then `AU`. The client never
  supplies it. The profile country locks once set, and only admins can change it.
- **Regional (PPP) discounts apply only to countries with a `Region` row.** All
  other countries pay the full AUD price (multiplier 1).
- **Local estimates.** Each visitor also sees an estimate in their own currency.
  It comes from the `FxRate` table (AUD to X, every currency the daily feed
  returns) and is hidden when the rate is more than 72h old.
  - Card: `A$59.99`, then `≈ kr 268 DKK · charged in AUD`
  - Checkout: `Total A$59.99 AUD`, then `≈ kr 268.40 DKK (1 AUD = 4.4733 DKK, rate of 1 Dec 2026). Your bank sets the final conversion rate.`
  - Pay button: `Pay A$59.99 AUD`
- **Past paid orders stay USD records** (`Order.currency = 'USD'`). Code converts
  any legacy USD amount, such as a refund of an old order, at the fixed
  `LEGACY_USD_TO_AUD = 1.511942` (`packages/shared/src/money.ts`).

## What the migration does

`apps/api/prisma/migrations/20261201000000_aud_base_currency` runs as one
transaction, so it either applies fully or not at all. It converts at 1.511942:

1. Creates the `FxRate` table.
2. Rebases `Region.fxRate` to AUD as the base (old rate / 1.511942) and clears
   `fxUpdatedAt`. It ensures the `AU` region exists with AUD, fxRate 1 and
   multiplier 1.
3. Store credit: writes one ledger row per user that closes the USD balance and
   one that grants the AUD equivalent (`ADJUST_MANUAL`, with a comment).
4. Converts these columns: instructor `earningsCents`; delivery-partner
   total/pending/paid earnings; referral commission and reversed amounts; all
   `Payout` amount and fee columns, whatever their status (available balance =
   earned − paid, so both sides move together); `StudentProfile.totalSpentCents`;
   and `Course.revenueCents`.
5. Marks every `PENDING` USD order `FAILED`. If a real payment still arrives
   late, it fulfils through the FAILED → PAID claim.
6. Sets `Order.currency` to default to `'AUD'`.
7. Adds the unique partial index `Payout_one_open_per_payee`, which allows one
   REQUESTED or APPROVED payout per payee.

## Runbook

1. **Before deploying**
   - Settle or reject duplicate open payouts. If any payee has more than one
     REQUESTED/APPROVED payout, the migration aborts and names the payees.
   - Payment accounts:
     - **Stripe**: the account must accept and settle AUD charges. Connect payout
       transfers need an AUD balance, so check the settlement currency.
     - **PayPal**: the account must accept AUD. Check that it is not set to
       "ask before accepting" for AUD.
     - **SSLCommerz**: verify an AUD payment end to end in sandbox before going
       live. If the store can't take AUD, disable the gateway.
2. **Env**
   - Leave `FX_RATES_URL` unset (the default is `https://open.er-api.com/v6/latest/AUD`)
     or point it at an **AUD-based** feed. A USD-based feed gives wrong estimates.
   - Set `ALLOW_DEV_SIMULATE=true` only in local/dev, never in production.
3. **Migrate**: `pnpm --filter @grslearning/api exec prisma migrate deploy`.
   Never use `migrate dev`, because the database is remote. If the migration
   fails, nothing is applied. Fix the cause, run
   `prisma migrate resolve --rolled-back 20261201000000_aud_base_currency`, and
   deploy again.
4. **Deploy the API and web.** The FX job runs on boot and fills `FxRate`.
   Until it does, visitors see no local estimate, but AUD prices are still
   correct.
5. **Smoke test**
   - The AU, a PPP country, and an unlisted country (e.g. DK) each show the
     correct AUD price and estimate.
   - A test checkout charges AUD.
   - Store credit balances appear in A$.
   - Payout balances look about 1.51× the old figures.
6. **Rerunning the seed is safe.** Regions, tiers and overrides are create-only,
   so a reseed never overwrites live rates.
