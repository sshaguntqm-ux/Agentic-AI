import "server-only";
import { execute, query } from "@/lib/db";
import type { AgentLog, LogStatus } from "@/types";

/** "executing" is a short-lived claim that stops a confirmation from running twice. */
type StoredStatus = LogStatus | "executing";

export interface LogEntry {
  instruction: string;
  tool: string | null;
  details: Record<string, unknown>;
  status: StoredStatus;
}

export async function insertLog(userId: number, entry: LogEntry): Promise<number> {
  const result = await execute(
    `INSERT INTO agent_logs (user_id, user_instruction, tool_name, action_details, execution_status)
     VALUES (?, ?, ?, ?, ?)`,
    [userId, entry.instruction, entry.tool, JSON.stringify(entry.details), entry.status],
  );
  return result.insertId;
}

/** For after-the-fact logging: a logging failure must not hide an operation that already ran. */
export async function tryInsertLog(userId: number, entry: LogEntry): Promise<void> {
  try {
    await insertLog(userId, entry);
  } catch (error) {
    console.error("Could not write to agent_logs:", error);
  }
}

export async function getLog(userId: number, logId: number): Promise<AgentLog | null> {
  const [row] = await query<AgentLog>(
    `SELECT id, user_instruction, tool_name, action_details, execution_status, created_at
       FROM agent_logs WHERE id = ? AND user_id = ?`,
    [logId, userId],
  );
  return row ?? null;
}

/**
 * Atomically moves a waiting entry (a proposal or a paused plan) to a new status.
 * False if it was already handled.
 */
export async function claimLog(
  userId: number,
  logId: number,
  from: "pending_confirmation" | "needs_clarification",
  to: StoredStatus,
): Promise<boolean> {
  const result = await execute(
    "UPDATE agent_logs SET execution_status = ? WHERE id = ? AND user_id = ? AND execution_status = ?",
    [to, logId, userId, from],
  );
  return result.affectedRows === 1;
}

export async function finishLog(
  userId: number,
  logId: number,
  status: LogStatus,
  details: Record<string, unknown>,
): Promise<void> {
  await execute("UPDATE agent_logs SET execution_status = ?, action_details = ? WHERE id = ? AND user_id = ?", [
    status,
    JSON.stringify(details),
    logId,
    userId,
  ]);
}

export async function listLogs(userId: number, options: { status?: LogStatus; page: number; pageSize: number }) {
  const where = options.status ? "user_id = ? AND execution_status = ?" : "user_id = ?";
  const params = options.status ? [userId, options.status] : [userId];
  const [count] = await query<{ total: number }>(`SELECT COUNT(*) AS total FROM agent_logs WHERE ${where}`, params);
  const total = Number(count.total);
  const pages = Math.max(1, Math.ceil(total / options.pageSize));
  const page = Math.min(Math.max(1, options.page), pages);
  const logs = await query<AgentLog>(
    `SELECT id, user_instruction, tool_name, action_details, execution_status, created_at
       FROM agent_logs WHERE ${where}
      ORDER BY created_at DESC, id DESC LIMIT ? OFFSET ?`,
    [...params, String(options.pageSize), String((page - 1) * options.pageSize)],
  );
  return { logs, total, page, pages };
}
