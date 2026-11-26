"use client";

import { useEffect, useRef, useState } from "react";
import { cn } from "@/lib/utils";

export type CourseSectionTab = { id: string; label: string };

export function CourseSectionNav({ tabs }: { tabs: CourseSectionTab[] }) {
  const navRef = useRef<HTMLElement>(null);
  const [activeId, setActiveId] = useState(tabs[0]?.id ?? "");

  useEffect(() => {
    const nav = navRef.current;
    const header = document.querySelector<HTMLElement>("[data-site-header]");
    if (!nav) return;
    let frame = 0;

    function updateOffsets() {
      if (!nav) return;
      const headerHeight = header?.getBoundingClientRect().height ?? 64;
      nav.style.top = `${headerHeight}px`;
      const sectionOffset = headerHeight + nav.getBoundingClientRect().height + 16;
      for (const tab of tabs) {
        const section = document.getElementById(tab.id);
        if (section) section.style.scrollMarginTop = `${sectionOffset}px`;
      }
      updateActive();
    }

    function updateActive() {
      if (!nav) return;
      const boundary = (header?.getBoundingClientRect().height ?? 64) + nav.getBoundingClientRect().height + 24;
      let current = tabs[0]?.id ?? "";
      for (const tab of tabs) {
        const section = document.getElementById(tab.id);
        if (section && section.getBoundingClientRect().top <= boundary) current = tab.id;
      }
      setActiveId(current);
    }

    function scheduleActiveUpdate() {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(updateActive);
    }

    updateOffsets();
    const resizeObserver = new ResizeObserver(updateOffsets);
    if (header) resizeObserver.observe(header);
    resizeObserver.observe(nav);
    window.addEventListener("scroll", scheduleActiveUpdate, { passive: true });
    window.addEventListener("resize", updateOffsets);
    return () => {
      cancelAnimationFrame(frame);
      resizeObserver.disconnect();
      window.removeEventListener("scroll", scheduleActiveUpdate);
      window.removeEventListener("resize", updateOffsets);
      for (const tab of tabs) {
        const section = document.getElementById(tab.id);
        if (section) section.style.removeProperty("scroll-margin-top");
      }
    };
  }, [tabs]);

  useEffect(() => {
    const nav = navRef.current;
    const link = nav?.querySelector<HTMLElement>(`[data-course-tab="${activeId}"]`);
    if (!nav || !link) return;
    const navBounds = nav.getBoundingClientRect();
    const linkBounds = link.getBoundingClientRect();
    if (linkBounds.left < navBounds.left || linkBounds.right > navBounds.right) {
      nav.scrollBy({ left: linkBounds.left - navBounds.left - navBounds.width / 3, behavior: "smooth" });
    }
  }, [activeId]);

  return <nav ref={navRef} aria-label="Course page sections"
    className="sticky top-16 z-30 -mx-4 overflow-x-auto border-b bg-background/95 px-4 shadow-sm backdrop-blur sm:mx-0 sm:px-0">
    <ul className="flex w-max min-w-full gap-1">{tabs.map((tab) => {
      const active = activeId === tab.id;
      return <li key={tab.id}><a data-course-tab={tab.id} href={`#${tab.id}`} aria-current={active ? "location" : undefined}
        onClick={() => setActiveId(tab.id)}
        className={cn("block whitespace-nowrap border-b-2 border-transparent px-3 py-3 text-sm font-medium text-muted-foreground transition-colors hover:bg-muted hover:text-foreground focus-visible:outline-2 focus-visible:outline-primary",
          active && "border-primary bg-primary/10 text-primary")}>{tab.label}</a></li>;
    })}</ul>
  </nav>;
}
