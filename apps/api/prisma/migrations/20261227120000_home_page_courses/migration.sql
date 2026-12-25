-- Home page course picks chosen by admins (Top courses, Popular right now).
ALTER TABLE "PlatformSettings" ADD COLUMN "homeCourses" JSONB NOT NULL DEFAULT '{}';
