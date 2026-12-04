// The only place that reads or writes the tasks table. API routes and agent tools
// both go through these functions, and every statement is scoped to a user_id.
import "server-only";
import type { PoolConnection } from "mysql2/promise";
import { execute, query, transaction, type SqlValue } from "@/lib/db";
import { addDays, toSqlDate, toSqlDateTime } from "@/lib/dates";
import { AppError } from "@/lib/errors";
import type {
  DashboardData,
  DeadlineWindow,
  Priority,
  Task,
  TaskDependency,
  TaskFilters,
  TaskSection,
  TaskStatus,
} from "@/types";

export interface NewTask {
  title: string;
  description: string | null;
  priority: Priority;
  status: TaskStatus;
  due_date: string | null;
  duration_days?: number | null;
  assignee?: string | null;
}

export type TaskPatch = Partial<NewTask>;

// priority and status may be NULL in rows created outside the app.
const PRIORITY = "COALESCE(priority, 'medium')";
const STATUS = "COALESCE(status, 'pending')";
const IS_OPEN = `${STATUS} <> 'completed'`;

/** The first placeholder is the current server time, used to compute is_overdue. */
const SELECT_TASKS = `
  SELECT id, user_id, title, description,
         ${PRIORITY} AS priority,
         ${STATUS} AS status,
         due_date, created_at, duration_days, assignee,
         (due_date IS NOT NULL AND due_date < ? AND ${IS_OPEN}) AS is_overdue
    FROM tasks`;

interface Selection {
  where: string[];
  params: SqlValue[];
}

async function selectTasks(
  userId: number,
  { where, params }: Selection,
  options: { orderBy?: "newest" | "due"; limit?: number; connection?: PoolConnection } = {},
): Promise<Task[]> {
  const orderBy =
    options.orderBy === "due" ? "due_date ASC, id ASC" : "created_at DESC, id DESC";
  const values: SqlValue[] = [toSqlDateTime(new Date()), userId, ...params];
  let sql = `${SELECT_TASKS} WHERE ${["user_id = ?", ...where].join(" AND ")} ORDER BY ${orderBy}`;
  if (options.limit) {
    sql += " LIMIT ?";
    // MySQL 8 expects LIMIT parameters of prepared statements as strings.
    values.push(String(Math.trunc(options.limit)));
  }
  const rows = await query<Task>(sql, values, options.connection);
  return withDependencies(userId, rows, options.connection);
}

const placeholders = (count: number) => Array(count).fill("?").join(", ");

/** Adds each task's prerequisites. Both ends must belong to the same user. */
async function withDependencies(userId: number, rows: Task[], connection?: PoolConnection): Promise<Task[]> {
  const links = rows.length
    ? await query<TaskDependency & { task_id: number }>(
        `SELECT d.task_id, p.id, p.title, COALESCE(p.status, 'pending') AS status
           FROM task_dependencies d
           JOIN tasks p ON p.id = d.depends_on_task_id AND p.user_id = ?
          WHERE d.task_id IN (${placeholders(rows.length)})
          ORDER BY p.id`,
        [userId, ...rows.map((row) => row.id)],
        connection,
      )
    : [];
  const byTask = new Map<number, TaskDependency[]>();
  for (const { task_id, id, title, status } of links) {
    byTask.set(task_id, [...(byTask.get(task_id) ?? []), { id, title, status }]);
  }
  return rows.map((row) => {
    const dependencies = byTask.get(row.id) ?? [];
    return {
      ...row,
      dependencies,
      is_overdue: Boolean(row.is_overdue),
      is_blocked: row.status !== "completed" && dependencies.some((d) => d.status !== "completed"),
    };
  });
}

async function countTasks(userId: number, { where, params }: Selection): Promise<number> {
  const [row] = await query<{ total: number }>(
    `SELECT COUNT(*) AS total FROM tasks WHERE ${["user_id = ?", ...where].join(" AND ")}`,
    [userId, ...params],
  );
  return Number(row.total);
}

function buildSelection(filters: TaskFilters): Selection {
  const where: string[] = [];
  const params: SqlValue[] = [];
  const now = new Date();

  // Every word must appear in the title, in any order.
  for (const word of (filters.search ?? "").split(/\s+/).filter(Boolean).slice(0, 8)) {
    where.push("title LIKE ?");
    params.push(`%${word.replace(/[\\%_]/g, "\\$&")}%`);
  }
  if (filters.status === "open") {
    where.push(IS_OPEN);
  } else if (filters.status) {
    where.push(`${STATUS} = ?`);
    params.push(filters.status);
  }
  if (filters.priority) {
    where.push(`${PRIORITY} = ?`);
    params.push(filters.priority);
  }
  if (filters.due === "overdue") {
    where.push("due_date < ?", IS_OPEN);
    params.push(toSqlDateTime(now));
  } else if (filters.due === "today") {
    where.push("DATE(due_date) = ?");
    params.push(toSqlDate(now));
  } else if (filters.due === "week") {
    where.push("DATE(due_date) BETWEEN ? AND ?");
    params.push(toSqlDate(now), toSqlDate(addDays(now, 7)));
  } else if (filters.due === "none") {
    where.push("due_date IS NULL");
  }
  if (filters.due_date) {
    where.push("DATE(due_date) = ?");
    params.push(filters.due_date);
  }
  if (filters.assignee) {
    where.push("assignee = ?");
    params.push(filters.assignee);
  }
  if (filters.ids) {
    where.push(filters.ids.length ? `id IN (${placeholders(filters.ids.length)})` : "1 = 0");
    params.push(...filters.ids);
  }
  return { where, params };
}

export async function listTasks(userId: number, filters: TaskFilters = {}, limit?: number) {
  return selectTasks(userId, buildSelection(filters), { limit });
}

export async function searchTasks(userId: number, filters: TaskFilters, limit: number) {
  const selection = buildSelection(filters);
  const [tasks, total] = await Promise.all([
    selectTasks(userId, selection, { limit }),
    countTasks(userId, selection),
  ]);
  return { tasks, total };
}

export async function listOpenTasks(userId: number, limit: number): Promise<Task[]> {
  return selectTasks(userId, { where: [IS_OPEN], params: [] }, { limit });
}

/** Lower-case words with a plural "s" removed, so "assignments" finds "assignment". */
const wordsOf = (text: string) =>
  (text.toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? []).map((word) => (word.length > 3 ? word.replace(/s$/, "") : word));

/**
 * Tasks whose title contains every word of the reference as a whole word, so
 * "react" does not select "Reaction test".
 */
export async function findTasksByReference(
  userId: number,
  reference: string,
  filters: Pick<TaskFilters, "status" | "priority" | "assignee"> = {},
): Promise<Task[]> {
  const wanted = wordsOf(reference);
  if (!wanted.length) return [];
  // The database narrows the candidates; whole words are compared here.
  const candidates = await listTasks(userId, { ...filters, search: wanted.join(" ") });
  return candidates.filter((task) => {
    const words = new Set(wordsOf(task.title));
    return wanted.every((word) => words.has(word));
  });
}

export async function getTask(userId: number, taskId: number, connection?: PoolConnection): Promise<Task | null> {
  const [task] = await selectTasks(userId, { where: ["id = ?"], params: [taskId] }, { connection });
  return task ?? null;
}

async function insertTask(userId: number, task: NewTask, connection?: PoolConnection): Promise<Task> {
  const result = await execute(
    `INSERT INTO tasks (user_id, title, description, priority, status, due_date, duration_days, assignee)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
    [
      userId,
      task.title,
      task.description,
      task.priority,
      task.status,
      task.due_date,
      task.duration_days ?? null,
      task.assignee ?? null,
    ],
    connection,
  );
  const created = await getTask(userId, result.insertId, connection);
  if (!created) throw new Error("The new task could not be read back.");
  return created;
}

export async function createTask(userId: number, task: NewTask): Promise<Task> {
  return insertTask(userId, task);
}

/** Serialises writes that must check other rows first, one user at a time. */
async function lockUser(userId: number, connection: PoolConnection) {
  await query("SELECT id FROM users WHERE id = ? FOR UPDATE", [userId], connection);
}

const titles = (items: { title: string }[]) => items.map((item) => `'${item.title}'`).join(", ");

/** True if `from` already depends on `target`, directly or through other tasks. */
function dependsOn(edges: Map<number, number[]>, from: number, target: number): boolean {
  const seen = new Set<number>();
  const queue = [from];
  while (queue.length) {
    const current = queue.pop()!;
    if (current === target) return true;
    if (seen.has(current)) continue;
    seen.add(current);
    queue.push(...(edges.get(current) ?? []));
  }
  return false;
}

/**
 * Adds the missing dependencies of a task and returns them. Refuses unknown tasks,
 * self-dependencies, cycles, and an unfinished prerequisite for a started task.
 * Must run inside a transaction that holds the user lock.
 */
async function addDependencies(
  userId: number,
  taskId: number,
  prerequisiteIds: number[],
  connection: PoolConnection,
): Promise<Task[]> {
  const task = await getTask(userId, taskId, connection);
  if (!task) throw new AppError(`Task #${taskId} was not found.`, 404);
  const wanted = [...new Set(prerequisiteIds)];
  if (!wanted.length) return [];
  if (wanted.includes(taskId)) throw new AppError(`'${task.title}' cannot depend on itself.`, 409);

  const found = await selectTasks(userId, buildSelection({ ids: wanted }), { connection });
  const unknown = wanted.filter((id) => !found.some((t) => t.id === id));
  if (unknown.length) throw new AppError(`Dependency task #${unknown.join(", #")} was not found.`, 404);

  const missing = found.filter((t) => !task.dependencies.some((d) => d.id === t.id));
  if (!missing.length) return [];

  const rows = await query<{ task_id: number; depends_on_task_id: number }>(
    `SELECT d.task_id, d.depends_on_task_id FROM task_dependencies d
       JOIN tasks t ON t.id = d.task_id WHERE t.user_id = ?`,
    [userId],
    connection,
  );
  const edges = new Map<number, number[]>();
  for (const row of rows) edges.set(row.task_id, [...(edges.get(row.task_id) ?? []), row.depends_on_task_id]);
  const circular = missing.filter((p) => dependsOn(edges, p.id, taskId));
  if (circular.length) {
    throw new AppError(
      `That would create a circular dependency: ${titles(circular)} already depends on '${task.title}'.`,
      409,
    );
  }
  const unfinished = missing.filter((p) => p.status !== "completed");
  if (task.status !== "pending" && unfinished.length) {
    throw new AppError(
      `'${task.title}' has already started, so it cannot wait for unfinished ${titles(unfinished)}.`,
      409,
    );
  }
  for (const prerequisite of missing) {
    await execute(
      "INSERT INTO task_dependencies (task_id, depends_on_task_id) VALUES (?, ?)",
      [taskId, prerequisite.id],
      connection,
    );
  }
  return missing;
}

/** A task may not start before its prerequisites finish, in either direction of change. */
async function checkStatusChange(userId: number, task: Task, next: TaskStatus, connection: PoolConnection) {
  if (next === task.status) return;
  const unfinished = task.dependencies.filter((d) => d.status !== "completed");
  if (next !== "pending" && unfinished.length) {
    const action = next === "completed" ? "be completed" : "start";
    throw new AppError(`'${task.title}' cannot ${action} yet. Complete first: ${titles(unfinished)}.`, 409);
  }
  if (task.status === "completed") {
    const started = await query<{ title: string }>(
      `SELECT t.title FROM task_dependencies d
         JOIN tasks t ON t.id = d.task_id AND t.user_id = ?
        WHERE d.depends_on_task_id = ? AND ${STATUS.replace("status", "t.status")} <> 'pending'`,
      [userId, task.id],
      connection,
    );
    if (started.length) {
      throw new AppError(
        `'${task.title}' cannot be reopened, because ${titles(started)} depends on it and has already started. Set that back to pending first.`,
        409,
      );
    }
  }
}

export interface CreateResult {
  task: Task;
  /** True when an identical open task already existed and nothing was inserted. */
  duplicate: boolean;
  /** Prerequisites that were newly linked. */
  linked: Task[];
}

/**
 * Inserts a task with its dependencies, unless an identical open task exists, so
 * that a retried agent request cannot create duplicates. `windowSeconds` limits
 * "identical" to recently created tasks; null considers every open task. The task
 * and its dependencies are saved together or not at all.
 */
export async function createTaskUnlessDuplicate(
  userId: number,
  task: NewTask,
  { prerequisites = [], windowSeconds = 120 }: { prerequisites?: number[]; windowSeconds?: number | null } = {},
): Promise<CreateResult> {
  return transaction(async (connection) => {
    await lockUser(userId, connection);
    const where = [
      "title = ?",
      "description <=> ?",
      `${PRIORITY} = ?`,
      "due_date <=> ?",
      "duration_days <=> ?",
      "assignee <=> ?",
      IS_OPEN,
    ];
    const params: SqlValue[] = [
      task.title,
      task.description,
      task.priority,
      task.due_date,
      task.duration_days ?? null,
      task.assignee ?? null,
    ];
    if (windowSeconds !== null) {
      where.push("created_at >= NOW() - INTERVAL ? SECOND");
      params.push(windowSeconds);
    }
    const [existing] = await selectTasks(userId, { where, params }, { limit: 1, connection });
    const saved = existing ?? (await insertTask(userId, task, connection));
    const linked = await addDependencies(userId, saved.id, prerequisites, connection);
    const current = await getTask(userId, saved.id, connection);
    return { task: current!, duplicate: Boolean(existing), linked };
  });
}

/** Column names come from this fixed list, never from request data. */
const UPDATABLE = ["title", "description", "priority", "status", "due_date", "duration_days", "assignee"] as const;

/**
 * Updates only the supplied fields, and optionally adds dependencies. Returns null
 * if the user has no such task.
 */
export async function updateTask(
  userId: number,
  taskId: number,
  patch: TaskPatch,
  prerequisites: number[] = [],
): Promise<Task | null> {
  return transaction(async (connection) => {
    await lockUser(userId, connection);
    if (!(await getTask(userId, taskId, connection))) return null;
    await addDependencies(userId, taskId, prerequisites, connection);
    const task = (await getTask(userId, taskId, connection))!;
    if (patch.status) await checkStatusChange(userId, task, patch.status, connection);

    const columns = UPDATABLE.filter((column) => patch[column] !== undefined);
    if (columns.length > 0) {
      await execute(
        `UPDATE tasks SET ${columns.map((c) => `${c} = ?`).join(", ")} WHERE id = ? AND user_id = ?`,
        [...columns.map((c) => patch[c] as SqlValue), taskId, userId],
        connection,
      );
    }
    return getTask(userId, taskId, connection);
  });
}

export async function deleteTask(userId: number, taskId: number): Promise<boolean> {
  const result = await execute("DELETE FROM tasks WHERE id = ? AND user_id = ?", [taskId, userId]);
  return result.affectedRows > 0;
}

export async function getDashboardData(userId: number): Promise<DashboardData> {
  const now = toSqlDateTime(new Date());
  const [groups, recent, upcoming] = await Promise.all([
    query<{ status: TaskStatus; priority: Priority; total: number; overdue: string | number }>(
      `SELECT ${STATUS} AS status, ${PRIORITY} AS priority, COUNT(*) AS total,
              COALESCE(SUM(due_date < ? AND ${IS_OPEN}), 0) AS overdue
         FROM tasks WHERE user_id = ?
        GROUP BY 1, 2`,
      [now, userId],
    ),
    selectTasks(userId, { where: [], params: [] }, { limit: 5 }),
    selectTasks(userId, { where: ["due_date >= ?", IS_OPEN], params: [now] }, { orderBy: "due", limit: 5 }),
  ]);

  const stats = { total: 0, pending: 0, in_progress: 0, completed: 0, overdue: 0 };
  const priorities = { low: 0, medium: 0, high: 0 };
  for (const group of groups) {
    const total = Number(group.total);
    stats.total += total;
    stats[group.status] += total;
    stats.overdue += Number(group.overdue);
    priorities[group.priority] += total;
  }
  return { stats, priorities, recent, upcoming };
}

/**
 * Deadline lists relative to the server's clock. Completed tasks are left out
 * unless asked for. `overdue` is always counted so it can be mentioned.
 */
export async function getDeadlines(
  userId: number,
  window: DeadlineWindow,
  includeCompleted: boolean,
  limit = 500,
): Promise<{ main: TaskSection; overdue: TaskSection }> {
  const now = new Date();
  const nowSql = toSqlDateTime(now);
  const today = toSqlDate(now);

  const periods: Record<DeadlineWindow, { title: string } & Selection> = {
    overdue: { title: "Overdue", where: ["due_date < ?"], params: [nowSql] },
    today: { title: "Due today", where: ["DATE(due_date) = ?"], params: [today] },
    tomorrow: { title: "Due tomorrow", where: ["DATE(due_date) = ?"], params: [toSqlDate(addDays(now, 1))] },
    week: {
      title: "Due in the next 7 days",
      where: ["due_date >= ?", "DATE(due_date) <= ?"],
      params: [nowSql, toSqlDate(addDays(now, 7))],
    },
    all: {
      title: "Due in the next 7 days",
      where: ["due_date >= ?", "DATE(due_date) <= ?"],
      params: [nowSql, toSqlDate(addDays(now, 7))],
    },
  };

  const load = async (period: DeadlineWindow): Promise<TaskSection> => {
    const { title, where, params } = periods[period];
    const selection = { where: includeCompleted ? where : [...where, IS_OPEN], params };
    const [tasks, total] = await Promise.all([
      selectTasks(userId, selection, { orderBy: "due", limit }),
      countTasks(userId, selection),
    ]);
    return { title, total, tasks };
  };

  const overdue = await load("overdue");
  return { main: window === "overdue" ? overdue : await load(window), overdue };
}
