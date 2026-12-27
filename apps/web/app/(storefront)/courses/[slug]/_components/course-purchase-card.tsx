"use client";

import { useTransition } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import type { CourseDetailDto } from "@grslearning/shared";
import { useStore } from "@/lib/context/store";
// import { Price } from "@/components/shared/price"; // TEMP-HIDDEN: prices hidden for now
import { Button } from "@/components/ui/button";
// import { Badge } from "@/components/ui/badge"; // TEMP-HIDDEN: "% off" badge hidden for now
import { Card, CardContent } from "@/components/ui/card";
import { Separator } from "@/components/ui/separator";
import {
  PlayCircle,
  FileText,
  ShoppingCart,
  Infinity as InfinityIcon,
  Award,
  ClipboardList,
  Smartphone,
  Loader2,
} from "lucide-react";
import { courseArticleCount, courseResourceCount } from "@/lib/course-stats";
import { formatDurationSec } from "@/lib/format";
// import { regionalAud } from "@/lib/pricing"; // TEMP-HIDDEN: "% off" badge hidden for now
import { toast } from "sonner";
import { useSession } from "@/lib/api/session";
import { useEnrollFree } from "@/lib/api/hooks";

/** Self-contained cart/enrollment island — everything it needs (enrolled,
 *  cart membership, add/buy) comes from client-only store state, so it
 *  takes just the static `course` and reads the rest itself. */
export function CoursePurchaseCard({ course }: { course: CourseDetailDto }) {
  const { inCart, addToCart, isEnrolled /*, region */ } = useStore(); // TEMP-HIDDEN: region feeds the hidden "% off" badge
  // TEMP-HIDDEN: prices are hidden for now, so the "% off" badge is too.
  // Badge from the same regional figures the Price above shows.
  // const nowAud = regionalAud(course.basePriceCents / 100, region);
  // const wasAud = course.originalPriceCents ? regionalAud(course.originalPriceCents / 100, region) : 0;
  // const pctOff = wasAud > nowAud ? Math.round((1 - nowAud / wasAud) * 100) : 0;
  const { user, role, isLoading } = useSession();
  const isInstructor = !isLoading && role === "INSTRUCTOR";
  const hasPendingApplication =
    user?.instructorStatus === "PENDING" ||
    user?.deliveryPartnerStatus === "PENDING" || user?.deliveryPartnerStatus === "REJECTED";
  const isCartRestricted =
    isLoading ||
    role === "ADMIN" ||
    role === "ORG_ADMIN" ||
    role === "DELIVERY_PARTNER" ||
    hasPendingApplication;
  const isOrganizationAdmin = !isLoading && role === "ORG_ADMIN";
  const isDeliveryPartner = !isLoading && role === "DELIVERY_PARTNER";
  const isPlatformAdmin = !isLoading && role === "ADMIN";
  const managesCourseAccess = isOrganizationAdmin || isDeliveryPartner || isPlatformAdmin;
  const router = useRouter();
  const [buying, startBuyTransition] = useTransition();
  const enroll = useEnrollFree();
  const enrolled = isEnrolled(course.id);
  const inCartNow = inCart(course.id);
  const canEnrollForOrganization = course.canEnrollForOrganization === true;

  function add() {
    if (inCartNow) {
      toast.info("This course is already in your cart.");
      return;
    }
    addToCart(course.id);
    toast.success("Added to cart", { description: course.title });
  }
  function buyNow() {
    if (buying) return;
    if (inCartNow) {
      toast.info("This course is already in your cart.");
      startBuyTransition(() => router.push("/cart#coupon"));
      return;
    }
    addToCart(course.id);
    toast.success("Ready when you are", {
      description: "Ready to checkout? Review your cart.",
    });
    startBuyTransition(() => router.push("/cart#coupon"));
  }

  function enrollForOrganization() {
    enroll.mutate(course.id, {
      onSuccess: () => toast.success("Enrolled successfully", { description: course.title }),
      onError: (error) => toast.error(error instanceof Error ? error.message : "Unable to enroll in this course"),
    });
  }

  const articleCount = courseArticleCount(course);
  const resourceCount = courseResourceCount(course);
  const includes = [
    {
      icon: PlayCircle,
      label: `${formatDurationSec(course.durationSec)} on-demand video`,
    },
    { icon: ClipboardList, label: "Assignments" },
    ...(articleCount > 0
      ? [
          {
            icon: FileText,
            label: `${articleCount} article${articleCount === 1 ? "" : "s"}`,
          },
        ]
      : []),
    ...(resourceCount > 0
      ? [
          {
            icon: FileText,
            label: `${resourceCount} downloadable resource${resourceCount === 1 ? "" : "s"}`,
          },
        ]
      : []),
    { icon: Smartphone, label: "Access on mobile and TV" },
    { icon: InfinityIcon, label: "Full lifetime access" },
    { icon: Award, label: "Certificate of completion" },
  ];

  return (
    <Card className="overflow-hidden shadow-xl lg:sticky lg:top-20">
      <div className="brand-gradient h-2" />
      <CardContent className="space-y-4 pt-6">
        {/* TEMP-HIDDEN: course price hidden for now.
        <Price
          basePrice={course.basePriceCents / 100}
          originalPrice={
            course.originalPriceCents
              ? course.originalPriceCents / 100
              : undefined
          }
          size="lg"
        />
        {pctOff > 0 && (
          <Badge variant="secondary" className="text-success">
            {pctOff}% off · limited time
          </Badge>
        )}
        */}

        {isLoading ? null : managesCourseAccess ? (
          <div className="rounded-md border bg-muted/40 px-3 py-2.5 text-center text-sm text-muted-foreground">
            {isPlatformAdmin
              ? "Admins manage courses and can’t purchase or enroll as learners."
              : isDeliveryPartner
                ? "Delivery partners manage course access for their members and cannot enroll as learners."
                : "Organization admins manage course access for their members and can’t enroll as learners."}
          </div>
        ) : enrolled ? (
          <Button
            className="w-full"
            size="lg"
            render={<Link href={`/learn/${course.slug}`} />}
          >
            <PlayCircle /> Go to course
          </Button>
        ) : hasPendingApplication ? (
          <div className="rounded-md border bg-muted/40 px-3 py-2.5 text-center text-sm text-muted-foreground">
            Course purchases and enrollment are unavailable while your application is pending.
          </div>
        ) : canEnrollForOrganization ? (
          <Button
            className="w-full"
            size="lg"
            onClick={enrollForOrganization}
            disabled={enroll.isPending}
          >
            {enroll.isPending && <Loader2 className="animate-spin" />}
            {enroll.isPending ? "Enrolling…" : "Enroll"}
          </Button>
        ) : isInstructor || isCartRestricted ? null : (
          <div className="space-y-2">
            {inCartNow ? (
              <Button
                className="w-full"
                size="lg"
                variant="outline"
                render={<Link href="/cart" />}
              >
                <ShoppingCart /> Go to cart
              </Button>
            ) : (
              <Button
                className="w-full"
                size="lg"
                variant="outline"
                onClick={add}
              >
                <ShoppingCart /> Add to cart
              </Button>
            )}
            <Button className="w-full" size="lg" onClick={buyNow} disabled={buying} aria-busy={buying}>
              {buying && <Loader2 className="animate-spin" />}
              {buying ? "Opening cart…" : "Buy now"}
            </Button>
          </div>
        )}
        <Separator />
        <div>
          <h4 className="mb-2 text-sm font-semibold">This course includes</h4>
          <ul className="space-y-2 text-sm">
            {includes.map((i) => (
              <li
                key={i.label}
                className="flex items-center gap-2 text-muted-foreground"
              >
                <i.icon className="h-4 w-4 text-foreground" /> {i.label}
              </li>
            ))}
          </ul>
        </div>
      </CardContent>
    </Card>
  );
}
