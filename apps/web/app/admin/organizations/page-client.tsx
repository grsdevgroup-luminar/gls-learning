"use client";

import { useEffect, useState } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { orgApi } from "@/lib/api/endpoints";
import { formatPlanDate, type OrganizationDto, type CreateOrganizationResultDto } from "@grslearning/shared";
import { Card, CardContent } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Badge } from "@/components/ui/badge";
import { Skeleton } from "@/components/ui/skeleton";
import {
  Table, TableBody, TableCell, TableHead, TableHeader, TableRow,
} from "@/components/ui/table";
import {
  Dialog, DialogContent, DialogHeader, DialogTitle, DialogTrigger,
} from "@/components/ui/dialog";
import { Building2, Users, BookOpen, Plus, Search, Loader2, Trash2 } from "lucide-react";
import { ConfirmDialog } from "@/components/shared/confirm-dialog";
import { CollapsibleStats } from "@/components/shared/collapsible-stats";
import { toast } from "sonner";
import { useDebouncedSearch } from "@/lib/use-debounced-value";
import { getApiErrorMessage } from "@/lib/api/errors";
import { PlanDialog } from "./plan-dialog";
import { CredentialsPanel } from "./credentials-panel";
import { ApplicationsPanel, ORG_APPLICATIONS_KEY } from "./applications-panel";
import { ManageOrgCoursesDialog } from "@/components/shared/manage-org-courses-dialog";
import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar";
import { initials } from "@/lib/format";

const statusColors: Record<string, string> = {
  ACTIVE: "text-success",
  TRIAL: "text-warning",
  SUSPENDED: "text-destructive",
};

const EMPTY_FORM = { name: "", domain: "", adminEmail: "", adminName: "", applicationId: "" };

export default function AdminOrganizations() {
  const qc = useQueryClient();
  const [qInput, setQInput] = useState("");
  const q = useDebouncedSearch(qInput);
  const [createOpen, setCreateOpen] = useState(false);
  const [form, setForm] = useState(EMPTY_FORM);
  const [credentials, setCredentials] = useState<CreateOrganizationResultDto | null>(null);
  const [deleting, setDeleting] = useState<OrganizationDto | null>(null);

  const { data: orgs = [], isLoading } = useQuery<OrganizationDto[]>({
    queryKey: ["admin-organizations"],
    queryFn: orgApi.list,
  });

  // Custom plan notifications link here with ?plan=<org id>, which opens that
  // organization's Plan window. The list may be out of date, so it opens only
  // after a reload.
  const router = useRouter();
  const linkedOrgId = useSearchParams().get("plan");
  const [reloadedFor, setReloadedFor] = useState<string | null>(null);
  const linkedOrg = linkedOrgId && reloadedFor === linkedOrgId ? orgs.find((o) => o.id === linkedOrgId) : undefined;
  useEffect(() => {
    if (!linkedOrgId) return;
    let current = true;
    void qc.invalidateQueries({ queryKey: ["admin-organizations"] }).then(() => {
      if (current) setReloadedFor(linkedOrgId);
    });
    return () => {
      current = false;
      setReloadedFor(null);
    };
  }, [linkedOrgId, qc]);

  const createMutation = useMutation({
    mutationFn: orgApi.create,
    onSuccess: (result) => {
      qc.invalidateQueries({ queryKey: ["admin-organizations"] });
      qc.invalidateQueries({ queryKey: ORG_APPLICATIONS_KEY });
      setForm(EMPTY_FORM);
      setCreateOpen(false);
      setCredentials(result);
    },
    onError: (error) => {
      toast.error(getApiErrorMessage(error));
    },
  });

  const deleteMutation = useMutation({
    mutationFn: (org: OrganizationDto) => orgApi.remove(org.id),
    onSuccess: (_, org) => {
      qc.invalidateQueries({ queryKey: ["admin-organizations"] });
      toast("Organization deleted", { description: org.name });
      setDeleting(null);
    },
    onError: (error) => toast.error(getApiErrorMessage(error)),
  });

  const filtered = orgs?.filter(
    (o) => !q || `${o.name} ${o.domain ?? ""} ${o.adminEmail}`.toLowerCase().includes(q.toLowerCase()),
  );

  const stats = [
    { icon: Building2, label: "Total orgs", value: orgs.length },
    { icon: Building2, label: "Active", value: orgs?.filter((o) => o.status === "ACTIVE").length ?? 0 },
    { icon: Users, label: "Total members", value: orgs?.reduce((s, o) => s + o.usedSeats, 0) ?? 0 },
    { icon: BookOpen, label: "Course assignments", value: orgs?.reduce((s, o) => s + o.assignedCourseCount, 0) ?? 0 },
    { icon: BookOpen, label: "Org-authored courses", value: orgs?.reduce((s, o) => s + (o.courseUsage?.courses ?? 0), 0) ?? 0 },
    { icon: BookOpen, label: "Org-authored minutes", value: orgs?.reduce((s, o) => s + (o.courseUsage?.minutes ?? 0), 0) ?? 0 },
  ];

  if (isLoading) {
    return (
      <div className="space-y-6 p-6 md:p-8">
        <Skeleton className="h-8 w-48" />
        <div className="grid grid-cols-2 gap-4 lg:grid-cols-4">
          {Array.from({ length: 4 }).map((_, i) => <Skeleton key={i} className="h-20 rounded-xl" />)}
        </div>
        <Skeleton className="h-64 rounded-xl" />
      </div>
    );
  }

  return (
    <div className="space-y-6 p-6 md:p-8">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold tracking-tight">Organizations</h1>
          <p className="text-muted-foreground">Manage B2B company accounts and their private course access.</p>
        </div>
        <Dialog open={createOpen} onOpenChange={(open) => { setCreateOpen(open); if (!open && form.applicationId) setForm(EMPTY_FORM); }}>
          <DialogTrigger render={<Button />}>
            <Plus className="h-4 w-4" /> New organization
          </DialogTrigger>
          <DialogContent className="sm:max-w-sm">
            <DialogHeader>
              <DialogTitle>{form.applicationId ? "Approve application" : "Create organization"}</DialogTitle>
            </DialogHeader>
            <div className="mt-2 space-y-3">
              {[
                { id: "name", label: "Organization name", placeholder: "TechCorp Inc." },
                { id: "domain", label: "Email domain (optional)", placeholder: "techcorp.io" },
                { id: "adminEmail", label: "Admin email", placeholder: "admin@techcorp.io" },
              ].map((f) => (
                <div key={f.id} className="space-y-1">
                  <Label htmlFor={f.id}>{f.label}</Label>
                  <Input
                    id={f.id}
                    placeholder={f.placeholder}
                    value={form[f.id as keyof typeof form]}
                    onChange={(e) => setForm((p) => ({ ...p, [f.id]: e.target.value }))}
                  />
                </div>
              ))}
              <p className="text-xs text-muted-foreground">
                New organizations start on the Free plan — change it later under Plan. The URL slug is generated automatically. The admin signs in with this email using a one-time code — no password to share.
              </p>
              <div className="flex justify-end gap-2 pt-2">
                <Button variant="outline" onClick={() => setCreateOpen(false)}>Cancel</Button>
                <Button
                  disabled={!form.name.trim() || !form.adminEmail.trim() || createMutation.isPending}
                  onClick={() => {
                    createMutation.mutate({
                      name: form.name.trim(),
                      domain: form.domain.trim() || undefined,
                      adminEmail: form.adminEmail.trim(),
                      adminName: form.adminName || undefined,
                      applicationId: form.applicationId || undefined,
                    });
                  }}
                >
                  {createMutation.isPending && <Loader2 className="animate-spin" />}
                  {createMutation.isPending ? "Creating…" : form.applicationId ? "Approve & create" : "Create"}
                </Button>
              </div>
            </div>
          </DialogContent>
        </Dialog>
      </div>

      <ApplicationsPanel
        onReview={(a) => {
          setForm({ ...EMPTY_FORM, name: a.orgName, adminEmail: a.email, adminName: a.name, applicationId: a.id });
          setCreateOpen(true);
        }}
      />

      <CollapsibleStats
        summary={`${stats[0].value} orgs · ${stats[1].value} active · ${stats[2].value} members · ${stats[3].value} assignments`}
      >
        <div className="grid grid-cols-2 gap-4 lg:grid-cols-3">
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
      </CollapsibleStats>

      <div className="relative sm:max-w-xs">
        <Search className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
        <Input value={qInput} onChange={(e) => setQInput(e.target.value)} placeholder="Search organizations…" className="search-input border-input bg-background pl-9 focus-visible:border-ring focus-visible:ring-2 focus-visible:ring-ring/20 dark:bg-input/30" />
      </div>

      <Card>
        <CardContent className="p-0">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Organization</TableHead>
                <TableHead>Domain</TableHead>
                <TableHead>Plan</TableHead>
                <TableHead>Seats</TableHead>
                <TableHead>Courses</TableHead>
                <TableHead>Uploads</TableHead>
                <TableHead>Status</TableHead>
                <TableHead>Created</TableHead>
                <TableHead />
              </TableRow>
            </TableHeader>
            <TableBody>
              {filtered.length === 0 ? (
                <TableRow>
                  <TableCell colSpan={9} className="py-12 text-center text-muted-foreground">No organizations found.</TableCell>
                </TableRow>
              ) : (
                filtered?.map((o) => (
                  <TableRow key={o.id}>
                    <TableCell>
                      <div className="flex min-w-0 items-center gap-2">
                        <Avatar className="size-8 shrink-0">
                          {o.adminAvatar && <AvatarImage src={o.adminAvatar} alt="" />}
                          <AvatarFallback className="text-xs">
                            {initials(o.adminName ?? o.adminEmail)}
                          </AvatarFallback>
                        </Avatar>
                        <div className="min-w-0">
                          <div className="truncate font-medium">{o.name}</div>
                          <div className="truncate text-xs text-muted-foreground">{o.adminEmail}</div>
                        </div>
                      </div>
                    </TableCell>
                    <TableCell className="text-sm text-muted-foreground">{o.domain ?? "—"}</TableCell>
                    <TableCell className="text-sm">
                      {o.planName}
                      {o.customPlanRequestedAt && (
                        <Badge variant="outline" className="ml-1.5 border-warning/40 text-warning">Custom plan requested</Badge>
                      )}
                      {o.planPeriodEnd && (
                        <div className="text-xs text-muted-foreground">
                          until {formatPlanDate(o.planPeriodEnd)}
                        </div>
                      )}
                    </TableCell>
                    <TableCell className="text-sm">
                      {o.usedSeats} / {o.seatCount}
                      <span className="ml-1.5 text-xs text-muted-foreground">
                        ({o.totalInvitesSent} invited)
                      </span>
                      {o.requestedSeats != null && o.requestedSeats > o.seatCount && (
                        <div className="text-xs text-muted-foreground">requested {o.requestedSeats}</div>
                      )}
                    </TableCell>
                    <TableCell className="text-sm">{o.assignedCourseCount}</TableCell>
                    <TableCell className="text-sm">
                      {o.courseUploadEnabled ? (
                        <>
                          {o.courseUsage?.courses ?? 0} / {o.courseLimit} courses
                          <div className="text-xs text-muted-foreground">
                            {o.courseUsage?.minutes ?? 0} / {o.courseMinutesLimit} min · {o.courseUsage?.publishedCourses ?? 0} published
                          </div>
                        </>
                      ) : (
                        <span className="text-muted-foreground">Off</span>
                      )}
                    </TableCell>
                    <TableCell>
                      <Badge variant="outline" className={statusColors[o.status] ?? ""}>
                        {o.status.charAt(0) + o.status.slice(1).toLowerCase()}
                      </Badge>
                    </TableCell>
                    <TableCell className="text-sm text-muted-foreground">
                      {new Date(o.createdAt).toLocaleDateString()}
                    </TableCell>
                    <TableCell>
                      <div className="flex justify-end gap-1">
                        <ManageOrgCoursesDialog orgId={o.id} orgName={o.name} />
                        <PlanDialog org={o} />
                        <Button
                          variant="ghost"
                          size="icon-sm"
                          className="text-destructive hover:text-destructive"
                          onClick={() => setDeleting(o)}
                          aria-label={`Delete ${o.name}`}
                        >
                          <Trash2 className="h-4 w-4" />
                        </Button>
                      </div>
                    </TableCell>
                  </TableRow>
                ))
              )}
            </TableBody>
          </Table>
        </CardContent>
      </Card>

      <ConfirmDialog
        open={!!deleting}
        onOpenChange={(open) => !open && setDeleting(null)}
        title={`Delete ${deleting?.name ?? "organization"}?`}
        description="This permanently removes the organization, its memberships, pending invitations and course assignments. Members keep their own accounts. This can't be undone."
        pending={deleteMutation.isPending}
        onConfirm={async () => {
          if (deleting) await deleteMutation.mutateAsync(deleting).catch(() => undefined);
        }}
      />

      {linkedOrg && (
        <PlanDialog
          key={linkedOrg.id}
          org={linkedOrg}
          onLinkedClose={() => router.replace("/admin/organizations", { scroll: false })}
        />
      )}

      <CredentialsPanel result={credentials} onClose={() => setCredentials(null)} />
    </div>
  );
}
