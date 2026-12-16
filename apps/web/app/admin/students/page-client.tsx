"use client";

import { useEffect, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { getApiErrorMessage } from "@/lib/api/errors";
import { ConfirmDialog } from "@/components/shared/confirm-dialog";
import { adminApi, type AdminStudentDto } from "@/lib/api/endpoints";
import { initials, formatAud } from "@/lib/format";
import { Card, CardContent } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Badge } from "@/components/ui/badge";
import { Avatar, AvatarFallback } from "@/components/ui/avatar";
import {
  Table, TableBody, TableCell, TableHead, TableHeader, TableRow,
} from "@/components/ui/table";
import { Search, Users, UserCheck, Clock, Eye, Trash2, Ban, RotateCcw } from "lucide-react";
import { CollapsibleStats } from "@/components/shared/collapsible-stats";
import { useDebouncedSearch } from "@/lib/use-debounced-value";
import { flagFor, formatCountry } from "@/lib/countries";
import { AdminStudentDetailDialog } from "@/components/shared/admin-student-detail-dialog";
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

type StatusKey = "ACTIVE" | "IDLE";

const statusBadge: Record<StatusKey, { label: string; cls: string }> = {
  ACTIVE: { label: "Active", cls: "text-success" },
  IDLE: { label: "Idle", cls: "text-warning" },
};

export default function AdminStudents() {
  const [qInput, setQInput] = useState("");
  const q = useDebouncedSearch(qInput);
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState<number>(ADMIN_PAGE_SIZE_OPTIONS[0]);
  const [selectedStudentId, setSelectedStudentId] = useState<string | null>(null);
  const [deleting, setDeleting] = useState<AdminStudentDto | null>(null);
  const [suspending, setSuspending] = useState<AdminStudentDto | null>(null);
  const qc = useQueryClient();
  const toggleSuspend = useMutation({
    mutationFn: (s: AdminStudentDto) =>
      s.suspended ? adminApi.unsuspendUser(s.id) : adminApi.suspendUser(s.id),
    onSuccess: (_, s) => {
      qc.invalidateQueries({ queryKey: ["admin", "students"] });
      toast(s.suspended ? "Student reactivated" : "Student suspended", { description: s.name });
      setSuspending(null);
    },
    onError: (err) => toast.error(getApiErrorMessage(err)),
  });
  const deleteStudent = useMutation({
    mutationFn: (s: AdminStudentDto) => adminApi.deleteUser(s.id),
    onSuccess: (_, s) => {
      qc.invalidateQueries({ queryKey: ["admin", "students"] });
      toast("Student deleted", { description: s.name });
      setDeleting(null);
    },
    onError: (err) => toast.error(getApiErrorMessage(err)),
  });

  // Reset to the first page after the debounced query changes.
  useEffect(() => {
    setPage(1);
  }, [q]);

  const { data: studentPage, isLoading, error } = useQuery({
    queryKey: ["admin", "students", q, page, pageSize],
    queryFn: () => adminApi.students({ q: q || undefined, page, pageSize }),
  });
  const { data: statsData } = useQuery({
    queryKey: ["admin", "students", "stats"],
    queryFn: adminApi.studentStats,
  });

  const list = studentPage?.items ?? [];
  const totalPages = studentPage?.totalPages ?? 1;

  useEffect(() => {
    if (studentPage && page > studentPage.totalPages) setPage(studentPage.totalPages);
  }, [studentPage, page]);

  const stats = statsData
    ? [
        { icon: Users, label: "Total students", value: statsData.total },
        { icon: UserCheck, label: "Active", value: statsData.active },
        { icon: Clock, label: "Idle", value: statsData.idle },
      ]
    : [];

  return (
    <div className="flex flex-col space-y-6 p-6 md:p-8 lg:h-screen lg:overflow-hidden">
      <div className="shrink-0">
        <h1 className="text-2xl font-bold tracking-tight">Students</h1>
        <p className="text-muted-foreground">Monitor student engagement.</p>
      </div>

      {/* Stat cards */}
      <CollapsibleStats
        summary={
          statsData
            ? `${statsData.total} total · ${statsData.active} active · ${statsData.idle} idle`
            : "Loading stats…"
        }
      >
        {isLoading ? (
          <div className="grid grid-cols-1 gap-4 shrink-0 sm:grid-cols-3">
            {[...Array(3)].map((_, i) => (
              <Card key={i}>
                <CardContent className="flex items-center gap-3 pt-6">
                  <div className="h-10 w-10 animate-pulse rounded-xl bg-muted" />
                  <div className="space-y-1.5">
                    <div className="h-7 w-12 animate-pulse rounded bg-muted" />
                    <div className="h-3 w-24 animate-pulse rounded bg-muted" />
                  </div>
                </CardContent>
              </Card>
            ))}
          </div>
        ) : (
          <div className="grid grid-cols-1 gap-4 shrink-0 sm:grid-cols-3">
            {stats.map((s) => (
              <Card key={s.label}>
                <CardContent className="flex items-center gap-3 pt-6">
                  <div className="grid h-10 w-10 place-items-center rounded-xl bg-primary/10 text-primary">
                    <s.icon className="h-5 w-5" />
                  </div>
                  <div>
                    <div className="text-2xl font-bold leading-none">{s.value}</div>
                    <div className="text-xs text-muted-foreground">{s.label}</div>
                  </div>
                </CardContent>
              </Card>
            ))}
          </div>
        )}
      </CollapsibleStats>

      {/* Search and Rows per page controls */}
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between shrink-0">
        <div className="relative sm:max-w-xs sm:flex-1">
          <Search className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
          <Input
            value={qInput}
            onChange={(e) => setQInput(e.target.value)}
            placeholder="Search students…"
            className="search-input border-input bg-background pl-9 focus-visible:border-ring focus-visible:ring-2 focus-visible:ring-ring/20 dark:bg-input/30"
          />
        </div>
        <AdminRowsPerPage
          value={pageSize}
          onChange={(value) => {
            setPageSize(value);
            setPage(1);
          }}
        />
      </div>

      {error && (
        <p className="text-sm text-destructive shrink-0">Failed to load students.</p>
      )}

      <AdminTableCard className="lg:min-h-0 lg:flex-1" scrollClassName="max-h-[70vh] lg:h-full lg:max-h-none">
          <Table>
            <TableHeader>
              <TableRow className={stickyHeaderRowClass}>
                <TableHead className={`pl-6 ${stickyHeaderCellClass}`}>Student</TableHead>
                <TableHead className={stickyHeaderCellClass}>Country</TableHead>
                <TableHead className={stickyHeaderCellClass}>Courses</TableHead>
                <TableHead className={stickyHeaderCellClass}>Total spent</TableHead>
                <TableHead className={stickyHeaderCellClass}>Joined</TableHead>
                <TableHead className={stickyHeaderCellClass}>Status</TableHead>
                <TableHead className={`pr-6 ${stickyHeaderCellClass}`}></TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {isLoading
                ? [...Array(5)].map((_, i) => (
                    <TableRow key={i}>
                      {[...Array(7)].map((__, j) => (
                        <TableCell key={j} className={j === 0 ? "pl-6" : j === 6 ? "pr-6" : ""}>
                          <div className="h-4 w-full animate-pulse rounded bg-muted" />
                        </TableCell>
                      ))}
                    </TableRow>
                  ))
                : list.map((s) => (
                    <StudentRow
                      key={s.id}
                      student={s}
                      onViewProfile={() => setSelectedStudentId(s.id)}
                      onDelete={() => setDeleting(s)}
                      onToggleSuspend={() => setSuspending(s)}
                    />
                  ))}
            </TableBody>
          </Table>
      </AdminTableCard>

      {/* Footer Pagination */}
      {studentPage && (
        <div className="shrink-0 pt-2">
          <AdminPagination page={page} totalPages={totalPages} onPageChange={setPage} />
        </div>
      )}

      <ConfirmDialog
        open={!!suspending}
        onOpenChange={(open) => !open && setSuspending(null)}
        title={suspending?.suspended ? `Reactivate ${suspending.name}?` : `Suspend ${suspending?.name ?? "student"}?`}
        description={
          suspending?.suspended
            ? "They'll be able to sign in and use their courses again."
            : "They'll be signed out and blocked from signing in until you reactivate them. Their enrollments, orders and progress are kept."
        }
        confirmLabel={suspending?.suspended ? "Reactivate" : "Suspend"}
        pendingLabel={suspending?.suspended ? "Reactivating..." : "Suspending..."}
        pending={toggleSuspend.isPending}
        onConfirm={async () => {
          if (suspending) await toggleSuspend.mutateAsync(suspending).catch(() => undefined);
        }}
      />

      <ConfirmDialog
        open={!!deleting}
        onOpenChange={(open) => !open && setDeleting(null)}
        title={`Delete ${deleting?.name ?? "student"}?`}
        description="This permanently deletes the account with its enrollments, reviews and comments. Students with orders can't be deleted — suspend them instead. This can't be undone."
        pending={deleteStudent.isPending}
        onConfirm={async () => {
          if (deleting) await deleteStudent.mutateAsync(deleting).catch(() => undefined);
        }}
      />

      <AdminStudentDetailDialog
        studentId={selectedStudentId}
        open={Boolean(selectedStudentId)}
        onOpenChange={(open) => {
          if (!open) setSelectedStudentId(null);
        }}
      />
    </div>
  );
}

function StudentRow({
  student,
  onViewProfile,
  onDelete,
  onToggleSuspend,
}: {
  student: AdminStudentDto;
  onViewProfile: () => void;
  onDelete: () => void;
  onToggleSuspend: () => void;
}) {
  const badge = student.suspended
    ? { label: "Suspended", cls: "text-destructive" }
    : statusBadge[student.status as StatusKey] ?? { label: student.status, cls: "" };

  return (
    <TableRow>
      <TableCell className="pl-6">
        <div className="flex items-center gap-3">
          <Avatar className="h-9 w-9">
            <AvatarFallback className="text-xs">{initials(student.name)}</AvatarFallback>
          </Avatar>
          <div className="min-w-0">
            <div className="font-medium">{student.name}</div>
            <div className="text-xs text-muted-foreground">{student.email}</div>
          </div>
        </div>
      </TableCell>
      <TableCell className="text-sm">
        {student.country ? (
          <span className="inline-flex items-center gap-1.5">
            <span>{flagFor(student.country)}</span>
            {formatCountry(student.country)}
          </span>
        ) : (
          "—"
        )}
      </TableCell>
      <TableCell>{student.enrollments}</TableCell>
      <TableCell className="text-sm">{formatAud(student.totalSpentCents / 100).replace(".00", "")}</TableCell>
      <TableCell className="text-sm text-muted-foreground">
        {new Date(student.joinedAt).toLocaleDateString()}
      </TableCell>
      <TableCell>
        <Badge variant="outline" className={badge.cls}>{badge.label}</Badge>
      </TableCell>
      <TableCell className="pr-6 text-right">
        <div className="flex justify-end gap-2">
          <Button variant="ghost" size="sm" onClick={onViewProfile}>
            <Eye className="h-4 w-4" /> View profile
          </Button>
          <Button variant="ghost" size="sm" onClick={onToggleSuspend}>
            {student.suspended ? (
              <><RotateCcw className="h-4 w-4" /> Reactivate</>
            ) : (
              <><Ban className="h-4 w-4" /> Suspend</>
            )}
          </Button>
          <Button
            variant="ghost"
            size="icon-sm"
            className="text-destructive hover:text-destructive"
            onClick={onDelete}
            aria-label={`Delete ${student.name}`}
          >
            <Trash2 className="h-4 w-4" />
          </Button>
        </div>
      </TableCell>
    </TableRow>
  );
}

