"use client";

import { useEffect, useRef, useState, type ReactNode } from "react";
import { cn } from "@/lib/utils";

export type CourseSectionTab = { id: string; label: string };

export function CourseSectionNav({ tabs, panels }: { tabs: CourseSectionTab[]; panels: Record<string, ReactNode> }) {
  const navRef = useRef<HTMLElement>(null);
  const panelRef = useRef<HTMLDivElement>(null);
  const [activeId, setActiveId] = useState(tabs[0]?.id ?? "");

  useEffect(() => {
    const nav = navRef.current;
    const header = document.querySelector<HTMLElement>("[data-site-header]");
    if (!nav) return;
    function updateOffsets() {
      if (!nav) return;
      const headerHeight = header?.getBoundingClientRect().height ?? 64;
      nav.style.top = `${headerHeight}px`;
    }

    updateOffsets();
    const resizeObserver = new ResizeObserver(updateOffsets);
    if (header) resizeObserver.observe(header);
    resizeObserver.observe(nav);
    window.addEventListener("resize", updateOffsets);
    return () => {
      resizeObserver.disconnect();
      window.removeEventListener("resize", updateOffsets);
    };
  }, []);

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

  useEffect(() => {
    if (panelRef.current) panelRef.current.scrollTop = 0;
  }, [activeId]);

  return <>
    <nav ref={navRef} aria-label="Course page sections"
      className="sticky top-16 z-30 -mx-4 overflow-x-auto border-b bg-background/95 px-4 shadow-sm backdrop-blur sm:mx-0 sm:px-0">
      <ul className="flex w-max min-w-full gap-1" role="tablist">{tabs.map((tab) => {
        const active = activeId === tab.id;
        return <li key={tab.id}><button type="button" role="tab" id={`course-tab-${tab.id}`}
          data-course-tab={tab.id} aria-selected={active} aria-controls={`course-panel-${tab.id}`}
          onClick={() => setActiveId(tab.id)}
          className={cn("block whitespace-nowrap border-b-2 border-transparent px-3 py-3 text-sm font-medium text-muted-foreground transition-colors hover:bg-muted hover:text-foreground focus-visible:outline-2 focus-visible:outline-primary",
            active && "border-primary bg-primary/10 text-primary")}>{tab.label}</button></li>;
      })}</ul>
    </nav>
    <div ref={panelRef} id={`course-panel-${activeId}`} role="tabpanel" aria-labelledby={`course-tab-${activeId}`}
      tabIndex={0}
      className="mt-8 min-w-0 max-h-[50dvh] overflow-y-auto overscroll-contain pb-3 pr-1 [scrollbar-width:thin] focus-visible:outline-2 focus-visible:outline-primary lg:max-h-none lg:overflow-visible lg:pb-0 lg:pr-0">
      {panels[activeId]}
    </div>
  </>;
}
