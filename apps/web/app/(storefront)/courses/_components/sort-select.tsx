"use client";

import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { cn } from "@/lib/utils";

export const SORT_OPTIONS = [
  { value: "popular", label: "Most popular" },
  // { value: "rating", label: "Highest rated" }, // TEMP-HIDDEN: ratings hidden for now
  { value: "newest", label: "Newest" },
  // TEMP-HIDDEN: prices hidden for now.
  // { value: "price_low", label: "Price: low to high" },
  // { value: "price_high", label: "Price: high to low" },
] as const;

export function SortSelect({
  value,
  onChange,
  className,
}: {
  value: string;
  onChange: (v: string) => void;
  className?: string;
}) {
  return (
    <Select value={value} onValueChange={(v) => v && onChange(v)}>
      <SelectTrigger className={cn("bg-transparent dark:bg-transparent", className ?? "w-48")}>
        <SelectValue>{SORT_OPTIONS.find((o) => o.value === value)?.label}</SelectValue>
      </SelectTrigger>
      <SelectContent>
        {SORT_OPTIONS.map((option) => (
          <SelectItem key={option.value} value={option.value}>
            {option.label}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  );
}
