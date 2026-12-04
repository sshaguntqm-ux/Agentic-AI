"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { ActivityIcon, AgentIcon, CloseIcon, DashboardIcon, TasksIcon } from "@/components/icons";

export const NAV_ITEMS = [
  { href: "/dashboard", label: "Dashboard", description: "Your tasks at a glance", Icon: DashboardIcon },
  { href: "/tasks", label: "My Tasks", description: "Create, edit and organise your tasks", Icon: TasksIcon },
  { href: "/agent", label: "AI Agent", description: "Manage tasks by typing instructions (mock mode)", Icon: AgentIcon },
  { href: "/activity", label: "Agent Activity", description: "History of agent operations", Icon: ActivityIcon },
];

/** Always visible on large screens; a slide-in drawer on smaller ones. */
export function Sidebar({ open, onClose }: { open: boolean; onClose: () => void }) {
  const pathname = usePathname();
  return (
    <>
      {open && <div className="fixed inset-0 z-30 bg-slate-900/50 lg:hidden" onClick={onClose} aria-hidden="true" />}
      <aside
        id="sidebar"
        className={`fixed inset-y-0 left-0 z-40 flex w-64 flex-col border-r border-slate-200 bg-white lg:visible lg:translate-x-0 ${
          open ? "translate-x-0" : "invisible -translate-x-full"
        }`}
      >
        <div className="flex h-16 items-center justify-between border-b border-slate-200 px-5">
          <span className="text-base font-bold text-indigo-700">Smart Task Manager</span>
          <button type="button" className="icon-btn lg:hidden" aria-label="Close menu" onClick={onClose}>
            <CloseIcon className="size-4" />
          </button>
        </div>
        <nav aria-label="Main" className="space-y-1 p-3">
          {NAV_ITEMS.map(({ href, label, Icon }) => {
            const active = pathname === href || pathname.startsWith(`${href}/`);
            return (
              <Link
                key={href}
                href={href}
                onClick={onClose}
                aria-current={active ? "page" : undefined}
                className={`flex items-center gap-3 rounded-lg px-3 py-2.5 text-sm font-medium ${
                  active ? "bg-indigo-50 text-indigo-700" : "text-slate-600 hover:bg-slate-100 hover:text-slate-900"
                }`}
              >
                <Icon />
                {label}
              </Link>
            );
          })}
        </nav>
      </aside>
    </>
  );
}
