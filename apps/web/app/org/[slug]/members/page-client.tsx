"use client";

import { useState } from "react";
import Link from "next/link";
import { useParams } from "next/navigation";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import type { OrgMemberDto } from "@grslearning/shared";
import { orgApi } from "@/lib/api/endpoints";
import { useSession } from "@/lib/api/session";
import { getApiErrorMessage } from "@/lib/api/errors";
import { initials, relativeDate } from "@/lib/format";
import { ReasonConfirmDialog } from "@/components/shared/reason-confirm-dialog";
import { Card, CardContent } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Badge } from "@/components/ui/badge";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Avatar, AvatarFallback } from "@/components/ui/avatar";
import {
  Table, TableBody, TableCell, TableHead, TableHeader, TableRow,
} from "@/components/ui/table";
import {
  Dialog, DialogContent, DialogHeader, DialogTitle, DialogTrigger,
} from "@/components/ui/dialog";
import { StudentProfileDialog } from "@/components/shared/student-profile-dialog";
import { UserPlus, Trash2, Search, Users, MailPlus, X, Eye, Loader2 } from "lucide-react";
import { toast } from "sonner";
import { useDebouncedSearch } from "@/lib/use-debounced-value";

const STAFF_TITLES = ["Manager", "Admin", "Coordinator"];
/** Lets the owner type a role that isn't in the list. */
const OTHER_TITLE = "Other";

const roleLabel = (m: Pick<OrgMemberDto, "role" | "title">) =>
  m.role === "ADMIN" ? "super admin" : m.title ?? m.role.toLowerCase();

export default function OrgMembers() {
  const params = useParams<{ slug: string }>();
  const qc = useQueryClient();
  const [qInput, setQInput] = useState("");
  const q = useDebouncedSearch(qInput);
  const [inviteOpen, setInviteOpen] = useState(false);
  const [email, setEmail] = useState("");
  // Team mode invites a STAFF user labelled with `staffTitle`.
  const [teamMode, setTeamMode] = useState(false);
  const [staffTitle, setStaffTitle] = useState("");
  const [customTitle, setCustomTitle] = useState(false);
  const { user } = useSession();
  const [selectedMemberId, setSelectedMemberId] = useState<string | null>(null);

  const { data: org } = useQuery({
    queryKey: ["org", params.slug],
    queryFn: () => orgApi.bySlug(params.slug),
    enabled: !!params.slug,
  });
  const { data: invitations } = useQuery({
    queryKey: ["org", org?.id, "invitations"],
    queryFn: () => orgApi.invitations(org!.id),
    enabled: !!org?.id,
  });
  const {
    data: selectedProfile,
    isLoading: isProfileLoading,
    error: profileError,
  } = useQuery({
    queryKey: ["org", org?.id, "member-profile", selectedMemberId],
    queryFn: () => orgApi.memberProfile(org!.id, selectedMemberId!),
    enabled: !!org?.id && !!selectedMemberId,
  });

  const refresh = () => {
    void qc.invalidateQueries({ queryKey: ["org", params.slug] });
    void qc.invalidateQueries({ queryKey: ["org", org?.id, "invitations"] });
  };

  const inviteMutation = useMutation({
    mutationFn: () => orgApi.invite(org!.id, email.trim(), teamMode ? staffTitle.trim() : undefined),
    onSuccess: () => {
      toast.success(`Invited ${email}`, { description: "They'll get access when they claim the invite." });
      setEmail("");
      setStaffTitle("");
      setCustomTitle(false);
      setInviteOpen(false);
      refresh();
    },
    onError: (err) => toast.error(getApiErrorMessage(err)),
  });

  const removeMutation = useMutation({
    mutationFn: ({ memberId, reason }: { memberId: string; reason: string }) =>
      orgApi.removeMember(org!.id, memberId, reason),
    onSuccess: () => {
      toast.success("Member removed");
      refresh();
    },
    onError: (err) => toast.error(getApiErrorMessage(err)),
  });

  const cancelInviteMutation = useMutation({
    mutationFn: (inviteId: string) => orgApi.cancelInvitation(org!.id, inviteId),
    onSuccess: () => {
      toast.success("Invitation cancelled");
      refresh();
    },
    onError: (err) => toast.error(getApiErrorMessage(err)),
  });

  if (!org) return null;
  // Team (STAFF) users get a read-only view; only the owner manages people.
  const staff = org.members.some((m) => m.userId === user?.id && m.role === "STAFF");
  const teamCount =
    org.members.filter((m) => m.role === "STAFF").length +
    (invitations ?? []).filter((i) => i.role === "STAFF").length;
  const teamFull = teamCount >= org.staffLimit;

  const pausedCount = org.members.filter((m) => m.seatPaused).length;

  const filtered = org.members.filter(
    (m) => !q || `${m.name} ${m.email}`.toLowerCase().includes(q.toLowerCase()),
  );

  return (
    <div className="space-y-6 p-6 md:p-8">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold tracking-tight">Members</h1>
          <p className="text-muted-foreground">
            {org.usedSeats} of {org.seatCount} seats used · {teamCount} of {org.staffLimit} team users.
          </p>
        </div>
        {!staff && <Dialog open={inviteOpen} onOpenChange={setInviteOpen}>
          <DialogTrigger render={<Button />}>
            <UserPlus /> Invite member
          </DialogTrigger>
          <DialogContent className="sm:max-w-sm">
            <DialogHeader>
              <DialogTitle>Invite a member</DialogTitle>
            </DialogHeader>
            <div className="mt-2 space-y-4">
              <div className="grid grid-cols-2 gap-2">
                <Button variant={teamMode ? "outline" : "default"} onClick={() => setTeamMode(false)}>Learner</Button>
                <Button variant={teamMode ? "default" : "outline"} onClick={() => setTeamMode(true)} disabled={teamFull}>
                  Team user
                </Button>
              </div>
              {teamMode && (
                <div className="flex flex-col gap-2.5">
                  <Label htmlFor="org-staff-title">Role name</Label>
                  <Select
                    value={customTitle ? OTHER_TITLE : staffTitle || null}
                    onValueChange={(value) => {
                      setCustomTitle(value === OTHER_TITLE);
                      setStaffTitle(value && value !== OTHER_TITLE ? value : "");
                    }}
                  >
                    <SelectTrigger id="org-staff-title" className="w-full">
                      <SelectValue placeholder="Choose a role" />
                    </SelectTrigger>
                    <SelectContent alignItemWithTrigger={false}>
                      {STAFF_TITLES.map((title) => (
                        <SelectItem key={title} value={title}>{title}</SelectItem>
                      ))}
                      <SelectItem value={OTHER_TITLE}>{OTHER_TITLE}</SelectItem>
                    </SelectContent>
                  </Select>
                  {customTitle && (
                    <Input
                      autoFocus
                      aria-label="Custom role name"
                      maxLength={40}
                      placeholder="Type the role name"
                      value={staffTitle}
                      onChange={(e) => setStaffTitle(e.target.value)}
                    />
                  )}
                  <p className="text-xs text-muted-foreground">
                    Team users can view the portal but can&apos;t invite, edit or remove people.
                  </p>
                </div>
              )}
              <div className="flex flex-col gap-2.5">
                <Label htmlFor="org-member-invite-email">Email address</Label>
                <Input
                  id="org-member-invite-email"
                  type="email"
                  placeholder="colleague@company.com"
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                />
              </div>
              <div className="flex justify-end gap-2">
                <Button variant="outline" onClick={() => setInviteOpen(false)}>Cancel</Button>
                <Button
                  onClick={() => inviteMutation.mutate()}
                  disabled={!email.trim() || (teamMode && (!staffTitle.trim() || teamFull)) || inviteMutation.isPending}
                >
                  {inviteMutation.isPending && <Loader2 className="animate-spin" />}
                  {inviteMutation.isPending ? "Sending…" : "Send invite"}
                </Button>
              </div>
            </div>
          </DialogContent>
        </Dialog>}
      </div>

      <div className="flex gap-3">
        <div className="relative flex-1 sm:max-w-xs">
          <Search className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
          <Input value={qInput} onChange={(e) => setQInput(e.target.value)} placeholder="Search members…" className="search-input border-input bg-background pl-9 focus-visible:border-ring focus-visible:ring-2 focus-visible:ring-ring/20 dark:bg-input/30" />
        </div>
      </div>

      {pausedCount > 0 && (
        <div className="rounded-lg border border-warning/40 bg-warning/10 px-4 py-3 text-sm">
          <p className="font-medium">
            {pausedCount} {pausedCount === 1 ? "learner is" : "learners are"} paused
          </p>
          <p className="mt-0.5 text-muted-foreground">
            Your plan includes {org.seatCount} seats, so learners who joined after the first {org.seatCount} can&apos;t open
            your courses right now. Their progress and certificates are kept.{" "}
            {staff ? (
              "Ask your organization owner to upgrade to restore their access."
            ) : (
              <>
                <Link href={`/org/${params.slug}/billing`} className="font-medium text-primary underline-offset-4 hover:underline">
                  Upgrade your plan
                </Link>{" "}
                to restore their access automatically.
              </>
            )}
          </p>
        </div>
      )}

      {(invitations ?? []).length > 0 && (
        <Card>
          <CardContent className="divide-y p-0">
            {(invitations ?? []).map((inv) => (
              <div key={inv.id} className="flex items-start gap-3 px-4 py-3 text-sm">
                <MailPlus className="mt-0.5 h-4 w-4 shrink-0 text-warning" />
                <div className="min-w-0 flex-1 break-words">
                  <span className="font-medium">{inv.email}</span>{" "}
                  <span className="text-xs text-muted-foreground">
                    · pending {inv.title ?? inv.role.toLowerCase()} invite
                  </span>
                </div>
                {!staff && <Button
                  variant="ghost"
                  size="icon-sm"
                  className="shrink-0 text-muted-foreground hover:text-destructive"
                  onClick={() => cancelInviteMutation.mutate(inv.id)}
                  aria-label="Cancel invitation"
                >
                  <X className="h-4 w-4" />
                </Button>}
              </div>
            ))}
          </CardContent>
        </Card>
      )}

      <Card>
        <CardContent className="p-0">
          {filtered.length === 0 ? (
            <div className="flex flex-col items-center gap-2 py-12 text-center text-muted-foreground">
              <Users className="h-6 w-6" />
              <span className="text-sm">No members found.</span>
            </div>
          ) : (
            <>
              {/* Mobile card list */}
              <div className="divide-y sm:hidden">
                {filtered.map((m) => (
                  <div key={m.id} className="flex items-center gap-3 p-4">
                    <Avatar className="h-9 w-9 shrink-0">
                      <AvatarFallback className="text-xs">{initials(m.name)}</AvatarFallback>
                    </Avatar>
                    <div className="min-w-0 flex-1">
                      <div className="truncate text-sm font-medium">{m.name}</div>
                      <div className="text-xs text-muted-foreground [overflow-wrap:anywhere]">{m.email}</div>
                      <div className="mt-1.5 flex items-center gap-2">
                        <Badge variant="outline" className={m.role === "ADMIN" ? "text-primary" : "text-muted-foreground"}>
                          {roleLabel(m)}
                        </Badge>
                        {m.seatPaused && (
                          <Badge variant="outline" className="border-warning/40 text-warning" title="Beyond your plan's seats: course access is paused">
                            Paused
                          </Badge>
                        )}
                        <span className="text-xs text-muted-foreground">{relativeDate(m.joinedAt)}</span>
                      </div>
                    </div>
                    <div className="flex shrink-0 items-center gap-1">
                      {m.userId && m.role === "MEMBER" && (
                        <Button
                          variant="ghost"
                          size="icon"
                          className="text-muted-foreground hover:text-foreground"
                          aria-label="View profile"
                          onClick={() => setSelectedMemberId(m.id)}
                        >
                          <Eye className="h-4 w-4" />
                        </Button>
                      )}
                      {!staff && m.role !== "ADMIN" && (
                        <ReasonConfirmDialog
                          trigger={
                            <Button
                              variant="ghost"
                              size="icon"
                              className="text-muted-foreground hover:text-destructive"
                              aria-label="Remove member"
                            >
                              <Trash2 className="h-4 w-4" />
                            </Button>
                          }
                          title={`Remove ${m.name}?`}
                          description="They will lose access to this organization's courses. They'll be notified with the reason below."
                          reasonLabel="Reason for removal"
                          reasonPlaceholder="e.g. No longer with the company"
                          confirmLabel="Remove"
                          pending={removeMutation.isPending}
                          onConfirm={async (reason) => {
                            await removeMutation.mutateAsync({ memberId: m.id, reason });
                          }}
                        />
                      )}
                    </div>
                  </div>
                ))}
              </div>

              {/* Desktop table */}
              <div className="hidden sm:block">
                <Table>
                  <TableHeader>
                    <TableRow>
                      <TableHead>Member</TableHead>
                      <TableHead>Role</TableHead>
                      <TableHead>Joined</TableHead>
                      <TableHead />
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {filtered.map((m) => (
                      <TableRow key={m.id}>
                        <TableCell>
                          <div className="flex min-w-0 items-center gap-3">
                            <Avatar className="h-8 w-8">
                              <AvatarFallback className="text-xs">{initials(m.name)}</AvatarFallback>
                            </Avatar>
                            <div className="min-w-0">
                              <div className="text-sm font-medium">{m.name}</div>
                              <div className="max-w-72 text-xs text-muted-foreground [overflow-wrap:anywhere]">{m.email}</div>
                            </div>
                          </div>
                        </TableCell>
                        <TableCell>
                          <div className="flex flex-wrap items-center gap-1.5">
                            <Badge variant="outline" className={m.role === "ADMIN" ? "text-primary" : "text-muted-foreground"}>
                              {roleLabel(m)}
                            </Badge>
                            {m.seatPaused && (
                              <Badge variant="outline" className="border-warning/40 text-warning" title="Beyond your plan's seats: course access is paused">
                                Paused
                              </Badge>
                            )}
                          </div>
                        </TableCell>
                        <TableCell className="text-sm text-muted-foreground">
                          {relativeDate(m.joinedAt)}
                        </TableCell>
                        <TableCell>
                          <div className="flex justify-end gap-1">
                            {m.userId && m.role === "MEMBER" && (
                              <Button
                                variant="ghost"
                                size="icon"
                                className="text-muted-foreground hover:text-foreground"
                                aria-label="View profile"
                                onClick={() => setSelectedMemberId(m.id)}
                              >
                                <Eye className="h-4 w-4" />
                              </Button>
                            )}
                            {!staff && m.role !== "ADMIN" && (
                              <ReasonConfirmDialog
                                trigger={
                                  <Button
                                    variant="ghost"
                                    size="icon"
                                    className="text-muted-foreground hover:text-destructive"
                                    aria-label="Remove member"
                                  >
                                    <Trash2 className="h-4 w-4" />
                                  </Button>
                                }
                                title={`Remove ${m.name}?`}
                                description="They will lose access to this organization's courses. They'll be notified with the reason below."
                                reasonLabel="Reason for removal"
                                reasonPlaceholder="e.g. No longer with the company"
                                confirmLabel="Remove"
                                pending={removeMutation.isPending}
                                onConfirm={async (reason) => {
                                  await removeMutation.mutateAsync({ memberId: m.id, reason });
                                }}
                              />
                            )}
                          </div>
                        </TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              </div>
            </>
          )}
        </CardContent>
      </Card>

      <StudentProfileDialog
        student={selectedProfile}
        open={!!selectedMemberId}
        loading={isProfileLoading}
        error={profileError}
        onOpenChange={(open) => {
          if (!open) setSelectedMemberId(null);
        }}
      />
    </div>
  );
}
