"use client";

import type { PartnerCustomField } from "@grslearning/shared";
import { cn } from "@/lib/utils";
import { authControl } from "@/components/shared/auth-ui";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Plus, X } from "lucide-react";

/** Applicant-defined label/value rows — e.g. "Company" → "Acme Inc". Fully
 *  controlled; the caller owns the array and persists it however it likes. */
export function CustomFieldsEditor({
  value,
  onChange,
  max = 10,
}: {
  value: PartnerCustomField[];
  onChange: (next: PartnerCustomField[]) => void;
  max?: number;
}) {
  function update(index: number, field: keyof PartnerCustomField, text: string) {
    onChange(value.map((row, i) => (i === index ? { ...row, [field]: text } : row)));
  }

  function remove(index: number) {
    onChange(value.filter((_, i) => i !== index));
  }

  function add() {
    onChange([...value, { label: "", value: "" }]);
  }

  return (
    <div className="space-y-3">
      {value.map((row, i) => (
        <div key={i} className="grid grid-cols-[1fr_auto] gap-2 sm:grid-cols-[1fr_1fr_auto]">
          <Input
            value={row.label}
            onChange={(e) => update(i, "label", e.target.value)}
            placeholder="Field name, e.g. Company"
            maxLength={60}
            className={cn(authControl, "order-1 min-w-0 bg-background/60 px-3.5 dark:bg-input/20")}
          />
          <Input
            value={row.value}
            onChange={(e) => update(i, "value", e.target.value)}
            placeholder="Value"
            maxLength={500}
            className={cn(authControl, "order-3 col-span-2 min-w-0 bg-background/60 px-3.5 sm:order-2 sm:col-span-1 dark:bg-input/20")}
          />
          <Button
            type="button"
            variant="ghost"
            size="icon"
            className="order-2 size-11 shrink-0 rounded-xl text-muted-foreground hover:text-destructive sm:order-3"
            aria-label="Remove field"
            onClick={() => remove(i)}
          >
            <X className="h-4 w-4" />
          </Button>
        </div>
      ))}
      {value.length < max && (
        <Button type="button" variant="outline" className="h-10 rounded-xl border-dashed px-4" onClick={add}>
          <Plus className="h-4 w-4" /> Add field
        </Button>
      )}
    </div>
  );
}
