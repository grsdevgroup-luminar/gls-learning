"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { adminApi, authoringApi, type InstructorCourseDto } from "@/lib/api/endpoints";
import { getApiErrorMessage } from "@/lib/api/errors";
import { CourseArt } from "@/components/shared/course-art";
import { Stars } from "@/components/shared/stars";
import { ReasonConfirmDialog } from "@/components/shared/reason-confirm-dialog";
import { CourseOrganizationsDialog } from "@/components/shared/course-organizations-dialog";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Badge } from "@/components/ui/badge";
import {
  Table, TableBody, TableCell, TableHead, TableHeader, TableRow,
} from "@/components/ui/table";
import {
  DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { DeletionRequestsTab } from "./_components/deletion-requests-tab";
import { RevisionRequestsTab } from "./_components/revision-requests-tab";
import { QuizReviewsTab } from "./_components/quiz-reviews-tab";
import { formatAud, compactNumber, relativeDate } from "@/lib/format";
import {
  Plus, Search, MoreHorizontal, Pencil, Eye, Trash2, Rocket, Lock, Globe, ClipboardCheck, Archive, RotateCcw,
} from "lucide-react";
import { toast } from "sonner";
import { useDebouncedSearch } from "@/lib/use-debounced-value";
import {
  AdminPagination,
  AdminRowsPerPage,
  ADMIN_PAGE_SIZE_OPTIONS,
} from "../_components/admin-pagination";
import {
  AdminTableCard,
  stickyHeaderCellClass,
  stickyHeaderRowClass,
} from "../_components/admin-table";

type ApiStatus = "PUBLISHED" | "DRAFT" | "REVIEW";
type ApiVisibility = "PUBLIC" | "PRIVATE";

const statusStyle: Record<ApiStatus, string> = {
  PUBLISHED: "text-success",
  DRAFT: "text-muted-foreground",
  REVIEW: "text-warning",
};

const VALID_TABS = ["all", "deletion-requests", "revision-requests", "quiz-reviews"] as const;
type CoursesTab = (typeof VALID_TABS)[number];

export default function AdminCourses() {
  const qc = useQueryClient();
  const router = useRouter();
  const searchParams = useSearchParams();
  const tabParam = searchParams.get("tab");
  const activeTab: CoursesTab = VALID_TABS.includes(tabParam as CoursesTab)
    ? (tabParam as CoursesTab)
    : "all";
  const [qInput, setQInput] = useState("");
  const q = useDebouncedSearch(qInput);
  const [status, setStatus] = useState<"all" | ApiStatus | "ARCHIVED">("all");
  const [visibility, setVisibility] = useState<"all" | ApiVisibility>("all");
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState<number>(ADMIN_PAGE_SIZE_OPTIONS[0]);
  const [deleteTarget, setDeleteTarget] = useState<InstructorCourseDto | null>(null);
  const [archiveTarget, setArchiveTarget] = useState<InstructorCourseDto | null>(null);

  const { data: deletionImpact, isLoading: checkingDeletion, isError: deletionCheckFailed } = useQuery({
    queryKey: ["admin", "courses", "deletion-eligibility", deleteTarget?.id],
    queryFn: () => authoringApi.courseDeletionEligibility(deleteTarget!.id),
    enabled: !!deleteTarget,
  });

  useEffect(() => {
    setPage(1);
  }, [q]);

  const { data: coursePage, isLoading } = useQuery({
    queryKey: ["admin", "courses", "list", { q, status, visibility, page, pageSize }],
    queryFn: () =>
      adminApi.courses({
        q: q || undefined,
        status: status === "all" || status === "ARCHIVED" ? undefined : status,
        archived: status === "ARCHIVED" ? "true" : status === "PUBLISHED" ? "false" : undefined,
        visibility: visibility === "all" ? undefined : visibility,
        page,
        pageSize,
      }),
    placeholderData: (prev) => prev,
  });

  const { data: stats } = useQuery({
    queryKey: ["admin", "courses", "stats"],
    queryFn: adminApi.courseStats,
  });

  const { data: pendingRevisionRequests = [] } = useQuery({
    queryKey: ["admin", "course-revision-requests", "PENDING"],
    queryFn: () => authoringApi.courseRevisionRequests("PENDING"),
    refetchInterval: 30_000,
  });
  // Only pendingCount is used here, for the tab's count.
  const { data: quizReviewSummary } = useQuery({
    queryKey: ["admin", "quiz-submissions", "summary"],
    queryFn: () => adminApi.quizSubmissions({ pageSize: 1 }),
    refetchInterval: 30_000,
  });
  const pendingQuizReviews = quizReviewSummary?.pendingCount ?? 0;
  const courses = coursePage?.items ?? [];
  const totalPages = coursePage?.totalPages ?? 1;

  useEffect(() => {
    if (coursePage && page > coursePage.totalPages) setPage(coursePage.totalPages);
  }, [coursePage, page]);

  const invalidate = () => {
    void qc.invalidateQueries({ queryKey: ["admin", "courses"] });
    void qc.invalidateQueries({ queryKey: ["store", "courses"] });
  };

  const publishMutation = useMutation({
    mutationFn: (id: string) => authoringApi.setCourseStatus(id, "PUBLISHED"),
    onSuccess: (_, id) => {
      const c = courses?.find((x) => x.id === id);
      toast.success("Course approved & published 🚀", { description: c?.title });
      invalidate();
    },
    onError: (err) => toast.error(getApiErrorMessage(err)),
  });

  const deleteMutation = useMutation({
    mutationFn: ({ id, reason }: { id: string; reason: string }) =>
      authoringApi.deleteCourse(id, reason),
    onSuccess: (_, { id }) => {
      const c = courses?.find((x) => x.id === id);
      toast.success("Course deleted", { description: c?.title });
      invalidate();
    },
    onError: (err) => toast.error(getApiErrorMessage(err)),
  });

  const archiveMutation = useMutation({
    mutationFn: ({ id, reason }: { id: string; reason: string }) => authoringApi.archiveCourse(id, reason),
    onSuccess: () => { toast.success("Course archived. Existing learners retain access."); invalidate(); },
    onError: (err) => toast.error(getApiErrorMessage(err)),
  });

  const restoreMutation = useMutation({
    mutationFn: (id: string) => authoringApi.restoreArchivedCourse(id),
    onSuccess: () => { toast.success("Course restored to the catalog"); invalidate(); },
    onError: (err) => toast.error(getApiErrorMessage(err)),
  });

  return (
    <div className="flex flex-col space-y-6 p-6 md:p-8 lg:h-screen">
      <div className="flex shrink-0 flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold tracking-tight">Courses</h1>
          <p className="text-muted-foreground">
            {stats ? `${stats.total} courses · ${stats.published} published` : "…"}
          </p>
        </div>
        <Button render={<Link href="/admin/courses/new" />}><Plus /> New course</Button>
      </div>

      <Tabs
        value={activeTab}
        onValueChange={(value) => {
          const params = new URLSearchParams(searchParams.toString());
          if (value === "all") params.delete("tab");
          else params.set("tab", value);
          router.replace(params.size ? `?${params.toString()}` : "?", { scroll: false });
        }}
        className="flex min-h-0 flex-1 flex-col gap-4"
      >
      <TabsList className="shrink-0 max-w-full flex-wrap group-data-horizontal/tabs:h-auto">
        <TabsTrigger value="all">All courses</TabsTrigger>
        <TabsTrigger value="deletion-requests">Deletion requests</TabsTrigger>
        <TabsTrigger value="revision-requests">Course changes {pendingRevisionRequests.length > 0 && <Badge variant="outline" className="ml-1 border-warning/40 text-warning">{pendingRevisionRequests.length}</Badge>}</TabsTrigger>
        <TabsTrigger value="quiz-reviews">Quiz reviews {pendingQuizReviews > 0 && <Badge variant="outline" className="ml-1 border-warning/40 text-warning">{pendingQuizReviews}</Badge>}</TabsTrigger>
      </TabsList>
      <TabsContent value="all" className="flex min-h-0 flex-1 flex-col gap-4">
      <div className="flex shrink-0 flex-col gap-3 sm:flex-row sm:flex-wrap sm:items-center">
        <div className="relative w-full sm:max-w-xs sm:flex-1">
          <Search className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
          <Input
            value={qInput}
            onChange={(e) => setQInput(e.target.value)}
            placeholder="Search courses…"
            className="search-input border-input bg-background pl-9 focus-visible:border-ring focus-visible:ring-2 focus-visible:ring-ring/20 dark:bg-input/30"
          />
        </div>
        <div className="flex flex-wrap gap-1">
          {(["all", "PUBLISHED", "DRAFT", "REVIEW", "ARCHIVED"] as const).map((s) => (
            <Button
              key={s}
              size="sm"
              variant={status === s ? "default" : "outline"}
              onClick={() => {
                setStatus(s);
                if (s === "all") setVisibility("all");
                setPage(1);
              }}
              className="capitalize"
            >
              {s.toLowerCase()}
            </Button>
          ))}
        </div>
        <div className="flex items-center gap-1" aria-label="Filter courses by visibility">
          <span className="mr-1 text-xs text-muted-foreground">Visibility</span>
          {(["PUBLIC", "PRIVATE"] as const).map((v) => (
            <Button
              key={v}
              size="sm"
              variant={visibility === v ? "default" : "outline"}
              onClick={() => {
                setVisibility(v);
                setPage(1);
              }}
              className="capitalize"
            >
              {v.toLowerCase()}
            </Button>
          ))}
        </div>
        <div className="sm:ml-auto">
          <AdminRowsPerPage
            value={pageSize}
            onChange={(value) => {
              setPageSize(value);
              setPage(1);
            }}
          />
        </div>
      </div>

      <AdminTableCard>
          <Table>
            <TableHeader>
              <TableRow className={stickyHeaderRowClass}>
                <TableHead className={`pl-6 ${stickyHeaderCellClass}`}>Course</TableHead>
                <TableHead className={stickyHeaderCellClass}>Status</TableHead>
                <TableHead className={stickyHeaderCellClass}>Visibility</TableHead>
                <TableHead className={stickyHeaderCellClass}>Orgs</TableHead>
                <TableHead className={stickyHeaderCellClass}>Students</TableHead>
                <TableHead className={stickyHeaderCellClass}>Rating</TableHead>
                <TableHead className={stickyHeaderCellClass}>Price</TableHead>
                <TableHead className={stickyHeaderCellClass}>Revenue</TableHead>
                <TableHead className={`pr-6 ${stickyHeaderCellClass}`}></TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {courses?.map((c: InstructorCourseDto) => (
                <TableRow key={c.id}>
                  <TableCell className="pl-6">
                    <div className="flex items-center gap-3">
                      <CourseArt seed={c.thumbnail} title={c.title} className="h-10 w-16 shrink-0 rounded-md" iconSize={16} />
                      <div className="min-w-0">
                        <div className="truncate font-medium">{c.title}</div>
                        <div className="text-xs text-muted-foreground">
                          {c.instructor.name}
                          {c.ownerOrgId && <span className="ml-1.5 text-primary">· Organization course</span>}
                        </div>
                        <div className="text-[11px] text-muted-foreground">
                          Added {new Date(c.createdAt).toLocaleDateString()} · Updated {relativeDate(c.updatedAt)}
                        </div>
                      </div>
                    </div>
                  </TableCell>
                  <TableCell>
                    <Badge variant="outline" className={`capitalize ${c.archivedAt ? "text-muted-foreground" : (statusStyle[c.status as ApiStatus] ?? "")}`}>
                      {c.archivedAt ? "Archived" : c.status.toLowerCase()}
                    </Badge>
                  </TableCell>
                  <TableCell>
                    {c.visibility === "PRIVATE" ? (
                      <Badge variant="outline" className="border-primary/30 text-primary">
                        <Lock data-icon="inline-start" /> Private
                      </Badge>
                    ) : (
                      <Badge variant="outline" className="text-muted-foreground">
                        <Globe data-icon="inline-start" /> Public
                      </Badge>
                    )}
                  </TableCell>
                  <TableCell>
                    <CourseOrganizationsDialog
                      courseId={c.id}
                      courseTitle={c.title}
                      assignmentCount={c.orgAssignmentCount ?? 0}
                      ownedByOrg={!!c.ownerOrgId}
                    />
                  </TableCell>
                  <TableCell>{compactNumber(c.studentCount)}</TableCell>
                  <TableCell>{c.ratingAvg > 0 ? <Stars rating={c.ratingAvg} size={12} showValue /> : <span className="text-muted-foreground">—</span>}</TableCell>
                  <TableCell>{formatAud(c.basePriceCents / 100)}</TableCell>
                  <TableCell className="font-medium">{formatAud(c.revenueCents / 100).replace(".00", "")}</TableCell>
                  <TableCell className="pr-6 text-right">
                    <DropdownMenu>
                      <DropdownMenuTrigger render={<Button variant="ghost" size="icon-sm" />}><MoreHorizontal className="h-4 w-4" /></DropdownMenuTrigger>
                      <DropdownMenuContent align="end">
                        {c.status === "REVIEW" && (
                          <DropdownMenuItem
                            className="text-success"
                            onClick={() => publishMutation.mutate(c.id)}
                          >
                            <Rocket /> Approve &amp; publish
                          </DropdownMenuItem>
                        )}
                        <DropdownMenuItem render={<Link href={`/admin/courses/${c.id}/edit`} />}><Pencil /> Edit</DropdownMenuItem>
                        <DropdownMenuItem render={<Link href={`/admin/courses/${c.id}/quiz-submissions`} />}><ClipboardCheck /> Quiz/Final Exam submissions</DropdownMenuItem>
                        <DropdownMenuItem render={<Link href={`/courses/${c.slug}`} />}><Eye /> View</DropdownMenuItem>
                        {c.archivedAt ? (
                          <DropdownMenuItem onClick={() => restoreMutation.mutate(c.id)}><RotateCcw /> Restore to catalog</DropdownMenuItem>
                        ) : c.status === "PUBLISHED" ? (
                          <DropdownMenuItem onClick={() => setArchiveTarget(c)}><Archive /> Archive</DropdownMenuItem>
                        ) : null}
                        <DropdownMenuItem className="text-destructive" onClick={() => setDeleteTarget(c)}><Trash2 /> Delete</DropdownMenuItem>
                      </DropdownMenuContent>
                    </DropdownMenu>
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
      </AdminTableCard>

      {!isLoading && (
        <AdminPagination page={page} totalPages={totalPages} onPageChange={setPage} />
      )}

      <ReasonConfirmDialog
        open={!!deleteTarget}
        onOpenChange={(open) => { if (!open) setDeleteTarget(null); }}
        title={`Delete course "${deleteTarget?.title}"?`}
        description={checkingDeletion ? "Checking course history…" : deletionCheckFailed ? "Could not check course history. Try again later." : deletionImpact && !deletionImpact.canDelete ? `Cannot delete: ${deletionImpact.orders} orders, ${deletionImpact.enrollments} enrollments, ${deletionImpact.certificates} certificates, ${deletionImpact.reviews + deletionImpact.comments} reviews or comments, ${deletionImpact.coupons} coupons, ${deletionImpact.orgAssignments + deletionImpact.partnerAssignments + deletionImpact.campaigns} assignments or campaigns, ${deletionImpact.revisions} revisions. Archive this course instead.` : "Permanent deletion is available because this course has no orders, learners or other historical records. This cannot be undone."}
        reasonLabel="Reason for deletion"
        reasonPlaceholder="e.g. Violates content guidelines"
        pending={deleteMutation.isPending}
        confirmDisabled={!deletionImpact?.canDelete || checkingDeletion}
        onConfirm={async (reason) => {
          if (!deleteTarget || !deletionImpact?.canDelete) return;
          await deleteMutation.mutateAsync({ id: deleteTarget.id, reason });
        }}
      />
      <ReasonConfirmDialog
        open={!!archiveTarget}
        onOpenChange={(open) => { if (!open) setArchiveTarget(null); }}
        title={`Archive course "${archiveTarget?.title}"?`}
        description="This removes the course from discovery and stops new enrollments or purchases. Existing learners retain access, and order and certificate records remain available."
        reasonLabel="Reason for archiving"
        confirmLabel="Archive"
        pending={archiveMutation.isPending}
        onConfirm={async (reason) => {
          if (!archiveTarget) return;
          await archiveMutation.mutateAsync({ id: archiveTarget.id, reason });
        }}
      />
      </TabsContent>

      <TabsContent value="revision-requests" className="min-h-0 flex-1 overflow-y-auto"><RevisionRequestsTab /></TabsContent>
      <TabsContent value="quiz-reviews" className="min-h-0 flex-1 overflow-y-auto"><QuizReviewsTab /></TabsContent>
      <TabsContent value="deletion-requests" className="flex min-h-0 flex-1 flex-col gap-4">
        <DeletionRequestsTab
          onMutated={() => {
            void qc.invalidateQueries({ queryKey: ["admin", "course-deletion-requests"] });
            invalidate();
          }}
        />
      </TabsContent>
      </Tabs>
    </div>
  );
}
