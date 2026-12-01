"use client";

import Link from "next/link";
import { useMemo, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { api, partnerApi } from "@/lib/api/endpoints";
import { useMyDeliveryPartner } from "@/lib/api/delivery-partner-hooks";
import { PartnerMissingState, PartnerPageLoading, PartnerStatusState } from "../_components/partner-page-state";
import { CourseArt } from "@/components/shared/course-art";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Button } from "@/components/ui/button";
import {
  Table, TableBody, TableCell, TableHead, TableHeader, TableRow,
} from "@/components/ui/table";
import {
  Select, SelectContent, SelectItem, SelectTrigger, SelectValue,
} from "@/components/ui/select";
import { Search, Lock, Globe, BookOpen } from "lucide-react";
import { useDebouncedSearch } from "@/lib/use-debounced-value";
import {
  AdminPagination,
  AdminRowsPerPage,
  ADMIN_PAGE_SIZE_OPTIONS,
} from "@/app/admin/_components/admin-pagination";
import {
  AdminTableCard,
  stickyHeaderCellClass,
  stickyHeaderRowClass,
} from "@/app/admin/_components/admin-table";
import { ManageMembersDialog } from "./_components/manage-members-dialog";

const ALL_CATEGORIES = "ALL";
type SortKey = "title" | "seats" | "recent";

export default function PartnerCoursesPage() {
  const { data: partner, isLoading: partnerLoading } = useMyDeliveryPartner();
  const { data: assignments, isLoading: coursesLoading } = useQuery({
    queryKey: ["me", "delivery-partner", "courses"],
    queryFn: partnerApi.courses,
  });

  const [qInput, setQInput] = useState("");
  const q = useDebouncedSearch(qInput);
  const [category, setCategory] = useState(ALL_CATEGORIES);
  const [sort, setSort] = useState<SortKey>("recent");
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState<number>(ADMIN_PAGE_SIZE_OPTIONS[0]);
  const [publicSearchInput, setPublicSearchInput] = useState("");
  const publicSearch = useDebouncedSearch(publicSearchInput);
  const [publicPage, setPublicPage] = useState(1);
  const { data: publicCourses, isLoading: publicCoursesLoading, isError: publicCoursesError } = useQuery({
    queryKey: ["delivery-partner", "public-courses", publicSearch, publicPage],
    queryFn: () => api.courses({ visibility: "PUBLIC", q: publicSearch || undefined, page: publicPage, pageSize: 12 }),
    enabled: partner?.status === "APPROVED",
  });

  const all = useMemo(() => assignments ?? [], [assignments]);
  const categories = useMemo(
    () => [...new Set(all.map((a) => a.course.category))].sort(),
    [all],
  );

  const filtered = useMemo(() => {
    let rows = all;
    if (q) {
      const needle = q.toLowerCase();
      rows = rows.filter((a) => a.course.title.toLowerCase().includes(needle));
    }
    if (category !== ALL_CATEGORIES) {
      rows = rows.filter((a) => a.course.category === category);
    }
    // Unlimited (memberCap 0) assignments have no fill pressure — sort them
    // after every capped assignment, most-full first.
    const seatPressure = (a: (typeof rows)[number]) => (a.memberCap > 0 ? a.usedSeats / a.memberCap : 0);
    const sorted = [...rows];
    if (sort === "title") sorted.sort((a, b) => a.course.title.localeCompare(b.course.title));
    else if (sort === "seats") sorted.sort((a, b) => seatPressure(b) - seatPressure(a));
    else sorted.sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt));
    return sorted;
  }, [all, q, category, sort]);

  const totalPages = Math.max(1, Math.ceil(filtered.length / pageSize));
  const currentPage = Math.min(page, totalPages);
  const paged = filtered.slice((currentPage - 1) * pageSize, currentPage * pageSize);

  if (partnerLoading || coursesLoading) return <PartnerPageLoading />;
  if (!partner) return <PartnerMissingState />;
  if (partner.status !== "APPROVED") return <PartnerStatusState status={partner.status} />;

  return (
    <div className="space-y-6 p-6 md:p-8">
      <div>
        <h1 className="text-2xl font-bold tracking-tight">Courses</h1>
        <p className="text-muted-foreground">
          Preview public courses and manage courses assigned to you for redistribution.
        </p>
      </div>

      <h2 className="text-lg font-semibold">Assigned courses</h2>

      <div className="flex flex-col gap-2 sm:flex-row sm:flex-wrap sm:items-center">
        <div className="relative sm:max-w-xs sm:flex-1">
          <Search className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
          <Input value={qInput} onChange={(e) => { setQInput(e.target.value); setPage(1); }} placeholder="Search courses…" className="search-input border-input bg-background pl-9 focus-visible:border-ring focus-visible:ring-2 focus-visible:ring-ring/20 dark:bg-input/30" />
        </div>
        <Select value={category} onValueChange={(v) => { if (v) { setCategory(v); setPage(1); } }}>
          <SelectTrigger className="w-full sm:w-44"><SelectValue /></SelectTrigger>
          <SelectContent alignItemWithTrigger={false}>
            <SelectItem value={ALL_CATEGORIES}>All categories</SelectItem>
            {categories.map((c) => <SelectItem key={c} value={c}>{c}</SelectItem>)}
          </SelectContent>
        </Select>
        <Select value={sort} onValueChange={(v) => { if (v) { setSort(v as SortKey); setPage(1); } }}>
          <SelectTrigger className="w-full sm:w-44"><SelectValue /></SelectTrigger>
          <SelectContent alignItemWithTrigger={false}>
            <SelectItem value="recent">Recently assigned</SelectItem>
            <SelectItem value="title">Title (A–Z)</SelectItem>
            <SelectItem value="seats">Most seats used</SelectItem>
          </SelectContent>
        </Select>
        <div className="sm:ml-auto">
          <AdminRowsPerPage value={pageSize} onChange={(value) => { setPageSize(value); setPage(1); }} />
        </div>
      </div>

      {filtered.length === 0 ? (
        <Card>
          <CardContent className="py-12 text-center text-muted-foreground">
            {all.length === 0 ? (
              <div className="flex flex-col items-center gap-2">
                <BookOpen className="h-6 w-6" />
                No courses assigned yet — an admin assigns courses for you to redistribute.
              </div>
            ) : (
              "No courses match this search/filter."
            )}
          </CardContent>
        </Card>
      ) : (
        <>
          {/* Mobile card list */}
          <div className="space-y-3 sm:hidden">
            {paged.map((a) => (
              <Card key={a.id}>
                <CardContent className="space-y-3 p-4">
                  <div className="flex items-center gap-3">
                    <CourseArt seed={a.course.thumbnail} title={a.course.title} className="h-10 w-10 shrink-0 rounded-lg" />
                    <div className="min-w-0 flex-1">
                      <div className="truncate text-sm font-medium">{a.course.title}</div>
                      <div className="truncate text-xs text-muted-foreground">{a.course.category} · {a.course.level}</div>
                    </div>
                    {a.course.visibility === "PRIVATE" ? (
                      <Badge variant="outline" className="shrink-0 gap-1 border-primary/30 text-primary">
                        <Lock className="h-3 w-3" /> Private
                      </Badge>
                    ) : (
                      <Badge variant="outline" className="shrink-0 gap-1 text-muted-foreground">
                        <Globe className="h-3 w-3" /> Public
                      </Badge>
                    )}
                  </div>
                  <div className="flex items-center justify-between border-t border-border pt-3 text-sm">
                    <span className="text-muted-foreground">
                      {a.memberCap > 0 ? `${a.usedSeats} / ${a.memberCap} members` : `${a.usedSeats} members (unlimited)`}
                    </span>
                    <div className="flex flex-wrap justify-end gap-2">
                      <Button size="sm" variant="outline" render={<Link href={`/delivery-partner/courses/${encodeURIComponent(a.course.id)}`} />}>View course</Button>
                      <ManageMembersDialog assignment={a} />
                    </div>
                  </div>
                </CardContent>
              </Card>
            ))}
          </div>

          {/* Desktop table */}
          <div className="hidden sm:block">
            <AdminTableCard scrollClassName="overflow-x-auto">
              <Table>
                <TableHeader>
                  <TableRow className={stickyHeaderRowClass}>
                    <TableHead className={stickyHeaderCellClass}>Course</TableHead>
                    <TableHead className={stickyHeaderCellClass}>Visibility</TableHead>
                    <TableHead className={stickyHeaderCellClass}>Members</TableHead>
                    <TableHead className={`text-right ${stickyHeaderCellClass}`}>Manage</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {paged.map((a) => (
                    <TableRow key={a.id}>
                      <TableCell>
                        <div className="flex items-center gap-3">
                          <CourseArt seed={a.course.thumbnail} title={a.course.title} className="h-10 w-10 shrink-0 rounded-lg" />
                          <div className="min-w-0">
                            <div className="truncate text-sm font-medium">{a.course.title}</div>
                            <div className="truncate text-xs text-muted-foreground">{a.course.category} · {a.course.level}</div>
                          </div>
                        </div>
                      </TableCell>
                      <TableCell>
                        {a.course.visibility === "PRIVATE" ? (
                          <Badge variant="outline" className="gap-1 border-primary/30 text-primary">
                            <Lock className="h-3 w-3" /> Private
                          </Badge>
                        ) : (
                          <Badge variant="outline" className="gap-1 text-muted-foreground">
                            <Globe className="h-3 w-3" /> Public
                          </Badge>
                        )}
                      </TableCell>
                      <TableCell className="text-sm">
                        {a.memberCap > 0 ? `${a.usedSeats} / ${a.memberCap}` : `${a.usedSeats} (unlimited)`}
                      </TableCell>
                      <TableCell className="text-right">
                        <div className="flex justify-end gap-2">
                          <Button size="sm" variant="outline" render={<Link href={`/delivery-partner/courses/${encodeURIComponent(a.course.id)}`} />}>View course</Button>
                          <ManageMembersDialog assignment={a} />
                        </div>
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </AdminTableCard>
          </div>
        </>
      )}

      <AdminPagination page={currentPage} totalPages={totalPages} onPageChange={setPage} />

      <section className="space-y-4 border-t pt-6" aria-labelledby="public-courses-heading">
        <div>
          <h2 id="public-courses-heading" className="text-lg font-semibold">Public courses</h2>
          <p className="text-sm text-muted-foreground">Browse and preview published public courses. Only assigned courses can be shared with members.</p>
        </div>
        <div className="relative max-w-sm">
          <Search className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
          <Input value={publicSearchInput} onChange={(e) => { setPublicSearchInput(e.target.value); setPublicPage(1); }} placeholder="Search public courses…" aria-label="Search public courses" className="pl-9" />
        </div>
        {publicCoursesLoading ? (
          <p className="text-sm text-muted-foreground">Loading public courses…</p>
        ) : publicCoursesError ? (
          <p role="alert" className="text-sm text-destructive">Public courses could not be loaded. Please try again.</p>
        ) : publicCourses?.items.length ? (
          <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
            {publicCourses.items.map((course) => (
              <Card key={course.id} className="min-w-0">
                <CardContent className="flex min-w-0 items-center gap-3 p-4">
                  <CourseArt seed={course.thumbnail} title={course.title} className="h-12 w-12 shrink-0 rounded-lg" />
                  <div className="min-w-0 flex-1">
                    <div className="truncate text-sm font-medium" title={course.title}>{course.title}</div>
                    <div className="truncate text-xs text-muted-foreground">{course.category} · {course.level}</div>
                  </div>
                  <Button size="sm" variant="outline" render={<Link href={`/delivery-partner/courses/${encodeURIComponent(course.id)}`} />}>View</Button>
                </CardContent>
              </Card>
            ))}
          </div>
        ) : (
          <p className="text-sm text-muted-foreground">No public courses match this search.</p>
        )}
        {publicCourses && publicCourses.totalPages > 1 && (
          <AdminPagination page={publicPage} totalPages={publicCourses.totalPages} onPageChange={setPublicPage} />
        )}
      </section>
    </div>
  );
}
