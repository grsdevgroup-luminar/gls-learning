-- Custom plan requests built from admin-priced options: the owner picks one
-- option per limit, the request stores the picks, an admin approves it.
CREATE TYPE "OrgPlanOptionKind" AS ENUM ('SEATS', 'COURSES', 'COURSE_MINUTES', 'STAFF', 'STORAGE_GB', 'STREAMING_GB', 'UPLOAD_MINUTES');

CREATE TABLE "OrgPlanOption" (
    "id" TEXT NOT NULL,
    "kind" "OrgPlanOptionKind" NOT NULL,
    "value" INTEGER NOT NULL,
    "monthlyPriceCents" INTEGER NOT NULL,
    "yearlyPriceCents" INTEGER,
    "active" BOOLEAN NOT NULL DEFAULT true,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "OrgPlanOption_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "OrgPlanOption_kind_value_key" ON "OrgPlanOption"("kind", "value");

ALTER TABLE "Organization" ADD COLUMN "customPlanRequestDetails" JSONB,
ADD COLUMN "customPlanRequestRemindedAt" TIMESTAMP(3);

-- Starting prices (AUD cents), set so the options matching each plan add up
-- to it: Standard (50 seats, 15 courses, 1,200 min, 3 users, 50 GB storage,
-- 300 GB streaming, 300 upload min) = A$99; Premium (200 seats, 50 courses,
-- 6,000 min, 5 users, 250 GB storage, 1,000 GB streaming, 1,000 upload min)
-- = A$249.
-- Yearly = 10 x monthly, like both plans. Admins can change any of these.
INSERT INTO "OrgPlanOption" ("id", "kind", "value", "monthlyPriceCents", "yearlyPriceCents", "updatedAt") VALUES
    ('opt_seats_25',     'SEATS',          25,    3000,  30000,  CURRENT_TIMESTAMP),
    ('opt_seats_50',     'SEATS',          50,    5000,  50000,  CURRENT_TIMESTAMP),
    ('opt_seats_100',    'SEATS',          100,   8500,  85000,  CURRENT_TIMESTAMP),
    ('opt_seats_200',    'SEATS',          200,   13100, 131000, CURRENT_TIMESTAMP),
    ('opt_seats_300',    'SEATS',          300,   20500, 205000, CURRENT_TIMESTAMP),
    ('opt_seats_500',    'SEATS',          500,   32000, 320000, CURRENT_TIMESTAMP),
    ('opt_seats_1000',   'SEATS',          1000,  60000, 600000, CURRENT_TIMESTAMP),
    ('opt_courses_5',    'COURSES',        5,     800,   8000,   CURRENT_TIMESTAMP),
    ('opt_courses_10',   'COURSES',        10,    1300,  13000,  CURRENT_TIMESTAMP),
    ('opt_courses_15',   'COURSES',        15,    1800,  18000,  CURRENT_TIMESTAMP),
    ('opt_courses_25',   'COURSES',        25,    2600,  26000,  CURRENT_TIMESTAMP),
    ('opt_courses_50',   'COURSES',        50,    3800,  38000,  CURRENT_TIMESTAMP),
    ('opt_courses_100',  'COURSES',        100,   6500,  65000,  CURRENT_TIMESTAMP),
    ('opt_minutes_600',  'COURSE_MINUTES', 600,   600,   6000,   CURRENT_TIMESTAMP),
    ('opt_minutes_1200', 'COURSE_MINUTES', 1200,  1000,  10000,  CURRENT_TIMESTAMP),
    ('opt_minutes_3000', 'COURSE_MINUTES', 3000,  1700,  17000,  CURRENT_TIMESTAMP),
    ('opt_minutes_6000', 'COURSE_MINUTES', 6000,  2500,  25000,  CURRENT_TIMESTAMP),
    ('opt_minutes_12000','COURSE_MINUTES', 12000, 4200,  42000,  CURRENT_TIMESTAMP),
    ('opt_staff_2',      'STAFF',          2,     0,     0,      CURRENT_TIMESTAMP),
    ('opt_staff_3',      'STAFF',          3,     300,   3000,   CURRENT_TIMESTAMP),
    ('opt_staff_5',      'STAFF',          5,     600,   6000,   CURRENT_TIMESTAMP),
    ('opt_staff_10',     'STAFF',          10,    1200,  12000,  CURRENT_TIMESTAMP),
    ('opt_staff_20',     'STAFF',          20,    2000,  20000,  CURRENT_TIMESTAMP),
    ('opt_staff_50',     'STAFF',          50,    4000,  40000,  CURRENT_TIMESTAMP),
    ('opt_storage_25',   'STORAGE_GB',     25,    600,   6000,   CURRENT_TIMESTAMP),
    ('opt_storage_50',   'STORAGE_GB',     50,    1000,  10000,  CURRENT_TIMESTAMP),
    ('opt_storage_100',  'STORAGE_GB',     100,   1600,  16000,  CURRENT_TIMESTAMP),
    ('opt_storage_250',  'STORAGE_GB',     250,   3000,  30000,  CURRENT_TIMESTAMP),
    ('opt_storage_500',  'STORAGE_GB',     500,   5200,  52000,  CURRENT_TIMESTAMP),
    ('opt_storage_1000', 'STORAGE_GB',     1000,  9000,  90000,  CURRENT_TIMESTAMP),
    ('opt_stream_100',   'STREAMING_GB',   100,   300,   3000,   CURRENT_TIMESTAMP),
    ('opt_stream_300',   'STREAMING_GB',   300,   500,   5000,   CURRENT_TIMESTAMP),
    ('opt_stream_500',   'STREAMING_GB',   500,   700,   7000,   CURRENT_TIMESTAMP),
    ('opt_stream_1000',  'STREAMING_GB',   1000,  1200,  12000,  CURRENT_TIMESTAMP),
    ('opt_stream_2000',  'STREAMING_GB',   2000,  2000,  20000,  CURRENT_TIMESTAMP),
    ('opt_stream_5000',  'STREAMING_GB',   5000,  4500,  45000,  CURRENT_TIMESTAMP),
    ('opt_upload_60',    'UPLOAD_MINUTES', 60,    100,   1000,   CURRENT_TIMESTAMP),
    ('opt_upload_300',   'UPLOAD_MINUTES', 300,   300,   3000,   CURRENT_TIMESTAMP),
    ('opt_upload_600',   'UPLOAD_MINUTES', 600,   500,   5000,   CURRENT_TIMESTAMP),
    ('opt_upload_1000',  'UPLOAD_MINUTES', 1000,  700,   7000,   CURRENT_TIMESTAMP),
    ('opt_upload_3000',  'UPLOAD_MINUTES', 3000,  1500,  15000,  CURRENT_TIMESTAMP),
    ('opt_upload_6000',  'UPLOAD_MINUTES', 6000,  2600,  26000,  CURRENT_TIMESTAMP)
ON CONFLICT ("kind", "value") DO NOTHING;

-- Standard includes 3 team users (was 5); Premium keeps 5. Organizations on
-- Standard get the new limit straight away. Nobody is removed: one with more
-- team users than that just can't add more until it's under the limit.
UPDATE "OrgPlan" SET "staffLimit" = 3, "updatedAt" = CURRENT_TIMESTAMP WHERE "id" = 'plan_standard';
UPDATE "Organization" SET "staffLimit" = 3 WHERE "planId" = 'plan_standard';

-- One-time cleanup so every organization matches its plan (the app keeps them
-- in step from now on, whenever a plan changes).
-- 1. Limits come from the organization's plan. Organizations that existed
--    before plans have their own private plan holding exactly their old
--    limits, so for them this changes nothing.
UPDATE "Organization" o
   SET "seatCount"            = p."seatLimit",
       "courseLimit"          = p."courseLimit",
       "courseUploadEnabled"  = p."courseLimit" > 0,
       "courseMinutesLimit"   = p."courseMinutesLimit",
       "staffLimit"           = p."staffLimit",
       "storageGbLimit"       = p."storageGbLimit",
       "streamingGbMonthly"   = p."streamingGbMonthly",
       "uploadMinutesMonthly" = p."uploadMinutesMonthly"
  FROM "OrgPlan" p
 WHERE p."id" = o."planId";
-- 2. The Trial/Active label follows the plan: Free is Trial, any other
--    standard or custom plan is Active. Suspended organizations, and those
--    still on their pre-plans private plan (label chosen by an admin), are
--    left alone.
UPDATE "Organization" o
   SET "status" = CASE WHEN p."isFree" THEN 'TRIAL'::"OrgStatus" ELSE 'ACTIVE'::"OrgStatus" END
  FROM "OrgPlan" p
 WHERE p."id" = o."planId"
   AND o."status" <> 'SUSPENDED'
   AND p."id" NOT LIKE 'plan\_legacy\_%';
-- 3. Custom certificates are available on every plan; the old per-plan and
--    per-organization switches are no longer read, so mark them on everywhere.
UPDATE "OrgPlan" SET "customCertificates" = true WHERE NOT "customCertificates";
UPDATE "Organization" SET "customCertificatesEnabled" = true WHERE NOT "customCertificatesEnabled";
