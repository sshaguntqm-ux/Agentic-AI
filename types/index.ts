export const PRIORITIES = ["low", "medium", "high"] as const;
export const STATUSES = ["pending", "in_progress", "completed"] as const;
export const DUE_FILTERS = ["overdue", "today", "week", "none"] as const;
export const DEADLINE_WINDOWS = ["today", "tomorrow", "week", "overdue", "all"] as const;
export const LOG_STATUSES = [
  "success",
  "partial",
  "failed",
  "needs_clarification",
  "pending_confirmation",
  "cancelled",
] as const;

export type Priority = (typeof PRIORITIES)[number];
export type TaskStatus = (typeof STATUSES)[number];
export type DueFilter = (typeof DUE_FILTERS)[number];
export type DeadlineWindow = (typeof DEADLINE_WINDOWS)[number];
export type LogStatus = (typeof LOG_STATUSES)[number];

export const PRIORITY_LABELS: Record<Priority, string> = {
  low: "Low",
  medium: "Medium",
  high: "High",
};

export const STATUS_LABELS: Record<TaskStatus, string> = {
  pending: "Pending",
  in_progress: "In Progress",
  completed: "Completed",
};

/** A task that must be completed first. */
export interface TaskDependency {
  id: number;
  title: string;
  status: TaskStatus;
}

/** Date-times are server-local "YYYY-MM-DD HH:mm:ss" strings, exactly as MySQL stores them. */
export interface Task {
  id: number;
  user_id: number;
  title: string;
  description: string | null;
  priority: Priority;
  status: TaskStatus;
  due_date: string | null;
  created_at: string;
  duration_days: number | null;
  assignee: string | null;
  dependencies: TaskDependency[];
  /** Computed by the server: due date has passed and the task is not completed. */
  is_overdue: boolean;
  /** Computed by the server: not completed, and a prerequisite is unfinished. */
  is_blocked: boolean;
}

export interface TaskFilters {
  search?: string;
  /** "open" means pending or in progress. */
  status?: TaskStatus | "open";
  priority?: Priority;
  due?: DueFilter;
  /** Exact due day, YYYY-MM-DD. */
  due_date?: string;
  assignee?: string;
  /** Only these tasks. An empty list matches nothing. */
  ids?: number[];
}

export interface User {
  id: number;
  name: string;
  email: string;
}

export interface DashboardData {
  stats: {
    total: number;
    pending: number;
    in_progress: number;
    completed: number;
    overdue: number;
  };
  priorities: Record<Priority, number>;
  recent: Task[];
  upcoming: Task[];
}

export interface TaskSection {
  title: string;
  /** Total matches, which may exceed the number of tasks returned. */
  total: number;
  tasks: Task[];
}

export const TOOL_NAMES = ["create_task", "get_tasks", "update_task", "check_deadlines"] as const;
export type ToolName = (typeof TOOL_NAMES)[number];

/** Plan steps the agent performs itself, on the results of an earlier tool call. */
export const AGENT_ACTIONS = [
  "identify_highest_priority_task",
  "identify_lowest_priority_task",
  "resolve_dependencies",
  "verify_task_creation",
] as const;
export type AgentAction = (typeof AGENT_ACTIONS)[number];

export interface PendingConfirmation {
  /** agent_logs.id of the stored proposal. */
  id: number;
  task_title: string;
  changes: { field: string; from: string | null; to: string | null }[];
}

export interface ToolStep {
  key: string;
  tool: ToolName | AgentAction;
  /** "write" changes the database, "read" only queries or analyses. */
  kind: "read" | "write";
  /** "skipped": a planned step that was not run. */
  status: LogStatus | "skipped";
  message: string;
  /** What the agent extracted from the instruction and passed to the tool. */
  input: Record<string, string>;
  /** False when a successful write turned out to need no database change. */
  changed?: boolean;
  sections: TaskSection[];
  /** Present when the user must pick one of the listed tasks to continue a paused plan. */
  choose?: { run_id: number };
  confirmation?: PendingConfirmation;
}

export interface AgentReply {
  mode: "mock";
  reply: string;
  /** The executed plan steps, in order. Empty when nothing was run. */
  steps: ToolStep[];
}

export interface AgentLog {
  id: number;
  user_instruction: string;
  tool_name: string | null;
  action_details: unknown;
  execution_status: string;
  created_at: string;
}

export type ApiResponse<T> =
  | { success: true; data: T }
  | { success: false; error: { message: string; fields?: Record<string, string> } };
