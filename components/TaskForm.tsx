"use client";

import { useRef, useState, type FormEvent, type ReactNode } from "react";
import { Spinner } from "@/components/ui";
import { ApiError } from "@/lib/api-client";
import { fieldErrors, LIMITS, taskCreateSchema } from "@/lib/validation";
import { PRIORITIES, PRIORITY_LABELS, STATUSES, STATUS_LABELS, type Task } from "@/types";

export type TaskFormValues = ReturnType<typeof taskCreateSchema.parse>;

interface TaskFormProps {
  /** Present when editing. */
  task?: Task;
  onSubmit: (values: TaskFormValues) => Promise<void>;
  onCancel: () => void;
}

function Field({ id, label, error, children }: { id: string; label: string; error?: string; children: ReactNode }) {
  return (
    <div>
      <label htmlFor={id} className="label">
        {label}
      </label>
      {children}
      {error && (
        <p id={`${id}-error`} className="field-error">
          {error}
        </p>
      )}
    </div>
  );
}

export function TaskForm({ task, onSubmit, onCancel }: TaskFormProps) {
  const initialTime = task?.due_date?.slice(11, 16) ?? "";
  const [values, setValues] = useState({
    title: task?.title ?? "",
    description: task?.description ?? "",
    priority: task?.priority ?? "medium",
    status: task?.status ?? "pending",
    date: task?.due_date?.slice(0, 10) ?? "",
    // 23:59 is how a date without a time is stored.
    time: initialTime === "23:59" ? "" : initialTime,
  });
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [formError, setFormError] = useState("");
  const [saving, setSaving] = useState(false);
  const dateRef = useRef<HTMLInputElement>(null);
  const timeRef = useRef<HTMLInputElement>(null);

  const set = (name: keyof typeof values) => (event: { target: { value: string } }) => {
    setValues((current) => ({ ...current, [name]: event.target.value }));
    const errorKey = name === "date" || name === "time" ? "due_date" : name;
    setErrors((current) => ({ ...current, [errorKey]: "" }));
  };

  const inputProps = (id: string, errorKey: string) => ({
    id,
    className: `input ${errors[errorKey] ? "input-invalid" : ""}`,
    "aria-invalid": Boolean(errors[errorKey]),
    "aria-describedby": errors[errorKey] ? `${id}-error` : undefined,
  });

  async function handleSubmit(event: FormEvent) {
    event.preventDefault();
    setFormError("");
    const { date, time, ...rest } = values;

    // A half-typed native date or time reports an empty value, so check for it.
    let dueError = "";
    if (dateRef.current?.validity.badInput || timeRef.current?.validity.badInput) {
      dueError = "Enter a complete date and time, or clear the field.";
    } else if (time && !date) {
      dueError = "Choose a date for this time.";
    }

    const parsed = taskCreateSchema.safeParse({
      ...rest,
      due_date: date ? (time ? `${date} ${time}` : date) : null,
    });
    if (!parsed.success || dueError) {
      setErrors({ ...(parsed.success ? {} : fieldErrors(parsed.error)), ...(dueError && { due_date: dueError }) });
      return;
    }

    setSaving(true);
    try {
      await onSubmit(parsed.data);
    } catch (error) {
      if (error instanceof ApiError && error.fields) setErrors(error.fields);
      setFormError(error instanceof Error ? error.message : "Could not save the task.");
      setSaving(false);
    }
  }

  return (
    <form noValidate onSubmit={handleSubmit} className="space-y-4">
      <Field id="task-title" label="Title *" error={errors.title}>
        <input {...inputProps("task-title", "title")} value={values.title} onChange={set("title")} maxLength={LIMITS.title} autoFocus />
      </Field>
      <Field id="task-description" label="Description" error={errors.description}>
        <textarea {...inputProps("task-description", "description")} rows={3} value={values.description} onChange={set("description")} />
      </Field>
      <div className="grid gap-4 sm:grid-cols-2">
        <Field id="task-priority" label="Priority" error={errors.priority}>
          <select {...inputProps("task-priority", "priority")} value={values.priority} onChange={set("priority")}>
            {PRIORITIES.map((p) => (
              <option key={p} value={p}>
                {PRIORITY_LABELS[p]}
              </option>
            ))}
          </select>
        </Field>
        <Field id="task-status" label="Status" error={errors.status}>
          <select {...inputProps("task-status", "status")} value={values.status} onChange={set("status")}>
            {STATUSES.map((s) => (
              <option key={s} value={s}>
                {STATUS_LABELS[s]}
              </option>
            ))}
          </select>
        </Field>
        <Field id="task-date" label="Due date" error={errors.due_date}>
          <input {...inputProps("task-date", "due_date")} ref={dateRef} type="date" value={values.date} onChange={set("date")} />
        </Field>
        <Field id="task-time" label="Due time (optional)">
          <input {...inputProps("task-time", "due_date")} ref={timeRef} type="time" value={values.time} onChange={set("time")} />
        </Field>
      </div>
      {formError && (
        <p role="alert" className="rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700">
          {formError}
        </p>
      )}
      <div className="flex justify-end gap-2">
        <button type="button" className="btn btn-secondary" onClick={onCancel} disabled={saving}>
          Cancel
        </button>
        <button type="submit" className="btn btn-primary" disabled={saving}>
          {saving && <Spinner />}
          {task ? "Save changes" : "Create task"}
        </button>
      </div>
    </form>
  );
}
