import type { TaskPatch } from "@/lib/tasks";
import type { DeadlineWindow, Priority, TaskStatus, ToolName } from "@/types";

/** A description of a group of tasks. */
export interface TaskQuery {
  status?: TaskStatus | "open";
  priority?: Priority;
  search?: string;
  assignee?: string;
  /** A deadline period; such groups are read with check_deadlines. */
  window?: DeadlineWindow;
}

export type Selector = "highest" | "lowest";

/** What an update applies to, as far as the words alone can tell. */
export type Target =
  | { type: "id"; id: number }
  /** A title. `fallback` reads leading words such as "pending" as filters instead. */
  | { type: "name"; name: string; fallback?: { name: string; query: TaskQuery } }
  /** "it", "that task": decided by the earlier steps. */
  | { type: "one" }
  /** "them", "their": the group found by an earlier step. */
  | { type: "many" }
  | { type: "query"; query: TaskQuery; plural: boolean }
  | { type: "ranked"; selector: Selector; query: TaskQuery; plural: boolean; refersBack: boolean };

export interface CreateInput {
  title: string;
  description: string | null;
  priority: Priority;
  due_date: string | null;
  duration_days: number | null;
  assignee: string | null;
}

/** A prerequisite: another task of the same list, or an existing task by name. */
export type Dependency = { index: number } | { name: string };

export interface BatchTask {
  input: CreateInput;
  dependsOn: Dependency[];
}

/** The meaning of one clause. */
export type Operation =
  /** `needs` names existing tasks the new one waits for. */
  | { kind: "create"; input: CreateInput; needs: string[] }
  /** Several tasks, or any task with dependencies. `notes` are shown in the result. */
  | { kind: "createMany"; tasks: BatchTask[]; notes: string[] }
  /** Makes existing tasks wait for other existing tasks. */
  | { kind: "link"; subject: string; prerequisites: string }
  | { kind: "list"; query: TaskQuery; countOnly: boolean; refersBack: boolean }
  | { kind: "deadlines"; window: DeadlineWindow; includeCompleted: boolean }
  /** `actionable`: the user wants to work on the result, so blocked tasks do not count. */
  | { kind: "rank"; selector: Selector; query: TaskQuery; plural: boolean; refersBack: boolean; actionable?: boolean }
  | { kind: "update"; target: Target; changes: TaskPatch }
  | { kind: "clarify"; tool: ToolName | null; message: string }
  | { kind: "delete" }
  | { kind: "help" }
  | { kind: "unsupported" };

export const clarify = (tool: ToolName | null, message: string): Operation => ({ kind: "clarify", tool, message });
