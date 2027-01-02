# Organization subscription plans: a plain-language guide

This guide explains how organization plans work on GRS Learning: what each plan includes, what happens when an organization pays, renews, upgrades, forgets to renew or runs out of something, and what the videos cost us at Bunny. Every rule comes with a worked example.

---

## 1. The idea in one minute

- **Every organization is always on one plan.** A new organization starts on the **Free** plan automatically.
- **Plans set the limits:** how many learners, courses, video minutes and team users the organization can have, plus how much video storage and streaming it gets.
- **Organizations pay in advance, for one month or one year.** When the time runs out, the organization renews by paying again, or the plan renews itself if someone turned on **automatic renewal** (see Example 14).
- **If they don't renew,** they get a **7-day grace period** with their paid limits still in place. After that they move back to Free.
- **Nothing is ever deleted when an organization moves to a smaller plan.** Their learners, courses and videos stay; they just can't add more than the new plan allows.
- **Our team can change any plan's price or limits at any time** from the admin panel, and can create a special plan for one organization.
- **Customers only see plain numbers,** like "50 GB of video storage". They never see the name of our video provider (Bunny).

---

## 2. The plans

These are the starting plans. Every price and limit can be changed by our admins.

| | Free | Standard | Premium |
|---|---|---|---|
| Price (AUD) | Free | $99 a month or $990 a year | $249 a month or $2,490 a year |
| Learners | 15 | 50 | 200 |
| Own courses | 3 | 15 | 50 |
| Video minutes across all courses | 60 | 1,200 (20 hours) | 6,000 (100 hours) |
| Team users (managers, admins, etc.) | 5 | 5 | 5 |
| Video storage | 3 GB | 50 GB | 250 GB |
| Video streaming per month | 20 GB | 300 GB | 1,000 GB |
| Video uploads per month | 60 minutes | 300 minutes | 1,000 minutes |
| Own branded certificates | Yes | Yes | Yes |

Paying yearly costs the same as 10 months, so 2 months are free.

### What each limit means

- **Learners:** how many learners can be in the organization at the same time. An invitation that hasn't been accepted yet also holds a place, so an organization can't send more invitations than it has free places. When a learner is removed, their place becomes free again.
- **Own courses:** courses the organization creates itself. Courses GRS Learning assigns to them don't count.
- **Video minutes:** the total length of all videos in the organization's own courses. We use the real length of each video as measured by our video provider, not what the uploader types in.
- **Team users:** people the organization owner invites to help manage the portal. They can manage courses and billing but can't invite, edit or remove people. An invitation that hasn't been accepted yet also counts.
- **Video storage:** the space the organization's own videos take up. A video only counts while a lesson still uses it, so removing or replacing a video frees its space.
- **Video streaming per month:** how much video the organization's learners watch in a month, measured in data. It resets on the 1st of every month.
- **Video uploads per month:** how many minutes of video the organization can upload in a month. This exists because our video provider charges us every time a video is uploaded and processed, even if it's deleted later. It resets on the 1st of every month.
- **Branded certificates:** not a plan limit; every organization has them, on any plan including Free and after a plan ends. Once the owner saves a design in Certificates, new certificates for the organization's own courses carry the organization's logo and signature instead of ours.

---

## 3. How an organization owner uses it

1. The owner opens **Billing** in their organization portal. It shows the current plan, when it ends, how much of each limit is used, the available plans and past payments.
2. They pick a plan, choose **monthly or yearly**, and choose how to pay: card (Stripe), PayPal or SSLCommerz.
3. They are sent to the payment page, pay, and are brought back to the Billing page.
4. As soon as the payment is confirmed, the new limits are active and the owner gets a notification and email.

The organization owner and the team users they invited can see Billing and pay. Learners cannot.

---

## 4. Examples

Each example uses the starting prices above. Months are counted as calendar months, so "one month from 15 March" is 15 April.

### Example 1: First purchase

Acme is on the Free plan. On **15 March** the owner buys **Standard, monthly**, for $99.

- Acme's limits change straight away: 50 learners, 15 courses, and so on.
- The plan runs until **15 April**.
- The owner gets a confirmation: "Acme is on the Standard plan until 15 April."

### Example 2: Renewing early

On **5 April**, 10 days before the plan ends, the owner pays another $99 for Standard monthly.

- The new month is added to the **end** of the current one, so no days are lost.
- The plan now runs until **15 May**, not 5 May.

### Example 3: Upgrading in the middle of a month

On **31 March**, halfway through the Standard month, Acme grows and the owner buys **Premium monthly** for $249.

- Premium starts **immediately**, so the bigger limits apply right away.
- The unused half of the Standard month isn't lost. It was worth about **$49.50** (half of $99).
- That $49.50 is turned into extra Premium time at Premium's price: $49.50 is about a fifth of $249, so about **6 extra days**.
- Premium therefore runs until about **6 May** (one month plus 6 days).

The same works in reverse. Moving to a cheaper plan turns the unused value into more days on the cheaper plan. Switching back and forth never creates or loses value.

### Example 4: Forgetting to renew

Acme's Standard plan ends on **15 April** and nobody renews.

- **About 12 April:** the owner gets "Your plan ends soon."
- **15 April:** the plan ends and the owner gets "Your plan has ended. Renew by 22 April to keep your limits." For the next 7 days (the grace period) Acme keeps its Standard limits.
- **About 22 April:** the grace period is over. Acme moves to the Free plan and the owner gets "Moved to the Free plan."
- The last two messages also say how much video streaming the Free plan includes. If our daily check misses a day, the next one sends whatever was missed; no message is sent twice for the same period.

### Example 5: Renewing during the grace period

The plan ended on 15 April. The owner renews on **19 April** (grace day 4).

- The new month counts from **15 April**, the original end date, so it runs until **15 May**.
- The grace days are a courtesy to avoid interruption, not extra free time.

### Example 6: Reaching the learner limit

Acme is on Standard (50 learners). It has 48 learners and 2 invitations not yet accepted.

- The owner tries to invite one more person and sees: "No seats remaining. Remove a member, cancel a pending invite, or upgrade your plan."
- If two people accept invitations at the same moment for the last place, only one gets in. The limit can never be exceeded.

### Example 7: Choosing a plan that's too small

Acme has 80 learners and is on Premium. The owner tries to switch to Standard (50 learners).

- The purchase is refused before any payment, with a clear message: "Your organization uses more than the Standard plan allows: 80 learners (plan allows 50). Remove some first or choose a larger plan."
- This protects customers from paying for a plan they can't actually use.
- **Renewing the plan they're already on is always allowed,** even if they are over its limits (for example because we lowered them). They still can't add more until they are back under.

### Example 8: Moved back to Free with more than Free allows

Acme had Premium with 40 learners and 8 courses, didn't renew, and is now on Free (15 learners, 3 courses).

- **Nothing is deleted.** All 40 learners keep their access, and all 8 courses stay published and keep working.
- **Streaming starts fresh.** What Acme streamed on Premium this month doesn't count against Free, so its videos don't stop on the day it moves. It gets Free's full 20 GB for the rest of the month; after that, its own videos pause until the 1st (see Example 9). The same applies to any move to a plan with less streaming.
- Acme **can't add** new learners or create new courses until it is back under the Free limits or upgrades.
- Acme **can still fix and edit** its existing courses. Only changes that would add more video minutes are blocked.

### Example 9: Streaming allowance used up

Acme is on Standard with 300 GB of streaming a month. Its learners watch a lot this month.

- **At 80% (240 GB):** the owner gets a warning.
- **At 100% (300 GB):** the owner is told the allowance is used, and **videos in Acme's own courses stop playing** until the 1st of next month or until Acme upgrades.
- Learners see a message explaining that the organization's monthly video allowance is used up.
- Courses GRS Learning assigned to Acme keep playing; only Acme's own uploaded videos count.
- We measure streaming about once an hour, so the block can start up to an hour after the limit is reached.

### Example 10: Uploading videos

Acme is on Standard with 300 upload minutes a month.

- **Within the allowance:** Acme uploads 250 minutes of video this month, then deletes a 40-minute video it doesn't like. It has still used **250 minutes**, because our provider already charged us to process the deleted video. It can upload about 50 more minutes this month.
- **While uploads are still processing:** each one holds back up to 2 hours of the allowance until its real length is known. This stops someone starting many uploads at once to get past the limit. When processing finishes, the real length is counted and the rest is released.
- **Storage:** if a new video would take Acme over its storage limit, the upload is refused, and the owner is told to remove unused videos or upgrade.

### Example 11: A refund

Acme bought two Standard months ($99 each), so its plan runs until **15 May**. On 20 March it asks for a refund of one of them.

- Our admin refunds that $99 payment through the original payment method.
- **Only the time that payment bought is taken back.** The plan now ends on **15 April** instead of 15 May.
- If a refund would remove all the remaining time, the organization moves to Free.
- If the refunded payment's time was already used up, the plan isn't changed.
- **After an upgrade,** refunding the old plan's payment takes back only the extra days it added to the new plan. In Example 3, refunding the $99 Standard payment removes the 6 extra days; the paid Premium month stays.

### Example 12: An old, unfinished payment completes later

On 1 March the owner started paying for Standard but closed the page. On 3 March they bought Premium instead. On 4 March the old Standard payment unexpectedly goes through.

- The late payment **never switches Acme back** to Standard.
- Its value is added as **extra time on Premium** at today's Premium price: $99 is about 12 extra days.
- If the organization is on Free when such a late payment arrives, nothing is changed automatically and our admins are notified to refund it or apply it by hand.
- The same applies to any payment that takes more than 4 days to be confirmed.

### Example 13: Team users

Acme's plan allows 5 team users, and Acme has 4 plus 1 invitation not yet accepted.

- The owner can't invite another team user until one is removed or the invitation is cancelled.
- If Acme moves to a plan with fewer team users, invitations sent earlier can't be accepted beyond the new limit.

### Example 14: Automatic renewal

On 15 March the owner buys Standard monthly for $99 by card and ticks **Renew automatically**. The box is never ticked for them.

- **About 8 April:** the owner gets an email: $99 will be charged on 15 April. If a team user's card is used, they get it too.
- **15 April:** the card is charged within about an hour of the plan ending, and the plan runs until **15 May**. This repeats every month until someone turns it off.
- **Turning it off:** any owner or team user can do it in Billing with one click. The saved card is removed, and the plan simply runs until its end date.
- **If the card is declined:** we email them and try again 3 and 5 days after the end date. The plan keeps its limits during the 7-day grace period. If all three tries fail, automatic renewal turns off, and Example 4 applies.
- **If the bank wants the cardholder to approve the payment:** we can't do that for them, so automatic renewal turns off and we ask them to renew in Billing.
- **We never charge more than they agreed to.** If we raise the price, automatic renewal turns off and they are asked to renew by hand. If we lower it, they pay the lower price.
- **It also turns off** when the plan or billing period changes, the organization is suspended, a plan payment is refunded or disputed, or the cardholder leaves the team.
- **Card payments (Stripe) only.** PayPal and SSLCommerz are always renewed by hand.
- **Existing customers** can turn it on the next time they pay, which for a renewal is in the last 30 days of their period.

---

## 5. What our admins can do

From the admin panel (Admin → Plans, and the organization list):

- **Create and edit plans.** Set the name, monthly and yearly price, and every limit. A limit can also be left as **unlimited**.
- **Changes apply to everyone on the plan straight away.** Lowering a limit never deletes anything; organizations over the new limit simply can't add more.
- **Create a special plan for one organization.** Only that organization sees it and can buy it. This is useful for large or negotiated deals. When an owner requests one, open the organization's **Plan** dialog and click **Create custom plan**: the form starts from their current plan and requested seats.
- **Put an organization on any plan without payment,** for example a deal paid by invoice, with an optional "paid until" date. With no date, the plan doesn't expire. If the organization still has unused paid time, its value is kept when we change the plan or the date, so later upgrades and refunds still count it. It is not kept when we move them to Free or remove the end date.
- **Deals with no end date are protected.** The owner can't "renew" one, since that would only give it an end date. They can still buy a different plan, but must first tick a box confirming that the deal ends. If we give an organization a no-expiry plan while it is paying for that same plan, the payment isn't applied and our admins are told to refund it.
- **Hide a plan** (make it inactive) so no new organizations can buy it. Organizations already on it keep it and can keep renewing it.
- **Delete a plan,** but only if no organization uses it and nobody has paid for it. Otherwise hide it instead.
- **Refund a subscription payment.** This works as in Example 11.
- **Refunds and disputes at Stripe or PayPal are picked up automatically.** A full refund made in their dashboard, or a dispute we lose, takes back the time that payment bought, the same as Example 11. When a dispute opens, our admins are alerted and the plan stays until it's decided.

- **Stop all automatic renewals** with one switch in Admin → Settings → Payment gateways. Nothing is charged while it's off, and owners get the usual renewal reminders instead. Switching it back on resumes them.

The Free plan always stays free and available.

Organizations that existed before plans were introduced were each given their own special plan with exactly the limits they had before, so nothing changed for them. Admins can move them to a normal plan when ready.

---

## 6. What Bunny charges us, and a real example

Bunny is the service that stores and plays our videos. It charges us in US dollars for three things.

### The three costs

| What | When we pay | Price |
|---|---|---|
| **Processing (encoding)** | Once, each time a video is uploaded. Bunny turns it into several qualities (240p up to 1080p) so it plays smoothly on any connection. | $0.05 per minute of video |
| **Storage** | Every month, for as long as the video is kept | About $0.02 per GB per month (stored in two locations for safety) |
| **Streaming (delivery)** | Every time someone watches | Per GB watched: $0.03 in Australia and Asia, $0.01 in Europe and North America, or $0.005 on Bunny's "Volume" network |

### The example organization

- **100 learners.**
- **200 GB of courses.** At the qualities we produce, one minute of video takes about 78 MB to store (all qualities together), so 200 GB is about **2,560 minutes**, or **43 hours**, of video.
- **The busiest possible month:** every learner watches **1 hour every day for 30 days** in full HD (1080p).
- One hour of full-HD viewing uses about **2.25 GB** of data.

### Working it out step by step

1. **Processing (once):** 2,560 minutes × $0.05 = **$128**. We pay this once, when the courses are uploaded.
2. **Storage (monthly):** 200 GB × $0.02 = **$4 a month**.
3. **Viewing hours:** 100 learners × 1 hour × 30 days = **3,000 hours** in the month.
4. **Data watched:** 3,000 hours × 2.25 GB = **6,750 GB** (about 6.75 TB).
5. **Streaming cost:** 6,750 GB × the price per GB:
   - Australia and Asia ($0.03): **$202.50**
   - Europe and North America ($0.01): **$67.50**
   - Bunny Volume network ($0.005): **$33.75**

### Total cost for this organization

| | Australia (standard) | Europe / N. America | Volume network |
|---|---|---|---|
| **First month** (processing + storage + streaming) | **$334.50** | **$199.50** | **$165.75** |
| **Each month after** (storage + streaming) | **$206.50** | **$71.50** | **$37.75** |

All amounts are in US dollars. With A$1 at roughly US$0.65 (check the current rate), the Australian case is about **A$515 in the first month and A$318 a month after that**.

### If learners watch less

| Each learner watches, every day | Data in the month | Australia | Europe / N. America | Volume network |
|---|---|---|---|---|
| 15 minutes | 1,690 GB | $51 | $17 | $8 |
| 30 minutes | 3,375 GB | $101 | $34 | $17 |
| **1 hour (our example)** | **6,750 GB** | **$203** | **$68** | **$34** |
| 2 hours | 13,500 GB | $405 | $135 | $68 |

These are streaming costs only. If most people watch in HD (720p) rather than full HD, streaming costs about 45% less.

### A quick way to estimate any organization

- **Streaming data per month** ≈ learners × hours watched per day × 30 × 2.25 GB
- **Streaming cost** = that number × the price per GB
- **Processing** (once) = minutes of video uploaded × $0.05
- **Storage** = GB stored × $0.02 per month

### What this tells us about the plans

- **This organization would need Premium,** because 100 learners is more than Standard's 50.
- **Premium covers its storage** (250 GB for 200 GB) **and its video minutes** (6,000 for 2,560).
- **Premium does not cover its streaming.** Premium includes 1,000 GB a month, but this organization would use about 6,750 GB. Its videos would stop after about 4 to 5 days of heavy viewing. Even at 15 minutes a day (about 1,690 GB) it would run out mid-month.
- **Premium's upload allowance is too small to get started.** At 1,000 minutes a month, uploading all 2,560 minutes would take 3 months.
- **Premium's price is less than this organization's cost on the standard Australian network.** Premium is A$249 (about US$162); the streaming alone would cost about US$203 a month.

### Recommendations

1. **Move our Bunny video library to the Volume network.** It costs $0.005 per GB, so this organization would cost about $38 a month instead of about $207.
2. **Set streaming allowances from expected viewing,** using the quick estimate above. For example, 100 learners watching 30 minutes a day need about 3,400 GB a month.
3. **Offer big organizations a special plan,** priced from their real cost plus our margin. For this example on the Volume network: about $38 a month, plus $128 once for processing.
4. **Make the monthly upload allowance at least as large as the video minutes** on plans meant for organizations bringing a large library, or give them a temporary special plan while they upload.

---

## 7. Not included yet

- **No automatic renewal with PayPal or SSLCommerz,** and no way to change the saved card without turning automatic renewal off and on again.
- **No tax invoice (GST) or receipt document** for plan payments. Owners get a confirmation notification and email.
- **Partial refunds made at Stripe or PayPal** don't change the plan; our admins are alerted to adjust it. SSLCommerz refunds and disputes aren't reported to us at all, so refund those from the admin panel.
- **Moving to a smaller plan keeps existing data.** An organization that bought Premium once and let it lapse keeps its existing learners and courses on Free; it just can't add more.
- **Learner places are "at the same time", not lifetime.** Removing a learner frees their place for someone new.

---

## 8. Words used in this guide

- **Owner:** the main administrator of an organization. Shares billing with the team users, and is the only one who manages people.
- **Team user:** someone the owner invites to help run the portal (for example a "Manager"). They can manage courses and billing, but not people.
- **Grace period:** the 7 days after a paid plan ends during which the organization keeps its paid limits.
- **Special plan (custom plan):** a plan made for one organization only.
- **Streaming:** watching a video online. We measure it as the amount of data sent to viewers.
- **Processing (encoding):** preparing an uploaded video in several qualities so it plays well everywhere.
- **GB / TB:** units of data. 1 TB = 1,000 GB. One hour of full-HD video watched ≈ 2.25 GB.
