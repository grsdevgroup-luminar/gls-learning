import Link from "next/link";
import { ArrowRight, Users } from "lucide-react";
import { Card, CardContent } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Meter } from "@/components/shared/meter";

interface Props {
  slug: string;
  planName: string;
  planIsFree: boolean;
  seatCount: number;
  usedSeats: number;
  requestedSeats: number | null;
  /** Staff can't open Billing, so they get a hint instead of the button. */
  canManageBilling: boolean;
}

const fmt = (n: number) => n.toLocaleString("en-US");
const seats = (n: number) => `${fmt(n)} ${n === 1 ? "seat" : "seats"}`;

/** Seat usage, plus an upgrade prompt while the plan has fewer seats than the org asked for. */
export function SeatUpgradeCard({ slug, planName, planIsFree, seatCount, usedSeats, requestedSeats, canManageBilling }: Props) {
  const remaining = Math.max(0, seatCount - usedSeats);
  const pct = seatCount > 0 ? Math.min(100, (usedSeats / seatCount) * 100) : 100;
  const missing = requestedSeats != null ? requestedSeats - seatCount : 0;

  return (
    <Card variant="elevated">
      <CardContent className="space-y-5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <span className="flex size-9 items-center justify-center rounded-lg bg-primary/10 text-primary">
              <Users className="size-4" />
            </span>
            <h2 className="font-heading text-base font-semibold">Employee seats</h2>
          </div>
          <Badge variant={planIsFree ? "secondary" : "default"}>{planIsFree ? "Free trial" : `${planName} plan`}</Badge>
        </div>

        <div className="space-y-2">
          <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
            <p className="text-2xl font-bold tracking-tight">
              {fmt(usedSeats)} <span className="text-base font-medium text-muted-foreground">/ {fmt(seatCount)} seats used</span>
            </p>
            {requestedSeats != null && (
              <p className="text-sm text-muted-foreground">
                Requested: <span className="font-semibold text-foreground">{fmt(requestedSeats)}</span>
              </p>
            )}
          </div>
          <Meter value={pct} barClassName={pct >= 100 ? "bg-destructive" : undefined} />
          <p className="text-sm text-muted-foreground">{remaining === 0 ? "No seats remaining" : `${seats(remaining)} remaining`}</p>
        </div>

        {missing > 0 && (
          <div className="flex flex-col gap-4 rounded-xl border border-primary/20 bg-primary/5 p-4 sm:flex-row sm:items-center sm:justify-between">
            <div className="min-w-0 space-y-1">
              <p className="font-semibold">Need more employee seats?</p>
              <p className="text-sm text-muted-foreground">
                Your organization requested {seats(requestedSeats!)}, but your current plan includes {seats(seatCount)}.
              </p>
              <p className="text-sm font-medium text-primary">{fmt(missing)} additional {missing === 1 ? "seat" : "seats"} needed</p>
            </div>
            {canManageBilling ? (
              <Button render={<Link href={`/org/${slug}/billing#plans`} />} className="shrink-0">
                Explore subscription plans <ArrowRight className="size-4" />
              </Button>
            ) : (
              <p className="shrink-0 text-sm text-muted-foreground">Ask your organization owner to upgrade.</p>
            )}
          </div>
        )}
      </CardContent>
    </Card>
  );
}
