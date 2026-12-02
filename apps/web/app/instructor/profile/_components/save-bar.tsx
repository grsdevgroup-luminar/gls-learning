"use client";

import { Magnetic } from "@/components/shared/motion";
import { Button } from "@/components/ui/button";
import { Save } from "lucide-react";

export function SaveBar({ pending, changed, onSave }: { pending: boolean; changed: boolean; onSave: () => void }) {
  return (
    <Magnetic strength={0.15}>
      <Button className="sheen" onClick={onSave} disabled={pending || !changed}>
        <Save /> {pending ? "Saving…" : "Save profile"}
      </Button>
    </Magnetic>
  );
}
