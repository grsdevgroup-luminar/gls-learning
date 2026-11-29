"use client";

import { useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import Link from "next/link";
import { useStore } from "@/lib/context/store";
import { useSession } from "@/lib/api/session";
import { useMyPartnerApplication } from "@/lib/api/delivery-partner-hooks";
import { api, type DeliveryPartnerApplicationDto } from "@/lib/api/endpoints";
import { getApiErrorMessage } from "@/lib/api/errors";
import { StagedDocumentPicker, type StagedDocument } from "@/components/shared/staged-document-picker";
import { Section } from "@/components/shared/section";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { ArrowRight, Clock, Handshake, Loader2, Mail } from "lucide-react";
import { toast } from "sonner";
import { PartnerHero } from "./_components/partner-hero";
import { PartnerSignupForm } from "./_components/partner-signup-form";

function StatusCard({
  tile, icon: Icon, title, body, action,
}: {
  tile: string;
  icon: typeof Clock;
  title: string;
  body: string;
  action?: React.ReactNode;
}) {
  return (
    <Card variant="elevated" className="items-center py-12 text-center">
      <CardContent className="flex flex-col items-center gap-3">
        <span className="icon-tile grid size-12 place-items-center" style={{ ["--tile" as string]: tile }}>
          <Icon className="size-6" />
        </span>
        <p className="font-heading text-lg font-semibold">{title}</p>
        <p className="max-w-sm text-sm text-muted-foreground">{body}</p>
        {action}
      </CardContent>
    </Card>
  );
}

function PendingPartnerDocuments({ application }: { application: DeliveryPartnerApplicationDto }) {
  const qc = useQueryClient();
  const [documents, setDocuments] = useState<StagedDocument[]>([]);
  const [uploading, setUploading] = useState(false);
  const remaining = Math.max(0, 5 - application.documents.length);

  async function upload() {
    setUploading(true);
    const failed: StagedDocument[] = [];
    try {
      for (const document of documents) {
        try {
          await api.uploadPartnerDocument(document.title, document.file);
        } catch (error) {
          failed.push(document);
          toast.error(`Could not attach ${document.title}`, { description: getApiErrorMessage(error) });
        }
      }
      setDocuments(failed);
      await qc.invalidateQueries({ queryKey: ["me", "delivery-partner", "application"] });
      if (failed.length < documents.length) toast.success("Supporting documents attached");
    } finally {
      setUploading(false);
    }
  }

  return (
    <div className="mt-5 w-full space-y-3 border-t pt-5 text-left">
      <p className="text-sm font-medium">Supporting documents ({application.documents.length}/5)</p>
      {application.documents.length > 0 && (
        <ul className="space-y-1 text-sm text-muted-foreground">
          {application.documents.map((document) => <li key={document.key} className="break-words">{document.title} · {document.name}</li>)}
        </ul>
      )}
      {remaining > 0 && (
        <>
          <p className="text-xs text-muted-foreground">Add a missing PDF or other supporting document while your application is under review.</p>
          <StagedDocumentPicker items={documents} onChange={setDocuments} max={remaining} />
          <Button type="button" disabled={uploading || documents.length === 0} onClick={() => void upload()}>
            {uploading && <Loader2 className="animate-spin" />} Attach {documents.length ? `${documents.length} document${documents.length === 1 ? "" : "s"}` : "documents"}
          </Button>
        </>
      )}
    </div>
  );
}

/**
 * New visitors sign up and apply together. Rejected applicants can submit a
 * fresh application with their existing account; pending users see status.
 */
export default function PartnerPage() {
  const { role, mounted } = useStore();
  const { user } = useSession();
  const alreadyPartner = mounted && role === "delivery_partner";
  const { data: application } = useMyPartnerApplication(!!user && !alreadyPartner);

  function body() {
    if (alreadyPartner) {
      return (
        <StatusCard
          tile="var(--tint-emerald)"
          icon={Handshake}
          title="You're already a delivery partner"
          body="Head to your dashboard to grab your referral link and track commissions."
          action={<Button render={<Link href="/delivery-partner" />}>Go to dashboard <ArrowRight /></Button>}
        />
      );
    }

    if (user && application?.status === "PENDING") {
      return (
        <StatusCard
          tile="var(--tint-amber)"
          icon={Clock}
          title="Your application is under review"
          body="We'll email you a decision within 1–2 business days."
          action={<PendingPartnerDocuments application={application} />}
        />
      );
    }

    if (user && application?.status === "REJECTED") return <PartnerSignupForm previous={application} />;

    // A plain student (or any other existing account) who never applied —
    // no form here; the only way in is the signup+apply journey below,
    // which only a signed-out visitor sees.
    if (user) {
      return (
        <StatusCard
          tile="var(--tint-indigo)"
          icon={Handshake}
          title="This program is for new sign-ups"
          body="Delivery partner applications are only available when creating a new account. Log out to apply with a different email, or contact support if you believe this is a mistake."
          action={
            <Button variant="outline" render={<a href="mailto:support@grslearning.dev" />}>
              <Mail /> Contact support
            </Button>
          }
        />
      );
    }

    return <PartnerSignupForm />;
  }

  return (
    <>
      <PartnerHero />
      <Section size="sm" className="pb-24">
        <div className="mx-auto max-w-2xl">{body()}</div>
      </Section>
    </>
  );
}
