"use client";

import { useParams, useRouter } from "next/navigation";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { partnerApi } from "@/lib/api/endpoints";
import { useSession } from "@/lib/api/session";
import { getApiErrorMessage } from "@/lib/api/errors";
import { InviteClaimShell } from "@/components/shared/invite-claim-shell";
import { Handshake } from "lucide-react";
import { toast } from "sonner";

/** Separate route from /join/[token] (org invites) rather than one endpoint
 *  trying to detect invite type from an opaque token — see
 *  DELIVERY_PARTNER_MEMBER_FLOW_PLAN.md §6.2. Shares all UI/state logic with
 *  the org claim page via InviteClaimShell.
 *
 *  This page — like the notification that also links here — is the only
 *  place the accept/decline choice is shown. Logging in or landing on the
 *  dashboard never springs it open on its own; the member decides when to
 *  come here, whether by the email link or by clicking the "you've been
 *  invited" notification. */
export default function JoinPartnerPage() {
  const { token } = useParams<{ token: string }>();
  const router = useRouter();
  const qc = useQueryClient();
  const { user, isAuthenticated, isLoading: sessionLoading } = useSession();

  const { data: invite, isLoading } = useQuery({
    queryKey: ["partner-invite", token],
    queryFn: () => partnerApi.invitationInfo(token),
    enabled: !!token,
  });

  const claim = useMutation({
    mutationFn: () => partnerApi.claim(token),
    onSuccess: (assignment) => {
      void qc.invalidateQueries();
      toast.success(`You now have access to ${assignment.course.title}!`);
      router.push("/dashboard");
    },
    onError: (err) => toast.error("Could not join", { description: getApiErrorMessage(err) }),
  });

  const decline = useMutation({
    mutationFn: () => partnerApi.decline(token),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ["partner-invite", token] });
      toast.success("Invitation declined");
      router.push("/dashboard");
    },
    onError: (err) => toast.error("Could not decline", { description: getApiErrorMessage(err) }),
  });

  return (
    <InviteClaimShell
      next={`/join/partner/${token}`}
      askInterests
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
      icon={Handshake}
      heroTitle={`You've been invited to ${invite?.courseTitle ?? "a course"}`}
      heroDescription={`${invite?.partnerName ?? "A delivery partner"} has given you free access to this course.`}
      joiningLabel={`Unlocking ${invite?.courseTitle ?? "your course"}…`}
    />
  );
}
