import { PRIORITY_LABELS, STATUS_LABELS, type Priority, type TaskStatus } from "@/types";

const PRIORITY_STYLES: Record<Priority, string> = {
  low: "bg-slate-100 text-slate-700 ring-slate-300",
  medium: "bg-amber-50 text-amber-800 ring-amber-300",
  high: "bg-red-50 text-red-700 ring-red-300",
};

const STATUS_STYLES: Record<TaskStatus, string> = {
  pending: "bg-slate-100 text-slate-700 ring-slate-300",
  in_progress: "bg-blue-50 text-blue-700 ring-blue-300",
  completed: "bg-emerald-50 text-emerald-700 ring-emerald-300",
};

export function PriorityBadge({ priority }: { priority: Priority }) {
  return <span className={`badge ${PRIORITY_STYLES[priority]}`}>{PRIORITY_LABELS[priority]} priority</span>;
}

export function StatusBadge({ status }: { status: TaskStatus }) {
  return <span className={`badge ${STATUS_STYLES[status]}`}>{STATUS_LABELS[status]}</span>;
}

export function OverdueBadge() {
  return <span className="badge bg-red-600 text-white ring-red-600">Overdue</span>;
}
