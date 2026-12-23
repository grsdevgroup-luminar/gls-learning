# Organization subscription plans: how it works and what Bunny costs

This document covers the plan model, the payment and limit flows that run in the background, and a worked Bunny.net cost example: 100 learners, 200 GB of courses, and learners watching on every day of the month.

---

## 1. The model in one page

- **Every organization is always on exactly one plan.** `Organization.planId` is required.
- **Free** is the fallback plan. Every new org starts on it, and paid plans fall back to it.
- **Standard and Premium** are public paid plans.
- **Custom plans** are visible to and buyable by one org only (`OrgPlan.orgId`).
- **Existing orgs** each got a private custom plan named "*Org name* (custom)" in the migration. It copies their old seat, course and minute limits, with video GB and upload limits left unlimited as before. It costs $0, so it can't be bought; an admin assigns or edits it.
- **Prices:** monthly price plus an optional yearly price, in AUD cents. There is no regional pricing.
- **Limits per plan:**

| Limit | Meaning | Unlimited allowed? |
|---|---|---|
| Seats | Learners (MEMBER) at once, counting pending invites | no |
| Courses | Org-authored courses, including drafts; revision copies don't count | no |
| Video minutes | Total minutes across the org's own courses | no |
| Team users | STAFF users, counting pending invites | no |
| Storage GB | Bunny storage of the org's own videos | yes (empty) |
| Streaming GB per month | Estimated delivery of the org's own videos per calendar month (UTC) | yes |
| Upload minutes per month | Minutes of video uploaded per month. This caps Bunny premium-encoding spend, and re-uploads count | yes |
| Custom certificates | Org-branded certificates | on/off |

- **Course authoring** is on whenever the course limit is above 0.
- **Prepaid only.** An owner pays for 1 month or 1 year up front, and nothing renews automatically. Reminders are sent, then a **7-day grace period** keeps the limits, then the org moves to **Free**.
- **Downgrading never deletes anything.** Existing learners, courses, videos and certificates stay; only new additions beyond the limits are blocked.
- **Customers see plain numbers, never "Bunny".**

### Default plans (all editable in Admin → Plans)

| Plan | Price (AUD) | Seats | Courses | Video min | Team | Storage | Streaming/mo | Uploads/mo | Certificates |
|---|---|---|---|---|---|---|---|---|---|
| Free | $0 | 15 | 3 | 60 | 5 | 3 GB | 20 GB | 60 min | no |
| Standard | $99 mo / $990 yr | 50 | 15 | 1,200 | 5 | 50 GB | 300 GB | 300 min | yes |
| Premium | $249 mo / $2,490 yr | 200 | 50 | 6,000 | 5 | 250 GB | 1,000 GB | 1,000 min | yes |

---

## 2. Where things live

| Piece | Location |
|---|---|
| Plan math (limits copy, periods, carry-over, lock) | `apps/api/src/modules/billing/org-plan.ts` |
| Usage queries (storage, uploads, streaming) | `apps/api/src/modules/billing/org-usage.ts` |
| Admin plans, assign, refund, billing page, checkout, expiry sweep, streaming sync | `apps/api/src/modules/billing/org-billing.service.ts`, `org-billing.controller.ts` |
| Payment → plan time | `apps/api/src/modules/billing/org-subscription.activator.ts` (provided by CommerceModule) |
| Contracts | `packages/shared/src/contracts/billing.ts` |
| Migration and seed plans | `apps/api/prisma/migrations/20261226120000_org_subscription_plans/` |
| Admin UI | `apps/web/app/admin/plans/`, `apps/web/app/admin/organizations/plan-dialog.tsx` |
| Owner UI | `apps/web/app/org/[slug]/billing/` |

### Endpoints

| Who | Method and path | Purpose |
|---|---|---|
| Platform admin | `GET/POST /admin/org-plans`, `PUT/DELETE /admin/org-plans/:id` | Manage the plan catalogue |
| Platform admin | `PUT /admin/organizations/:id/plan` | Assign a plan with no payment, optional end date |
| Platform admin | `POST /admin/org-billing/orders/:id/refund` | Refund a subscription payment |
| Owner, or platform admin | `GET /organizations/:id/billing` | Billing page data |
| Owner only | `POST /organizations/:id/billing/checkout` | Start a payment |

"Owner" means an OrgMember with role ADMIN. Team users (STAFF) can't read billing or buy.

---

## 3. Hidden flows worth knowing

### 3.1 Limits are copied onto the organization (one write point)

- **Copy on apply.** Applying a plan copies its limits onto the existing `Organization` columns (`seatCount`, `courseLimit`, `courseMinutesLimit`, `staffLimit`, `storageGbLimit`, `streamingGbMonthly`, `uploadMinutesMonthly`, `customCertificatesEnabled`, `courseUploadEnabled`).
- **Guards read the org row.** Every existing guard reads those columns and never the plan.
- **The only places that write them:**
  - **Org creation and signup approval:** Free.
  - **Payment activation:** the purchased plan.
  - **Admin assign:** any plan.
  - **Expiry sweep:** Free.
  - **Refund that uses up all remaining time:** Free.
  - **Admin plan edit:** re-applies the new limits to every org on that plan, in the same transaction.
- **Org owners can't change limits.** `PATCH /organizations/:id` is now an allowlist: owners may change only name, domain and logo.

### 3.2 Checkout (owner)

1. The server loads the org and checks that the caller is an owner.
   - Platform admins can't buy; they assign plans instead.
   - A suspended (locked) org can't buy.
2. The plan must be active, not Free, and either public or this org's own custom plan.
3. The price is read from the database for the chosen interval and must be at least A$0.50.
4. The payment gateway must be enabled in Platform settings.
5. If the client's `expectedTotalCents` doesn't match the database price, the request returns 409 and nothing is charged.
6. **Idempotency-Key replay** only returns an existing order when the purpose, org, plan, interval, gateway and amount all match. Otherwise it returns 409.
7. **Plan too small for current usage.** If the org already uses more than the plan allows (seats, courses, minutes, team or storage), the request returns 400 with what to remove first.
8. **Older unpaid checkouts for this org are cleaned up.**
   - If the gateway says one is paid, it is fulfilled and this request returns 409 ("a previous payment just completed").
   - The rest are marked FAILED.
9. An `Order` is created with `purpose = ORG_SUBSCRIPTION`, the org, plan and interval, no line items, and the paying owner as `userId`.
10. The existing `PaymentsService.startPayment` runs with return URLs built on the server: `/org/{slug}/billing?order=…` or `?canceled=…`.

### 3.3 Payment confirmation → plan time

- **One funnel.** Every confirmation path ends in `OrdersService.fulfill`: the webhook, settle on return, reconcile, and dev-simulate. The existing amount and currency check runs first.
- **Never course fulfilment.** A subscription order goes to the activator, never to course fulfilment. Course fulfilment would treat an order with no items as a duplicate and refund it as store credit.
- **Exactly once.** The activator does an atomic PENDING/FAILED → PAID claim, locks the org row (`FOR UPDATE`) and locks the plan row (`FOR SHARE`).
- **Fresh order** (created after the plan last changed and less than 4 days old):
  - **Same plan, active or in grace:** the new period continues from the current end date, so grace days aren't free.
  - **Different plan:** the new plan starts now. The unused value of the old period (what was paid × the fraction left) becomes extra time on the new plan at its rate.
  - Value is conserved, so switching back and forth can't create time.
  - Free and admin-assigned periods carry no value.
- **Stale order** (created before the plan last changed, or older than 4 days). This happens, for example, when an old abandoned checkout is paid after an upgrade.
  - The stale order never switches the plan.
  - If the org is on a paid plan that is active or in grace, the money becomes extra time on the current plan at today's price.
  - Otherwise the order stays PAID, is audited as `ORG_SUBSCRIPTION_NEEDS_REVIEW`, and platform admins are notified to refund it or assign the plan manually.
- **Notifications:** owners get `ORG_PLAN_CHANGED` in the app and by email after commit. Admins get an in-app notice.

### 3.4 Expiry (daily job `org-plan-sweep`)

- **3–4 days before the end date:** "Your plan ends soon".
- **Within 1 day after the end date:** "Your plan has ended — renew by X".
- **More than 7 days after the end date:** the org moves to Free.
  - This is a conditional update: if a renewal or admin change happened meanwhile, it is skipped.
  - Owners get "Moved to the Free plan".

### 3.5 Refunds (admin)

- **Gateway first.** The refund goes through the gateway first; if that fails, nothing changes.
- **Then the order is marked REFUNDED,** guarded against a double refund.
- **The time that payment bought is removed:**
  - The payment's value comes off the end of the current period.
  - If nothing is left, the org moves to Free.
  - If the payment's time was already used up or replaced, the plan is not touched.

### 3.6 How usage is measured and enforced

- **Seats.**
  - Inviting a learner requires `usedSeats + pending learner invites < seatCount`.
  - Claiming an invite takes the seat atomically (`usedSeats < seatCount`) and is single-use, so two people can't take the last seat.
- **Team users.** Inviting checks active plus pending against `staffLimit`. Claiming re-checks under the org lock, which covers parallel invites and invites sent before a downgrade.
- **Courses.** Creation counts under the org lock.
- **Video minutes.**
  - A video lesson counts the larger of the declared duration and Bunny's real length, so under-declaring doesn't help.
  - Submitting or self-publishing an org course requires every video to be READY.
  - Only changes that add minutes are refused, so an org over its limit after a downgrade can still fix or shorten courses.
- **Storage.**
  - Counted as the sum of Bunny `storageSize`, or the declared size until Bunny reports it.
  - It includes videos still uploading or unattached, plus videos used by a live (non-archived) lesson. Removing or replacing a video frees its space.
  - Checked at upload start under the org lock.
  - The upload protocol (TUS) doesn't bind the file size, so a video whose real size is more than 3× the declared size plus 100 MB is failed and deleted when it leaves the org over its limit.
- **Upload minutes per month.**
  - Counted as the sum of Bunny lengths for the org's uploads created this month, including deleted ones, because the encoding was already paid for.
  - Each upload still in progress reserves 120 minutes, the maximum video length, so parallel uploads can't overshoot.
  - A discarded upload keeps its length if Bunny already has it.
- **Streaming per month (hourly job `org-usage-sync`).**
  - The job lists the Bunny library, about 1 API call per 100 videos.
  - For each org video it adds new watch time × (stored bytes ÷ length ÷ 2), which roughly matches the top (1080p) quality, so the estimate errs high.
  - The first time a video is seen, only a baseline is recorded, so past views are never billed.
  - Owners are notified at 80% and 100%.
  - **At 100%, the org's own course videos stop playing** (playback and author preview) until the 1st of next month (UTC) or an upgrade. Platform admins can always play.
- **Only the org's own uploaded videos count.** Courses GRS assigns to an org don't use its storage or streaming.

### 3.7 Things deliberately not done (yet)

- **No auto-renew,** and no Stripe/PayPal subscription objects.
- **No GST tax invoice or receipt email** for subscription payments; owners get an in-app notification and email only.
- **No chargeback or dispute webhooks.** Use the admin refund, or assign Free.
- **Over-limit data after a downgrade stays usable.** Example: an org keeps 200 learners on Free. Only growth is blocked.
- **Seats are concurrent, not lifetime.** Removing a learner frees the seat.
- **Orphaned videos.** When a course revision replaces a video, the old one is never deleted from Bunny. This existed before this change. Orgs aren't charged for it (storage counts only videos a lesson uses), but GRS still pays to store it.

---

## 4. Bunny.net cost: worked example

### 4.1 Bunny prices used (USD, from bunny.net/docs/stream/pricing)

| Item | Price |
|---|---|
| Premium encoding up to 1080p | **$0.05 per minute of video**, charged once per upload for the whole 240p–1080p ladder, per codec (x264 only assumed) |
| Storage | $0.01/GB-month for the main region; **$0.02** with one replica region (assumed) |
| Delivery, Standard network | $0.01/GB for Europe and North America, **$0.03/GB for Asia and Oceania** (assumed for Australian learners), $0.045 South America, $0.06 Middle East and Africa |
| Delivery, Volume network | **$0.005/GB** worldwide (0–500 TB) |
| Minimum | $1/month for the account |

### 4.2 Assumptions for this organization

- **Learners:** 100.
- **Courses:** 200 GB stored on Bunny. That is all renditions of a premium 1080p ladder: 1080p 5 Mbps + 720p 2.8 + 480p 1.4 + 360p 0.8 + 240p 0.4 ≈ 10.4 Mbps ≈ 78 MB per video minute.
  - So 200 GB ≈ 200,000 MB ÷ 78 ≈ **2,560 minutes ≈ 43 hours of video**.
  - "Keep original files" is off.
- **Viewing ("heaviest month"):** every learner watches **1 hour per day on every day of the month (30 days)**, at 1080p. 1080p at 5 Mbps ≈ 37.5 MB per minute ≈ 2.25 GB per hour.
  - That is 100 × 1 h × 30 = **3,000 viewing hours**.
  - 3,000 h × 2.25 GB = **6,750 GB ≈ 6.75 TB delivered**.

### 4.3 Cost

| Cost | Calculation | Standard network, Oceania ($0.03) | Standard network, EU/NA ($0.01) | Volume network ($0.005) |
|---|---|---|---|---|
| Encoding (one-time, at upload) | 2,560 min × $0.05 | $128.00 | $128.00 | $128.00 |
| Storage per month | 200 GB × $0.02 | $4.00 | $4.00 | $4.00 |
| Streaming per month | 6,750 GB × rate | $202.50 | $67.50 | $33.75 |
| **First month (upload + heaviest viewing)** | | **$334.50** | **$199.50** | **$165.75** |
| **Each later month (no new uploads)** | | **$206.50** | **$71.50** | **$37.75** |

At roughly A$1 = US$0.65 (check the current rate), the Oceania case is about **A$515 in the first month and A$318 per month after**.

### 4.4 How viewing time changes it (streaming only, per month)

| Viewing per learner per day, 30 days | GB delivered | Oceania ($0.03) | EU/NA ($0.01) | Volume ($0.005) |
|---|---|---|---|---|
| 15 min | 1,688 | $50.63 | $16.88 | $8.44 |
| 30 min | 3,375 | $101.25 | $33.75 | $16.88 |
| **1 hour (example)** | **6,750** | **$202.50** | **$67.50** | **$33.75** |
| 2 hours | 13,500 | $405.00 | $135.00 | $67.50 |

- If most viewers get 720p (2.8 Mbps) rather than 1080p, multiply streaming by about 0.56.
- The app's own streaming meter would show about 7,000 GB for the example. It assumes top quality, on purpose.

### 4.5 What this means for the plans

- **The org needs Premium.** 100 learners is more than Standard's 50 seats.
- **What Premium covers:**
  - 250 GB storage covers the 200 GB.
  - 6,000 video minutes covers the 2,560.
- **What Premium doesn't cover:**
  - **Streaming:** 1,000 GB/month, while this org needs about 7,000 at 1 h per day. Videos would pause after about **4–5 days** of that viewing. Even at 15 min per day (about 1,700 GB) the allowance runs out mid-month.
  - **Upload minutes:** 1,000 per month, so uploading the 2,560-minute library would take **3 months**.
- **Premium's price doesn't cover Oceania delivery.** Premium is A$249 ≈ US$162, while Oceania Standard costs about US$206/month at this viewing.

**Recommendations**

1. **Switch the Bunny library to the Volume network** ($0.005/GB). That alone takes this org from about $206 to about $38 per month.
2. **Size streaming allowances to real viewing.** A useful rule: streaming GB per month ≈ learners × daily viewing hours × 30 × 2.25 GB. For 100 learners at 30 min per day that is about 3,400 GB.
3. **For large orgs, sell a custom plan.** For example: 200 seats, 300 GB storage, 8,000 GB streaming, 3,000 upload minutes. Price it on the Volume-network cost (about $38/month plus the $128 one-time encoding) plus margin.
4. **Set upload minutes at least equal to video minutes** on plans meant for onboarding a whole library, or onboard big libraries with a temporary custom plan.

---

## 5. Operations checklist

- **Apply the migration** (`pnpm db:migrate` in development; `prisma migrate deploy` runs at API start in production). It:
  - creates the three default plans;
  - moves existing orgs onto their own custom plans;
  - tags existing org videos to their org.
- **Webhooks:** the existing Stripe, PayPal and SSLCommerz webhooks are reused, so nothing new needs registering.
- **Redis and BullMQ must be running** for the hourly `org-usage-sync` and daily `org-plan-sweep` jobs.
- **Test one sandbox payment per gateway:** pay, return, the plan activates, then refund and check the time is removed.
- **Check the Bunny facts used by the streaming sync against one real API response:** that `storageSize` is in bytes, `totalWatchTime` in seconds and `length` in seconds.
- **Enable CDN token authentication** on the Bunny library so leaked video links can't be replayed outside the 2-hour signed window.
- **The app's GB means GiB** (1024³ bytes); Bunny bills in GB (10⁹). A "300 GB" limit therefore allows about 322 billing GB, roughly 7% more than the number suggests. Allow for this when pricing.
