"use client";

import { useEffect, useRef, useState } from "react";

/**
 * Desktop backdrop: the course's card image on the right of the page, from
 * the top of the header down to the bottom edge of the price card — on any
 * screen size. The card's height varies (title length, "includes" list), so
 * the bottom is measured rather than guessed. The card is sticky, so we
 * measure its column (which never moves) plus the card's own height, giving
 * its resting position regardless of scroll.
 */
export function CourseBackdrop({ src }: { src: string }) {
  const ref = useRef<HTMLDivElement>(null);
  const [height, setHeight] = useState<number | null>(null);

  useEffect(() => {
    const layer = ref.current;
    const container = layer?.parentElement;
    const column = container?.querySelector<HTMLElement>("[data-purchase-column]");
    const card = column?.firstElementChild as HTMLElement | null | undefined;
    if (!layer || !container || !column || !card) return;

    const measure = () => {
      const top = column.getBoundingClientRect().top - container.getBoundingClientRect().top;
      setHeight(Math.max(0, Math.round(top + card.offsetHeight)));
    };
    // Fires once on observe, then whenever the page or card resizes.
    const observer = new ResizeObserver(measure);
    observer.observe(container);
    observer.observe(card);
    return () => observer.disconnect();
  }, []);

  return (
    <div
      ref={ref}
      aria-hidden
      className="pointer-events-none absolute right-0 top-0 -z-10 hidden w-[62%] lg:block"
      // Until measured, a typical header + card height so there's no jump.
      style={{ height: height ?? 640 }}
    >
      {/* eslint-disable-next-line @next/next/no-img-element -- decorative, may be a data: URL */}
      <img
        src={src}
        alt=""
        className="h-full w-full object-cover opacity-35 [mask-composite:intersect] [mask-image:linear-gradient(to_right,transparent,#000_45%),linear-gradient(to_bottom,#000_94%,transparent)] dark:opacity-30"
      />
    </div>
  );
}
