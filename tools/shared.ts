// The tool contract and the runner every tool goes through: inputs are validated,
// the user_id comes from the server, and each execution is written to agent_logs.
import "server-only";
import type { z } from "zod";
import { tryInsertLog } from "@/lib/agent-logs";
import { AppError, toPublicError } from "@/lib/errors";
import type { LogStatus, Task, ToolName, ToolStep } from "@/types";

export interface ToolContext {
  userId: number;
  /** The user's original instruction, as logged. */
  instruction: string;
  /** The part of it that selected this tool. */
  clause: string;
  /** agent_logs.id of the execution plan this call belongs to, if it could be logged. */
  runId?: number;
  /** Position of this step in the plan. */
  order: number;
}

export interface ToolResult {
  status: Extract<LogStatus, "success" | "failed" | "needs_clarification" | "pending_confirmation">;
  message: string;
  changed?: boolean;
  sections?: ToolStep["sections"];
  choose?: ToolStep["choose"];
  confirmation?: ToolStep["confirmation"];
  /** Every task read or written, for later plan steps (not just those displayed). */
  data?: Task[];
  /** True when an identical task already existed, so none was inserted. */
  duplicate?: boolean;
  /** Extra fields stored in agent_logs.action_details. */
  details?: Record<string, unknown>;
  /** True when the tool already wrote its own agent_logs row. */
  logged?: boolean;
}

export interface Tool<TSchema extends z.ZodType = z.ZodType> {
  name: ToolName;
  kind: ToolStep["kind"];
  schema: TSchema;
  execute(input: z.output<TSchema>, context: ToolContext): Promise<ToolResult>;
}

export const defineTool = <TSchema extends z.ZodType>(tool: Tool<TSchema>) => tool;

export function parseInput<T extends z.ZodType>(schema: T, input: unknown): z.output<T> {
  const result = schema.safeParse(input);
  if (result.success) return result.data;
  const message = result.error.issues
    .map((issue) => `${issue.path.join(".") || "input"}: ${issue.message}`)
    .join(" ");
  throw new AppError(message);
}

/** Readable "name: value" pairs of the tool input, shown in the chat. */
function describeInput(input: object, prefix = ""): Record<string, string> {
  return Object.entries(input).reduce<Record<string, string>>((all, [key, value]) => {
    if (value === undefined || value === "") return all;
    if (Array.isArray(value)) return value.length ? { ...all, [prefix + key]: value.join(", ") } : all;
    if (value !== null && typeof value === "object") return { ...all, ...describeInput(value, `${key}.`) };
    return { ...all, [prefix + key]: value === null ? "(empty)" : String(value) };
  }, {});
}

export interface ToolRun {
  /** What the chat shows. */
  step: ToolStep;
  tasks: Task[];
  duplicate?: boolean;
}

export async function runTool(tool: Tool, input: object, context: ToolContext, key: string): Promise<ToolRun> {
  let result: ToolResult;
  try {
    result = await tool.execute(parseInput(tool.schema, input), context);
  } catch (error) {
    result = { status: "failed", message: toPublicError(error).message };
  }

  const { status, message, changed, sections = [], choose, confirmation, details, logged, data = [], duplicate } = result;
  if (!logged) {
    await tryInsertLog(context.userId, {
      instruction: context.instruction,
      tool: tool.name,
      status,
      details: {
        agent: "mock",
        run_id: context.runId,
        order: context.order,
        clause: context.clause,
        input,
        [status === "failed" ? "error" : "result"]: message,
        task_ids: data.map((task) => task.id),
        ...details,
      },
    });
  }
  const step: ToolStep = {
    key,
    tool: tool.name,
    kind: tool.kind,
    status,
    message,
    input: describeInput(input),
    changed,
    sections,
    choose,
    confirmation,
  };
  return { step, tasks: data, duplicate };
}
