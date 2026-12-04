"use client";

import { usePathname } from "next/navigation";
import { MenuIcon } from "@/components/icons";
import { NAV_ITEMS } from "@/components/Sidebar";

export function Header({ menuOpen, onOpenMenu }: { menuOpen: boolean; onOpenMenu: () => void }) {
  const pathname = usePathname();
  const page = NAV_ITEMS.find((item) => pathname.startsWith(item.href));
  return (
    <header className="sticky top-0 z-20 flex h-16 items-center gap-3 border-b border-slate-200 bg-white px-4 sm:px-6">
      <button
        type="button"
        className="icon-btn -ml-2 lg:hidden"
        aria-label="Open menu"
        aria-controls="sidebar"
        aria-expanded={menuOpen}
        onClick={onOpenMenu}
      >
        <MenuIcon />
      </button>
      <div className="min-w-0">
        <h1 className="truncate text-lg font-semibold">{page?.label ?? "Smart Task Manager"}</h1>
        {page && <p className="truncate text-xs text-slate-500">{page.description}</p>}
      </div>
    </header>
  );
}
