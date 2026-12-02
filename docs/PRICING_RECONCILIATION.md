# Pricing and refund reconciliation

The `20261202190000_record_discounted_order_item_prices` migration adds per-course
discounted value, original store-credit allocation, restored credit, and an
order refund version. Deploy it before the updated API. It leaves historical
money and payout balances unchanged.

## Current rules

- Checkout records each item's regional price, its price after coupon or
  campaign discount, and the original store-credit share. The item net prices
  sum to `subtotalCents - discountCents`; their credit shares sum to
  `creditAppliedCents`; the remaining cash shares sum to `totalCents`.
- Course revenue and instructor earnings accrue the price after discount,
  including store credit as payment for the course.
- Refund requests name the cash amount per course. A full course refund also
  restores that course's original store credit once, reverses its entire net
  revenue and earnings, and removes enrollment. Partial cash refunds preserve
  access. Order cash refunds never exceed the gateway charge.
- Old discounted or credit-paid multi-course orders without a recorded split
  are blocked from automatic refunds. An administrator must reconcile their
  allocations from the original transaction before issuing credit.

## Historical audit before payouts

Previous fulfillment credited course and instructor balances at the price
before discount. Applying the migration does **not** correct those old
balances or payments already sent. Review historical paid orders with a
discount, their refunds, and any instructor payouts before adjusting balances.
This read-only query identifies orders needing review:

```sql
SELECT o."id", o."paidAt", o."subtotalCents", o."discountCents",
       o."creditAppliedCents", o."totalCents", o."refundedCents",
       o."currency", COUNT(i."id") AS item_count
FROM "Order" o
JOIN "OrderItem" i ON i."orderId" = o."id"
WHERE o."status" IN ('PAID', 'PARTIALLY_REFUNDED', 'REFUNDED')
  AND o."discountCents" > 0
  AND i."netPriceCents" IS NULL
GROUP BY o."id"
ORDER BY o."paidAt";
```

For each row, compare the original checkout, coupon or campaign scope,
refunds, and payouts. A single-course order has an unambiguous discount.
For a multi-course order, do not infer the split from today's coupon settings:
the coupon may have changed since purchase. Record any approved correction
as an auditable adjustment; do not rerun fulfillment or blindly rewrite
earnings counters.

Also review older orders that used store credit and were already refunded.
The new refund flow restores the original credit, but it cannot retroactively
identify credit that an earlier refund did not restore:

```sql
SELECT o."id", o."creditAppliedCents", o."totalCents", o."refundedCents",
       o."status", o."currency"
FROM "Order" o
WHERE o."creditAppliedCents" > 0
  AND o."refundedCents" > 0
  AND EXISTS (
    SELECT 1 FROM "OrderItem" i
    WHERE i."orderId" = o."id" AND i."netPriceCents" IS NULL
  )
ORDER BY o."paidAt";
```
