"use client";

import Link from "next/link";
import { useParams } from "next/navigation";
import { useQuery } from "@tanstack/react-query";
import { instructorApi, orgApi } from "@/lib/api/endpoints";
import { useSession } from "@/lib/api/session";
import { CourseArt } from "@/components/shared/course-art";
import { CourseStatusBadge } from "@/components/shared/course-status-badge";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { formatDuration, relativeDate } from "@/lib/format";
import { Eye, Lock, Pencil, Plus, Sparkles } from "lucide-react";

/** Courses this org's admin authors through the shared instructor builder.
 *  Upload access and the course/minute caps come from the org's plan. */
export default function OrgAuthoring() {
  const { slug } = useParams<{ slug: string }>();
  const base = `/org/${slug}/authoring`;
  const { user } = useSession();

  const { data: org } = useQuery({
    queryKey: ["org", slug],
    queryFn: () => orgApi.bySlug(slug),
    enabled: !!slug,
  });
  const { data: courses, isLoading } = useQuery({
    queryKey: ["instructor", "courses"],
    queryFn: instructorApi.courses,
    enabled: !!org?.courseUploadEnabled,
    refetchOnMount: "always",
  });

  if (!org) return null;
  const owner = org.members.some((m) => m.userId === user?.id && m.role === "ADMIN");
  const upgrade = owner && (
    <Button variant="outline" render={<Link href={`/org/${slug}/billing`} />}>Upgrade your plan</Button>
  );

  if (!org.courseUploadEnabled) {
    return (
      <div className="p-6 md:p-8">
        <Card variant="elevated" className="items-center py-14 text-center">
          <CardContent className="flex flex-col items-center gap-3">
            <Lock className="size-6 text-muted-foreground" />
            <p className="font-heading font-semibold">Course uploads aren&apos;t enabled</p>
            <p className="mx-auto max-w-sm text-sm text-muted-foreground">
              Your current plan doesn&apos;t include course authoring for {org.name}.
            </p>
            {upgrade}
          </CardContent>
        </Card>
      </div>
    );
  }

  const usage = org.courseUsage ?? { courses: 0, publishedCourses: 0, minutes: 0 };
  const atLimit = usage.courses >= org.courseLimit;
  const createButton = atLimit ? (
    <div className="flex flex-wrap gap-2">
      <Button disabled><Plus /> Course limit reached</Button>
      {upgrade}
    </div>
  ) : (
    <Button render={<Link href={`${base}/new`} />}><Plus /> Create course</Button>
  );

  return (
    <div className="space-y-6 p-6 md:p-8">
      <header className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="font-heading text-2xl font-bold tracking-tight">My Courses</h1>
          <p className="text-sm text-muted-foreground">
            Build and publish courses for your organization. Published courses appear in your
            Courses list for your learners straight away, and stay private to your organization.
          </p>
        </div>
        {createButton}
      </header>

      <div className="grid gap-3 sm:grid-cols-2">
        <UsageCard label="Courses" used={usage.courses} limit={org.courseLimit} unit="courses" />
        <UsageCard label="Course minutes" used={usage.minutes} limit={org.courseMinutesLimit} unit="minutes" />
      </div>

      {isLoading ? (
        <div className="h-24 animate-pulse rounded-xl bg-muted" />
      ) : !courses?.length ? (
        <Card variant="elevated" className="items-center py-14 text-center">
          <CardContent className="flex flex-col items-center gap-3">
            <Sparkles className="size-6" />
            <p className="font-heading font-semibold">No courses yet</p>
            {createButton}
          </CardContent>
        </Card>
      ) : (
        <div className="space-y-3">
          {courses.some((c) => c.onHold) && (
            <div className="rounded-lg border border-warning/40 bg-warning/10 px-4 py-3 text-sm">
              <p className="font-medium">Some courses are on hold</p>
              <p className="mt-0.5 text-muted-foreground">
                Your plan includes {org.courseLimit} {org.courseLimit === 1 ? "course" : "courses"}, so only your first{" "}
                {org.courseLimit} are open to learners. Courses marked On hold come back automatically when you upgrade.
                Certificates already issued stay valid.
              </p>
            </div>
          )}
          {courses.map((c) => (
            <Card key={c.id} variant="interactive" className="flex-col gap-4 p-4 sm:flex-row sm:items-center">
              <CourseArt seed={c.thumbnail} title={c.title} className="h-16 w-28 shrink-0 rounded-lg" iconSize={24} />
              <div className="min-w-0 flex-1">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="truncate font-semibold">{c.title}</span>
                  {c.archivedAt ? <Badge variant="outline">Archived</Badge> : <CourseStatusBadge status={c.status} />}
                  {c.onHold && (
                    <Badge variant="outline" className="border-warning/40 text-warning" title="Beyond your plan's course limit: learners can't open it until you upgrade">
                      On hold
                    </Badge>
                  )}
                </div>
                <div className="mt-1.5 flex flex-wrap gap-3 text-xs text-muted-foreground">
                  <span>{c.lessonCount ?? 0} lessons</span>
                  <span>{formatDuration(c.durationSec ?? 0)}</span>
                  <span>Added {new Date(c.createdAt).toLocaleDateString()}</span>
                  <span>Updated {relativeDate(c.updatedAt)}</span>
                </div>
              </div>
              <div className="flex gap-2">
                {c.status === "PUBLISHED" && (
                  <Button variant="ghost" size="sm" render={<Link href={`/courses/${c.slug}`} />}><Eye /> View</Button>
                )}
                <Button variant="outline" size="sm" render={<Link href={`${base}/${c.id}/edit`} />}><Pencil /> Edit</Button>
              </div>
            </Card>
          ))}
        </div>
      )}
    </div>
  );
}

function UsageCard({ label, used, limit, unit }: { label: string; used: number; limit: number; unit: string }) {
  const pct = limit > 0 ? Math.min(100, Math.round((used / limit) * 100)) : 100;
  return (
    <Card className="p-4">
      <p className="text-sm text-muted-foreground">{label}</p>
      <p className="mt-1 text-xl font-semibold">
        {used} <span className="text-sm font-normal text-muted-foreground">of {limit} {unit}</span>
      </p>
      <div
        className="mt-2 h-2 overflow-hidden rounded-full bg-muted"
        role="progressbar"
        aria-label={`${label} used`}
        aria-valuenow={used}
        aria-valuemin={0}
        aria-valuemax={limit}
      >
        <div className={`h-full ${pct >= 100 ? "bg-destructive" : "bg-primary"}`} style={{ width: `${pct}%` }} />
      </div>
    </Card>
  );
}
