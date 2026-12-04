"use client";

import { useCallback, useEffect, useState } from "react";
import { PriorityBadge, StatusBadge, OverdueBadge } from "@/components/Badges";
import { PlusIcon } from "@/components/icons";
import { Modal } from "@/components/Modal";
import { TaskCard } from "@/components/TaskCard";
import { TaskForm, type TaskFormValues } from "@/components/TaskForm";
import { useToast } from "@/components/Toast";
import { EmptyState, ErrorAlert, Loading, Spinner } from "@/components/ui";
import { apiRequest } from "@/lib/api-client";
import { formatDateTime, formatDue, formatDuration } from "@/lib/dates";
import { PRIORITIES, PRIORITY_LABELS, STATUSES, STATUS_LABELS, type Task, type TaskStatus } from "@/types";

const NO_FILTERS = { search: "", status: "", priority: "", due: "", due_date: "" };

type Dialog =
  | { type: "create" }
  | { type: "view" | "edit" | "delete"; task: Task }
  | null;

export function TaskManager() {
  const notify = useToast();
  const [filters, setFilters] = useState(NO_FILTERS);
  const [search, setSearch] = useState("");
  const [tasks, setTasks] = useState<Task[] | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [version, setVersion] = useState(0);
  const [dialog, setDialog] = useState<Dialog>(null);
  const [busyId, setBusyId] = useState<number | null>(null);

  const reload = useCallback(() => setVersion((v) => v + 1), []);
  const close = useCallback(() => setDialog(null), []);

  // Wait for a pause in typing before searching.
  useEffect(() => {
    const timer = setTimeout(() => setFilters((f) => (f.search === search ? f : { ...f, search })), 300);
    return () => clearTimeout(timer);
  }, [search]);

  useEffect(() => {
    const controller = new AbortController();
    const { due, due_date, ...rest } = filters;
    // "date" is a UI choice: it sends the chosen day instead of a preset.
    const query = new URLSearchParams(
      due === "date" ? { ...rest, due_date } : { ...rest, due },
    );
    setLoading(true);
    apiRequest<Task[]>(`/api/tasks?${query}`, { signal: controller.signal })
      .then((result) => {
        setTasks(result);
        setError("");
        setLoading(false);
      })
      .catch((cause: Error) => {
        if (controller.signal.aborted) return;
        setError(cause.message);
        setLoading(false);
      });
    return () => controller.abort();
  }, [filters, version]);

  async function saveTask(values: TaskFormValues, task?: Task) {
    await apiRequest<Task>(task ? `/api/tasks/${task.id}` : "/api/tasks", {
      method: task ? "PUT" : "POST",
      body: values,
    });
    close();
    notify("success", task ? "Task updated." : "Task created.");
    reload();
  }

  async function changeStatus(task: Task, status: TaskStatus) {
    setBusyId(task.id);
    try {
      await apiRequest<Task>(`/api/tasks/${task.id}`, { method: "PUT", body: { status } });
      notify("success", `Status changed to ${STATUS_LABELS[status]}.`);
    } catch (cause) {
      notify("error", (cause as Error).message);
    } finally {
      setBusyId(null);
      reload();
    }
  }

  async function removeTask(task: Task) {
    setBusyId(task.id);
    try {
      await apiRequest(`/api/tasks/${task.id}`, { method: "DELETE" });
      notify("success", "Task deleted.");
    } catch (cause) {
      notify("error", (cause as Error).message);
    } finally {
      setBusyId(null);
      close();
      reload();
    }
  }

  const filtered = Object.values(filters).some(Boolean) || search !== "";
  const setFilter = (name: keyof typeof NO_FILTERS, value: string) =>
    setFilters((current) => ({ ...current, [name]: value }));
  const clearFilters = () => {
    setSearch("");
    setFilters(NO_FILTERS);
  };

  return (
    <div className="space-y-4">
      <div className="card space-y-3">
        <div className="flex flex-col gap-3 sm:flex-row">
          <input
            type="search"
            className="input"
            placeholder="Search tasks by title…"
            aria-label="Search tasks by title"
            maxLength={100}
            value={search}
            onChange={(e) => setSearch(e.target.value)}
          />
          <button type="button" className="btn btn-primary shrink-0" onClick={() => setDialog({ type: "create" })}>
            <PlusIcon className="size-4" />
            Add task
          </button>
        </div>
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
          <select className="input" aria-label="Filter by status" value={filters.status} onChange={(e) => setFilter("status", e.target.value)}>
            <option value="">All statuses</option>
            {STATUSES.map((s) => (
              <option key={s} value={s}>
                {STATUS_LABELS[s]}
              </option>
            ))}
          </select>
          <select className="input" aria-label="Filter by priority" value={filters.priority} onChange={(e) => setFilter("priority", e.target.value)}>
            <option value="">All priorities</option>
            {PRIORITIES.map((p) => (
              <option key={p} value={p}>
                {PRIORITY_LABELS[p]}
              </option>
            ))}
          </select>
          <select className="input" aria-label="Filter by due date" value={filters.due} onChange={(e) => setFilter("due", e.target.value)}>
            <option value="">Any due date</option>
            <option value="overdue">Overdue</option>
            <option value="today">Due today</option>
            <option value="week">Due in the next 7 days</option>
            <option value="none">No due date</option>
            <option value="date">On a specific date…</option>
          </select>
          {filters.due === "date" && (
            <input
              type="date"
              className="input"
              aria-label="Due on date"
              value={filters.due_date}
              onChange={(e) => setFilter("due_date", e.target.value)}
            />
          )}
        </div>
        <div className="flex min-h-5 items-center justify-between text-sm text-slate-500">
          <span className="inline-flex items-center gap-2" role="status">
            {loading && tasks && <Spinner className="size-3.5" />}
            {tasks && !error && `${tasks.length} task${tasks.length === 1 ? "" : "s"}`}
          </span>
          {filtered && (
            <button type="button" className="cursor-pointer font-medium text-indigo-600 hover:underline" onClick={clearFilters}>
              Clear filters
            </button>
          )}
        </div>
      </div>

      {error ? (
        <ErrorAlert
          message={error}
          action={
            <button type="button" className="btn btn-secondary btn-sm" onClick={reload} disabled={loading}>
              Try again
            </button>
          }
        />
      ) : !tasks ? (
        <Loading label="Loading tasks…" />
      ) : tasks.length === 0 ? (
        filtered ? (
          <EmptyState
            title="No tasks match these filters"
            action={
              <button type="button" className="btn btn-secondary" onClick={clearFilters}>
                Clear filters
              </button>
            }
          />
        ) : (
          <EmptyState title="No tasks yet" message="Add your first task, or ask the AI Agent to create one." />
        )
      ) : (
        <div className="grid gap-4 md:grid-cols-2 2xl:grid-cols-3">
          {tasks.map((task) => (
            <TaskCard
              key={task.id}
              task={task}
              actions={{
                onView: (t) => setDialog({ type: "view", task: t }),
                onEdit: (t) => setDialog({ type: "edit", task: t }),
                onDelete: (t) => setDialog({ type: "delete", task: t }),
                onStatusChange: changeStatus,
                busy: busyId === task.id,
              }}
            />
          ))}
        </div>
      )}

      {dialog?.type === "create" && (
        <Modal title="Add task" onClose={close}>
          <TaskForm onSubmit={(values) => saveTask(values)} onCancel={close} />
        </Modal>
      )}
      {dialog?.type === "edit" && (
        <Modal title="Edit task" onClose={close}>
          <TaskForm task={dialog.task} onSubmit={(values) => saveTask(values, dialog.task)} onCancel={close} />
        </Modal>
      )}
      {dialog?.type === "view" && (
        <Modal title="Task details" onClose={close}>
          <div className="space-y-4">
            <div>
              <h3 className="font-semibold break-words">{dialog.task.title}</h3>
              <p className="mt-1 text-sm break-words whitespace-pre-line text-slate-600">
                {dialog.task.description || "No description"}
              </p>
            </div>
            <div className="flex flex-wrap gap-1.5">
              <StatusBadge status={dialog.task.status} />
              <PriorityBadge priority={dialog.task.priority} />
              {dialog.task.is_overdue && <OverdueBadge />}
            </div>
            <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1 text-sm">
              <dt className="text-slate-500">Task ID</dt>
              <dd>#{dialog.task.id}</dd>
              <dt className="text-slate-500">Due date</dt>
              <dd>{formatDue(dialog.task.due_date)}</dd>
              <dt className="text-slate-500">Created</dt>
              <dd>{formatDateTime(dialog.task.created_at)}</dd>
              {dialog.task.duration_days && (
                <>
                  <dt className="text-slate-500">Duration</dt>
                  <dd>{formatDuration(dialog.task.duration_days)}</dd>
                </>
              )}
              {dialog.task.assignee && (
                <>
                  <dt className="text-slate-500">Assigned to</dt>
                  <dd className="break-words">{dialog.task.assignee}</dd>
                </>
              )}
              {dialog.task.dependencies.length > 0 && (
                <>
                  <dt className="text-slate-500">Depends on</dt>
                  <dd className="break-words">
                    {dialog.task.dependencies.map((d) => (
                      <span key={d.id} className="block">
                        {d.title} ({STATUS_LABELS[d.status]})
                      </span>
                    ))}
                  </dd>
                </>
              )}
            </dl>
            <div className="flex justify-end gap-2">
              <button type="button" className="btn btn-secondary" onClick={close}>
                Close
              </button>
              <button type="button" className="btn btn-primary" onClick={() => setDialog({ type: "edit", task: dialog.task })}>
                Edit task
              </button>
            </div>
          </div>
        </Modal>
      )}
      {dialog?.type === "delete" && (
        <Modal title="Delete task?" onClose={close}>
          <p className="text-sm break-words text-slate-600">
            “{dialog.task.title}” will be permanently deleted. This cannot be undone.
          </p>
          <div className="mt-5 flex justify-end gap-2">
            <button type="button" className="btn btn-secondary" onClick={close} autoFocus>
              Cancel
            </button>
            <button
              type="button"
              className="btn btn-danger"
              disabled={busyId === dialog.task.id}
              onClick={() => removeTask(dialog.task)}
            >
              {busyId === dialog.task.id && <Spinner />}
              Delete task
            </button>
          </div>
        </Modal>
      )}
    </div>
  );
}
