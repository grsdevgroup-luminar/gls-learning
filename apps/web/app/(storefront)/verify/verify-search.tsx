"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Card, CardContent } from "@/components/ui/card";

export default function VerifySearch() {
  const router = useRouter();
  const [certificateId, setCertificateId] = useState("");
  return (
    <div className="mx-auto max-w-xl px-4 py-16">
      <Card variant="elevated"><CardContent className="space-y-5 py-8">
        <h1 className="text-xl font-bold">Verify a certificate</h1>
        <p id="certificate-search-help" className="text-sm text-muted-foreground">
          Find “Certificate Number” on your certificate and enter it exactly as printed, including any hyphens or slashes. Older Unique IDs also work.
        </p>
        <form className="space-y-2" onSubmit={(event) => {
          event.preventDefault();
          const value = certificateId.trim();
          if (value) router.push(`/verify/${encodeURIComponent(value)}`);
        }}>
          <Label htmlFor="certificate-id">Certificate ID / Number</Label>
          <div className="flex flex-col gap-3 sm:flex-row">
            <Input id="certificate-id" value={certificateId} onChange={(event) => setCertificateId(event.target.value)} aria-describedby="certificate-search-help certificate-search-examples" placeholder="Enter the printed Certificate Number" maxLength={300} required />
            <Button type="submit">Verify</Button>
          </div>
          <p id="certificate-search-examples" className="text-xs text-muted-foreground">Examples: CERT-ABC123DEF456 or GTRT/G631/01</p>
        </form>
      </CardContent></Card>
    </div>
  );
}
