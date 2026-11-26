"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Card, CardContent } from "@/components/ui/card";

export default function VerifySearch() {
  const router = useRouter();
  const [uniqueId, setUniqueId] = useState("");
  return (
    <div className="mx-auto max-w-xl px-4 py-16">
      <Card variant="elevated"><CardContent className="space-y-5 py-8">
        <h1 className="text-xl font-bold">Verify a certificate</h1>
        <p className="text-sm text-muted-foreground">Enter the Unique ID printed on your certificate, including certificates issued by the previous GRS site.</p>
        <form className="flex flex-col gap-3 sm:flex-row" onSubmit={(event) => {
          event.preventDefault();
          const value = uniqueId.trim();
          if (value) router.push(`/verify/${encodeURIComponent(value)}`);
        }}>
          <Input value={uniqueId} onChange={(event) => setUniqueId(event.target.value)} aria-label="Certificate Unique ID" placeholder="Certificate Unique ID" maxLength={300} required />
          <Button type="submit">Verify</Button>
        </form>
      </CardContent></Card>
    </div>
  );
}
