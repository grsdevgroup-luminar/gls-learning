"use client";

import { useStore } from "@/lib/context/store";
import { regionalUsd, formatLocal } from "@/lib/pricing";
import { formatUsd } from "@/lib/format";
import { cn } from "@/lib/utils";

// Region-aware price. The bold figure is the local currency after the
// purchasing-power multiplier. The USD line is what checkout charges.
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
  const { region, mounted } = useStore();
  const usd = regionalUsd(basePrice, region);
  const local = mounted && region.code !== "US";
  const discounted = region.multiplier < 1;
  const headline = local ? formatLocal(usd, region) : formatUsd(usd);
  const compare =
    originalPrice && originalPrice > usd
      ? local
        ? formatLocal(originalPrice, region)
        : formatUsd(originalPrice)
      : null;
  const sizes = {
    sm: "text-base",
    md: "text-xl",
    lg: "text-3xl",
  } as const;

  return (
    <div className={cn("flex flex-wrap items-baseline gap-x-2 gap-y-0.5", className)}>
      <span className={cn("font-bold tracking-tight", sizes[size])}>{headline}</span>
      {compare && (
        <span className="text-sm text-muted-foreground line-through">{compare}</span>
      )}
      {local && (
        <span className="text-xs text-muted-foreground">
          Charged {formatUsd(usd)}
          {discounted && (
            <span className="ml-1 rounded bg-success/15 px-1.5 py-0.5 font-medium text-success">
              regional price
            </span>
          )}
        </span>
      )}
    </div>
  );
}
