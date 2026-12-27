"use client";

import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import {
  Award,
  ArrowUp,
  BarChart3,
  BookOpen,
  Building2,
  DollarSign,
  ExternalLink,
  Globe2,
  GraduationCap,
  Handshake,
  LayoutDashboard,
  Link2,
  LogOut,
  Mail,
  Menu,
  Megaphone,
  Newspaper,
  Receipt,
  Settings,
  ShoppingBag,
  Star,
  Ticket,
  type LucideIcon,
  UserCheck,
  UserCog,
  Users,
  Wallet,
} from "lucide-react";
import { Logo } from "@/components/shared/logo";
import { ThemeToggle } from "@/components/shared/theme-toggle";
import { CommandPalette } from "@/components/shared/command-palette";
import { NotificationBell } from "@/components/shared/notification-bell";
import { Button } from "@/components/ui/button";
import {
  Sheet,
  SheetContent,
  SheetTrigger,
  SheetTitle,
} from "@/components/ui/sheet";
import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { useLogout } from "@/lib/api/session";
import { cn } from "@/lib/utils";

const navIcons = {
  Award,
  BarChart3,
  BookOpen,
  Building2,
  DollarSign,
  Globe2,
  GraduationCap,
  Handshake,
  LayoutDashboard,
  Link2,
  Mail,
  Megaphone,
  Newspaper,
  Receipt,
  Settings,
  ShoppingBag,
  Star,
  Ticket,
  UserCheck,
  UserCog,
  Users,
  Wallet,
} satisfies Record<string, LucideIcon>;

export type NavIconName = keyof typeof navIcons;

export function getNavIcon(name: NavIconName) {
  return navIcons[name];
}

export interface NavItem {
  href: string;
  label: string;
  icon: NavIconName;
  exact?: boolean;
  badgeCount?: number;
  /** Additional terms used by the command palette without changing the sidebar label. */
  searchKeywords?: string[];
}

export function PortalShell({
  items,
  badge,
  user,
  showBackToSite = true,
  showMobileJumpToTop = false,
  children,
}: {
  items: NavItem[];
  badge: string;
  user: {
    name: string;
    email: string;
    initials: string;
    avatar?: string | null;
  };
  showBackToSite?: boolean;
  showMobileJumpToTop?: boolean;
  children: React.ReactNode;
}) {
  const pathname = usePathname();
  const router = useRouter();
  const logoutMut = useLogout();
  const [open, setOpen] = useState(false);
  const [showJumpToTop, setShowJumpToTop] = useState(false);

  useEffect(() => {
    const updateJumpButton = () => setShowJumpToTop(window.scrollY > 420);

    updateJumpButton();
    window.addEventListener("scroll", updateJumpButton, { passive: true });
    return () => window.removeEventListener("scroll", updateJumpButton);
  }, []);

  async function handleLogout() {
    setOpen(false);
    // Do NOT call clearCart() — the server cart persists across logout.
    // Store rehydrates from the guest cart on the user-change effect.
    await logoutMut.mutateAsync();
    router.push("/");
    router.refresh();
  }

  const isCourseBuilderRoute =
    /^\/(admin|instructor)\/courses(?:\/new|\/[^/]+\/edit)?$/.test(pathname);

  const isActive = (it: NavItem) =>
    it.exact
      ? pathname === it.href
      : pathname === it.href || pathname.startsWith(it.href + "/");

  const Nav = (
    <nav className="flex min-h-0 flex-1 flex-col gap-0.5 overflow-y-auto px-3 py-2">
      {items?.map((it) => {
        const active = isActive(it);
        const Icon = getNavIcon(it.icon);
        return (
          <Link
            key={it.href}
            href={it.href}
            onClick={() => setOpen(false)}
            aria-current={active ? "page" : undefined}
            className={cn(
              "group relative flex items-center gap-3 rounded-lg py-2 pl-5 pr-3 text-sm font-medium transition-all duration-150",
              active
                ? "bg-sidebar-accent text-sidebar-accent-foreground"
                : "text-muted-foreground hover:bg-sidebar-accent/60 hover:text-foreground",
            )}
          >
            <span
              className={cn(
                "absolute left-1 top-1/2 h-5 w-0.5 -translate-y-1/2 rounded-r-full bg-primary transition-all duration-200",
                active ? "scale-y-100 opacity-100" : "scale-y-0 opacity-0",
              )}
            />
            <Icon
              className={cn(
                "size-4 transition-colors",
                active
                  ? "text-primary"
                  : "text-muted-foreground group-hover:text-foreground",
              )}
            />
            {it.label}
          </Link>
        );
      })}
    </nav>
  );

  const SidebarInner = (
    <div className="flex h-full min-h-0 flex-col">
      <div className="flex h-16 shrink-0 items-center gap-2 border-b border-sidebar-border pl-4 pr-3">
        <div className="flex min-w-0 flex-1 items-center gap-2">
          <Logo className="shrink-0" iconOnly />
          <span className="shrink-0 whitespace-nowrap rounded-md border border-border bg-secondary px-1 py-0.5 text-[9px] font-semibold uppercase tracking-normal text-muted-foreground">
            {badge}
          </span>
        </div>
        {/* Already in the mobile top bar — showing them again here would collide
            with the Sheet's own auto-placed close button in this same corner. */}
        <div className="hidden items-center gap-2 md:flex">
          <NotificationBell size="icon-sm" />
          <ThemeToggle size="icon-sm" className="shrink-0" />
        </div>
      </div>
      <div className="shrink-0 px-3 pt-3">
        <CommandPalette items={items} />
      </div>
      {Nav}
      <div className="shrink-0 border-t border-sidebar-border p-3">
        {showBackToSite && (
          <Link
            href="/"
            className="mb-1 flex items-center gap-3 rounded-lg px-3 py-2 text-sm text-muted-foreground transition-colors hover:bg-sidebar-accent/60 hover:text-foreground"
          >
            <ExternalLink className="size-4" /> Back to site
          </Link>
        )}
        <DropdownMenu>
          <DropdownMenuTrigger
            render={
              <button className="flex w-full cursor-pointer items-center gap-2.5 rounded-lg px-2 py-1.5 text-left transition-colors hover:bg-sidebar-accent/60" />
            }
          >
            <Avatar className="size-8 ring-1 ring-border">
              {user.avatar && <AvatarImage src={user.avatar} alt="" />}
              <AvatarFallback className="brand-gradient text-xs text-white">
                {user.initials}
              </AvatarFallback>
            </Avatar>
            <div className="min-w-0 flex-1">
              <div className="truncate text-sm font-medium">{user.name}</div>
              <div className="truncate text-xs text-muted-foreground">
                {user.email}
              </div>
            </div>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="start" side="top" className="w-56">
            <DropdownMenuItem onClick={handleLogout}>
              <LogOut /> Log out
            </DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
      </div>
    </div>
  );

  return (
    <div
      className={cn(
        "flex min-h-screen w-full min-w-0 overflow-x-clip bg-background",
        isCourseBuilderRoute &&
          "lg:h-screen lg:max-h-screen lg:overflow-hidden",
      )}
    >
      {/* Desktop sidebar */}
      <aside className="sticky top-0 hidden h-screen w-72 shrink-0 border-r border-sidebar-border bg-sidebar md:block">
        {SidebarInner}
      </aside>

      <div className="flex min-h-0 min-w-0 w-full flex-1 flex-col lg:min-h-0">
        {/* Mobile top bar */}
        <header className="sticky top-0 z-40 flex h-14 items-center gap-2 border-b border-border bg-background/80 px-4 backdrop-blur md:hidden">
          <Sheet open={open} onOpenChange={setOpen}>
            <SheetTrigger render={<Button variant="ghost" size="icon" />}>
              <Menu className="h-5 w-5" />
            </SheetTrigger>
            <SheetContent side="left" className="w-80 bg-sidebar p-0">
              <SheetTitle className="sr-only">Navigation</SheetTitle>
              {SidebarInner}
            </SheetContent>
          </Sheet>
          <Logo />
          <div className="ml-auto flex items-center gap-1">
            <NotificationBell />
            <ThemeToggle />
          </div>
        </header>

        <main
          className={cn(
            "relative min-h-0 w-full min-w-0 flex-1",
            isCourseBuilderRoute && "lg:h-screen lg:max-h-screen lg:overflow-hidden",
          )}
        >
          {children}
        </main>

        {showMobileJumpToTop && showJumpToTop && (
          <button
            type="button"
            aria-label="Jump to top"
            onClick={() => window.scrollTo({ top: 0, behavior: "smooth" })}
            className="fixed bottom-5 right-4 z-50 grid size-11 place-items-center rounded-full border border-primary/20 bg-primary text-primary-foreground shadow-lg shadow-primary/25 transition-transform hover:scale-105 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 md:hidden"
          >
            <ArrowUp className="size-5" />
          </button>
        )}
      </div>
    </div>
  );
}
