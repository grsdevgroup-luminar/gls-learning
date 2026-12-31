"use client";

import { useParams, useRouter } from "next/navigation";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { orgApi } from "@/lib/api/endpoints";
import { useSession } from "@/lib/api/session";
import { getApiErrorMessage } from "@/lib/api/errors";
import { InviteClaimShell } from "@/components/shared/invite-claim-shell";
import { Building2 } from "lucide-react";
import { toast } from "sonner";

export default function JoinPage() {
  const { token } = useParams<{ token: string }>();
  const router = useRouter();
  const qc = useQueryClient();
  const { user, isAuthenticated, isLoading: sessionLoading } = useSession();

  const { data: invite, isLoading } = useQuery({
    queryKey: ["invite", token],
    queryFn: () => orgApi.invitationInfo(token),
    enabled: !!token,
  });

  const claim = useMutation({
    mutationFn: () => orgApi.claim(token),
    onSuccess: (org) => {
      void qc.invalidateQueries();
      toast.success(`Welcome to ${org.name}!`);
      // Org admins manage from the org portal; members go to their team courses.
      router.push(invite?.role === "MEMBER" ? "/dashboard/team" : `/org/${org.slug}`);
      router.refresh();
    },
    onError: (err) => toast.error("Could not join", { description: getApiErrorMessage(err) }),
  });

  const decline = useMutation({
    mutationFn: () => orgApi.decline(token),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ["invite", token] });
      toast.success("Invitation declined");
      router.push("/");
    },
    onError: (err) => toast.error("Could not decline", { description: getApiErrorMessage(err) }),
  });

  return (
    <InviteClaimShell
      next={`/join/${token}`}
      askInterests={invite?.role === "MEMBER"}
      isLoading={isLoading}
      sessionLoading={sessionLoading}
      isAuthenticated={isAuthenticated}
      sessionEmail={user?.email ?? null}
      valid={!!invite?.valid}
      email={invite?.email ?? null}
      claimPending={claim.isPending}
      claimSuccess={claim.isSuccess}
      onAccept={() => claim.mutate()}
      onDecline={() => decline.mutate()}
      icon={Building2}
      heroTitle={`You're invited to ${invite?.orgName ?? "an organization"}`}
      heroDescription={`Join as ${invite?.title ?? (invite?.role === "ADMIN" ? "an admin" : "a learner")} to access your company's courses.`}
      joiningLabel={`Joining ${invite?.orgName ?? "…"}…`}
    />
  );
}
