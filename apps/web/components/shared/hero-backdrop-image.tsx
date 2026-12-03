import { cn } from "@/lib/utils";

/**
 * A page header's background picture: the image shown semi-transparent on
 * the right, fading out toward the text on the left and into the page at the
 * bottom, so the title always sits on calm ground. Decorative. Place inside a
 * `relative isolate overflow-hidden` section.
 */
export function HeroBackdropImage({ src, className }: { src: string; className?: string }) {
  return (
    <div aria-hidden className={cn("pointer-events-none absolute inset-0 -z-10", className)}>
      {/* eslint-disable-next-line @next/next/no-img-element -- decorative, may be a data: URL */}
      <img
        src={src}
        alt=""
        className="absolute inset-y-0 right-0 h-full w-full object-cover opacity-20 [mask-image:linear-gradient(to_left,#000_35%,transparent_95%),linear-gradient(to_bottom,#000_55%,transparent)] [mask-composite:intersect] lg:w-[68%] lg:opacity-35 dark:opacity-15 dark:lg:opacity-30"
      />
    </div>
  );
}
