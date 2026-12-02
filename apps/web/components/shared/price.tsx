"use client";

import { useStore } from "@/lib/context/store";
import { regionalAud, formatLocal } from "@/lib/pricing";
import { formatAud } from "@/lib/format";
import { cn } from "@/lib/utils";

// Region-aware price. The bold figure is the AUD amount checkout charges
// (identical on SSR and first render); after mount a muted "≈ local" estimate
// follows when the visitor has a non-AUD display currency.
export function Price({
  basePrice,
  originalPrice,
  className,
  size = "md",
}: {
  basePrice: number;
  originalPrice?: number;
  className?: string;
  size?: "sm" | "md" | "lg";
}) {
  const { region, display, mounted } = useStore();
  const aud = regionalAud(basePrice, region);
  // Same multiplier on both figures, so the "was" price is never inflated.
  const was = originalPrice ? regionalAud(originalPrice, region) : 0;
  const sizes = {
    sm: "text-base",
    md: "text-xl",
    lg: "text-3xl",
  } as const;

  return (
    <div className={cn("flex flex-wrap items-baseline gap-x-2 gap-y-0.5", className)}>
      <span className={cn("font-bold tracking-tight", sizes[size])}>{formatAud(aud)}</span>
      {was > aud && (
        <span className="text-sm text-muted-foreground line-through">{formatAud(was)}</span>
      )}
      {mounted && display && (
        <span className="w-full text-xs text-muted-foreground">
          ≈ {formatLocal(aud, display)} · charged in AUD
        </span>
      )}
    </div>
  );
}
