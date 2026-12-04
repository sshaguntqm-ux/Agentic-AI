// Every sentence the Mock Agent says is composed here or by a parser: fixed
// templates filled with values returned by the tools.
import { formatDue, formatDuration } from "@/lib/dates";
import {
  PRIORITY_LABELS,
  STATUS_LABELS,
  type DeadlineWindow,
  type Priority,
  type Task,
  type TaskStatus,
} from "@/types";

export const SUPPORTED = "You can ask me to create tasks, view tasks, update tasks, or check deadlines.";

export const UNSUPPORTED_REPLY = `I could not identify the requested action. ${SUPPORTED}`;

export const HELP_REPLY = `I am a rule-based Mock Agent, not an AI model, so I understand set phrasings only. ${SUPPORTED} Try one of the example prompts.`;

export const DELETE_REPLY =
  "I do not delete tasks. Open My Tasks and use the delete button, which asks you to confirm first. Nothing was changed.";

export const MULTIPLE_MATCHES =
  "I found multiple tasks matching your request. Please specify which task you want to update.";

const count = (n: number, adjective = "") => {
  const noun = `${adjective ? `${adjective} ` : ""}task${n === 1 ? "" : "s"}`;
  return `${n === 0 ? "no" : n} ${noun}`;
};

const dependencyNames = (task: Task) => task.dependencies.map((d) => d.title).join(", ");

export function createdReply(task: Task): string {
  const details = [
    task.due_date && `Due: ${formatDue(task.due_date)}.`,
    task.duration_days && `Duration: ${formatDuration(task.duration_days)}.`,
    task.assignee && `Assigned to: ${task.assignee}.`,
    task.dependencies.length > 0 && `Depends on: ${dependencyNames(task)}.`,
  ].filter(Boolean);
  return [
    `Your task '${task.title}' has been created successfully. Priority: ${PRIORITY_LABELS[task.priority]}. Status: ${STATUS_LABELS[task.status]}.`,
    ...details,
  ].join(" ");
}

export function duplicateReply(task: Task, recent: boolean, linked: Task[]): string {
  const when = recent ? "was created moments ago" : "already exists";
  const added = linked.length ? ` I added the missing dependency on ${linked.map((t) => `'${t.title}'`).join(", ")}.` : "";
  return `A task '${task.title}' with the same details ${when} (#${task.id}), so I did not create a duplicate.${added}`;
}

/** "pending", "in-progress" or "unfinished", as used before the word "task". */
export const statusWord = (status: TaskStatus | "open") =>
  status === "open" ? "unfinished" : STATUS_LABELS[status].toLowerCase().replace(" ", "-");

export function listReply(
  total: number,
  shown: number,
  filters: { status?: TaskStatus | "open"; priority?: Priority; search?: string; assignee?: string },
) {
  const adjective = [filters.priority && `${filters.priority}-priority`, filters.status && statusWord(filters.status)]
    .filter(Boolean)
    .join(" ");
  const about = [
    filters.search && ` matching '${filters.search}'`,
    filters.assignee && ` assigned to ${filters.assignee}`,
  ]
    .filter(Boolean)
    .join("");
  const limited = total > shown ? ` Showing the newest ${shown}.` : "";
  return `You have ${count(total, adjective)}${about}.${limited}`;
}

export function updatedReply(task: Task, fields: string[]): string {
  const values = fields.map((field) => {
    if (field === "status") return `Status: ${STATUS_LABELS[task.status]}`;
    if (field === "priority") return `Priority: ${PRIORITY_LABELS[task.priority]}`;
    if (field === "due_date") return `Due: ${formatDue(task.due_date)}`;
    if (field === "title") return `Title: ${task.title}`;
    if (field === "assignee") return task.assignee ? `Assigned to: ${task.assignee}` : "Unassigned";
    if (field === "duration_days") {
      return task.duration_days ? `Duration: ${formatDuration(task.duration_days)}` : "Duration removed";
    }
    if (field === "dependencies") return `Depends on: ${dependencyNames(task)}`;
    return task.description ? "Description updated" : "Description removed";
  });
  return `Your task '${task.title}' has been updated. ${values.join(". ")}.`;
}

export const unchangedReply = (task: Task) => `Your task '${task.title}' already has those values, so nothing changed.`;

export const confirmationReply = (task: Task) =>
  `This would discard saved information in '${task.title}', so nothing has changed yet. Please press Confirm or Cancel.`;

export const notFoundReply = (reference: string) =>
  `I could not find a task matching '${reference}'. Nothing was changed.`;

export const WHICH_TASK = "Which task do you want to update? Please choose one.";

const PERIODS: Record<Exclude<DeadlineWindow, "all" | "overdue">, string> = {
  today: "due today",
  tomorrow: "due tomorrow",
  week: "due in the next 7 days",
};

export function deadlineReply(
  window: DeadlineWindow,
  includeCompleted: boolean,
  totals: { main: number; overdue: number },
): string {
  const adjective = includeCompleted ? "" : "unfinished";
  const note = includeCompleted ? " Completed tasks are included." : "";
  if (window === "overdue") {
    return includeCompleted
      ? `You have ${count(totals.main)} past the due date.${note}`
      : `You have ${count(totals.main, "overdue")}.`;
  }
  if (window === "all") {
    return `You have ${count(totals.overdue, "overdue")} and ${count(totals.main, "upcoming")} in the next 7 days.${note}`;
  }
  const overdue = window === "week" && totals.overdue ? ` You also have ${count(totals.overdue, "overdue")}.` : "";
  return `You have ${count(totals.main, adjective)} ${PERIODS[window]}.${note}${overdue}`;
}

export const noLongerReply = (task: Task, status: TaskStatus | "open") =>
  `'${task.title}' is no longer ${statusWord(status)}, so I did not change it.`;

const quoted = (tasks: Task[]) => tasks.map((task) => `'${task.title}'`).join(", ");

export function rankedReply(extreme: "highest" | "lowest", tasks: Task[], group: string): string {
  const level = PRIORITY_LABELS[tasks[0].priority];
  return tasks.length === 1
    ? `The ${extreme}-priority ${group}task is ${quoted(tasks)} (${level} priority).`
    : `${tasks.length} ${group}tasks share the ${extreme} priority (${level}): ${quoted(tasks)}.`;
}

export const tieReply = (extreme: "highest" | "lowest", tasks: Task[]) =>
  `${tasks.length} tasks share the ${extreme} priority (${PRIORITY_LABELS[tasks[0].priority]}). Which one do you mean? Nothing has been changed yet.`;

export const chosenReply = (task: Task) => `You chose '${task.title}'.`;

export const NOTHING_TO_RANK = "No matching tasks were found, so no action was necessary.";
export const NOTHING_TO_UPDATE = "There was no matching task to update, so no action was necessary.";
export const WHICH_ONE = "More than one task matches. Which one do you mean? It has not been changed.";
export const tooManyReply = (count: number, limit: number) =>
  `That would change ${count} tasks at once, and I stop at ${limit}. Nothing was changed by this step.`;
export const dependencyReply = (order: number) => `Not run, because step ${order} did not succeed.`;
export const AWAITING_CONFIRMATION =
  "Not run, because an earlier change is waiting for your confirmation. Ask again after you decide.";

export const nothingRunReply = (reason: string, clause?: string) =>
  `I did not run anything${clause ? `, because I could not safely follow "${clause}"` : ""}. ${reason}`;

/** One message stays as it is; several are numbered in the order they ran. */
export function summaryReply(
  messages: string[],
  counts: { succeeded: number; failed: number; skipped: number },
  waitingSteps: number,
): string {
  const lines = messages.length === 1 ? messages : messages.map((message, i) => `${i + 1}. ${message}`);
  if (messages.length > 1 && counts.failed + counts.skipped > 0) {
    lines.push(`Summary: ${counts.succeeded} succeeded, ${counts.failed} failed, ${counts.skipped} not run.`);
  }
  if (waitingSteps > 0) {
    lines.push(`${waitingSteps} more step${waitingSteps === 1 ? "" : "s"} will run after you choose.`);
  }
  return lines.join("\n");
}

export const allBlockedReply = (tasks: Task[]) =>
  `Every matching task is waiting for an unfinished task, so none can be started yet: ${quoted(tasks)}.`;

export const blockedNote = (count: number) =>
  ` (${count} task${count === 1 ? " that is" : "s that are"} waiting for others left out.)`;

export const unknownDependencyReply = (name: string) =>
  `I could not find an existing task matching '${name}'. Nothing was created or changed.`;

export const ambiguousDependencyReply = (name: string, tasks: Task[]) =>
  `'${name}' matches several tasks: ${tasks.map((t) => `#${t.id} '${t.title}'`).join(", ")}. Use the exact name. Nothing was created or changed.`;

export const resolvedReply = (names: string[]) => `Found the existing tasks: ${names.join(", ")}.`;

export interface BatchOutcome {
  total: number;
  /** In the order the user listed them. */
  saved: { task: Task; existed: boolean }[];
  failed: { title: string; reason: string }[];
  problems: string[];
  notes: string[];
}

function describeSaved({ task, existed }: BatchOutcome["saved"][number], index: number): string {
  const parts = [
    task.duration_days ? formatDuration(task.duration_days) : "no duration",
    task.priority !== "medium" && `${task.priority} priority`,
    task.assignee && `assigned to ${task.assignee}`,
    task.due_date && `due ${formatDue(task.due_date)}`,
    task.dependencies.length ? `depends on: ${dependencyNames(task)}` : "no dependencies",
  ].filter(Boolean);
  return `${index + 1}. ${task.title} — ${parts.join(" — ")}${existed ? " (already existed)" : ""}`;
}

/** The final report of a task list, built from the rows read back from the database. */
export function batchReply({ total, saved, failed, problems, notes }: BatchOutcome): string {
  const created = saved.filter((s) => !s.existed).length;
  const existed = saved.length - created;
  const headline = [
    `Created ${created} of ${total} task${total === 1 ? "" : "s"}.`,
    existed && `${existed} already existed and ${existed === 1 ? "was" : "were"} not duplicated.`,
  ]
    .filter(Boolean)
    .join(" ");
  const errors = [...failed.map((f) => `'${f.title}' was not created: ${f.reason}`), ...problems];
  return [
    headline,
    ...saved.map(describeSaved),
    errors.length ? `Errors:\n${errors.map((e) => `- ${e}`).join("\n")}` : "Errors: none.",
    ...notes,
  ].join("\n");
}
