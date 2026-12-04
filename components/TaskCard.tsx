import { OverdueBadge, PriorityBadge, StatusBadge } from "@/components/Badges";
import { CalendarIcon, EditIcon, EyeIcon, TrashIcon } from "@/components/icons";
import { formatDate, formatDue, formatDuration } from "@/lib/dates";
import { STATUSES, STATUS_LABELS, type Task, type TaskStatus } from "@/types";

export interface TaskActions {
  onView: (task: Task) => void;
  onEdit: (task: Task) => void;
  onDelete: (task: Task) => void;
  onStatusChange: (task: Task, status: TaskStatus) => void;
  busy: boolean;
}

/** Full card with controls on My Tasks; a compact read-only row elsewhere. */
export function TaskCard({ task, actions }: { task: Task; actions?: TaskActions }) {
  const due = (
    <span className={`inline-flex items-center gap-1 ${task.is_overdue ? "font-medium text-red-700" : ""}`}>
      <CalendarIcon className="size-3.5" />
      {task.due_date ? `Due ${formatDue(task.due_date)}` : formatDue(null)}
    </span>
  );
  const badges = (
    <div className="flex flex-wrap gap-1.5">
      <StatusBadge status={task.status} />
      <PriorityBadge priority={task.priority} />
      {task.is_overdue && <OverdueBadge />}
    </div>
  );
  const plan = [
    task.duration_days && formatDuration(task.duration_days),
    task.assignee && `Assigned to ${task.assignee}`,
    task.dependencies.length > 0 &&
      `${task.is_blocked ? "Waiting for" : "Depends on"}: ${task.dependencies.map((d) => d.title).join(", ")}`,
  ]
    .filter(Boolean)
    .join(" · ");

  if (!actions) {
    return (
      <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-slate-200 bg-white px-3 py-2.5">
        <div className="min-w-0 flex-1 basis-48">
          <p className="text-sm font-medium break-words text-slate-900">{task.title}</p>
          <p className="mt-0.5 text-xs text-slate-500">
            #{task.id} · {due}
          </p>
          {plan && <p className="mt-0.5 text-xs break-words text-slate-500">{plan}</p>}
        </div>
        {badges}
      </div>
    );
  }

  return (
    <article className="card flex flex-col gap-3">
      <div>
        <h3 className="card-title break-words">{task.title}</h3>
        <p className="mt-1 line-clamp-2 text-sm break-words whitespace-pre-line text-slate-600">
          {task.description || <span className="text-slate-400">No description</span>}
        </p>
      </div>
      {badges}
      <div className="flex flex-wrap gap-x-4 gap-y-1 text-xs text-slate-500">
        {due}
        <span>Created {formatDate(task.created_at)}</span>
      </div>
      {plan && <p className="text-xs break-words text-slate-500">{plan}</p>}
      <div className="mt-auto flex items-center justify-between gap-2 border-t border-slate-100 pt-3">
        <select
          className="input w-auto py-1.5 text-xs"
          aria-label={`Status of ${task.title}`}
          value={task.status}
          disabled={actions.busy}
          onChange={(event) => actions.onStatusChange(task, event.target.value as TaskStatus)}
        >
          {STATUSES.map((status) => (
            <option key={status} value={status}>
              {STATUS_LABELS[status]}
            </option>
          ))}
        </select>
        <div className="flex">
          <button type="button" className="icon-btn" title="View details" aria-label={`View ${task.title}`} onClick={() => actions.onView(task)}>
            <EyeIcon className="size-4" />
          </button>
          <button type="button" className="icon-btn" title="Edit" aria-label={`Edit ${task.title}`} onClick={() => actions.onEdit(task)}>
            <EditIcon className="size-4" />
          </button>
          <button type="button" className="icon-btn hover:text-red-600" title="Delete" aria-label={`Delete ${task.title}`} onClick={() => actions.onDelete(task)}>
            <TrashIcon className="size-4" />
          </button>
        </div>
      </div>
    </article>
  );
}
