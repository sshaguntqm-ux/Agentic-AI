// The Mock Agent: instruction -> understanding -> execution plan -> tool calls ->
// response -> activity log. It is rule-based and calls no AI service. It never
// touches the database itself; only tools and the logger do.
import "server-only";
import { claimLog, finishLog, getLog, insertLog, tryInsertLog } from "@/lib/agent-logs";
import { AppError } from "@/lib/errors";
import { executePlan, type ExecutionEntry, type ExecutionResult, type Output, type Paused } from "@/lib/executor";
import { readInstruction } from "@/lib/mock-agent/intent";
import { buildPlan, type PlanStep } from "@/lib/mock-agent/planner";
import { DELETE_REPLY, HELP_REPLY, nothingRunReply, summaryReply, UNSUPPORTED_REPLY } from "@/lib/mock-agent/responses";
import type { Operation } from "@/lib/mock-agent/types";
import type { AgentReply, LogStatus, ToolName } from "@/types";

/** The tool_name of the agent_logs row that records a whole plan. */
const PLAN_LOG = "execution_plan";

/** The reply when an instruction produces no plan, so that no tool runs. */
function explain(operation: Operation): { reply: string; status: LogStatus; tool: ToolName | null } {
  switch (operation.kind) {
    case "clarify":
      return { reply: operation.message, status: "needs_clarification", tool: operation.tool };
    case "delete":
      return { reply: DELETE_REPLY, status: "failed", tool: null };
    case "help":
      return { reply: HELP_REPLY, status: "success", tool: null };
    default:
      return { reply: UNSUPPORTED_REPLY, status: "failed", tool: null };
  }
}

function overallStatus(all: ExecutionEntry[], paused: boolean): LogStatus {
  // Successful look-ups must not make a run in which nothing was saved look partly done.
  const entries = all.filter((e) => !(e.helper && e.status === "success"));
  if (paused) return "needs_clarification";
  if (entries.some((e) => e.status === "pending_confirmation")) return "pending_confirmation";
  const succeeded = entries.filter((e) => e.status === "success").length;
  if (succeeded === entries.length) return "success";
  return succeeded > 0 ? "partial" : "failed";
}

interface Run {
  userId: number;
  instruction: string;
  plan: PlanStep[];
  runId?: number;
  /** Entries recorded before the plan paused. */
  earlier: ExecutionEntry[];
}

/** Executes (the rest of) a plan, records what actually happened and words the reply. */
async function run(
  { userId, instruction, plan, runId, earlier }: Run,
  from: number,
  outputs: Record<number, Output>,
  choice?: { order: number; taskId: number },
): Promise<AgentReply> {
  let result: ExecutionResult;
  try {
    result = await executePlan(plan, from, { userId, instruction, runId, outputs, choice });
  } catch (error) {
    if (runId !== undefined) {
      const details = { agent: "mock", plan, execution: earlier, error: "The plan stopped unexpectedly." };
      await finishLog(userId, runId, "failed", details).catch(console.error);
    }
    throw error;
  }

  const { cards, replyCards, entries, paused, remaining } = result;
  const count = (status: string) => replyCards.filter((card) => card.status === status).length;
  const reply = summaryReply(
    replyCards.map((card) => card.message),
    { succeeded: count("success"), failed: count("failed"), skipped: count("skipped") },
    remaining,
  );
  // The question that was just answered is replaced by what happened next.
  const execution = [...earlier.filter((e) => e.status !== "needs_clarification"), ...entries];
  if (runId !== undefined) {
    const details = { agent: "mock", plan, execution, final_response: reply, result: reply, paused };
    await finishLog(userId, runId, overallStatus(execution, Boolean(paused)), details).catch(console.error);
  }
  return { mode: "mock", reply, steps: cards };
}

export async function runMockAgent(userId: number, instruction: string): Promise<AgentReply> {
  const clauses = readInstruction(instruction);
  const planned = buildPlan(clauses);

  if ("problem" in planned) {
    const { clause, operation } = planned.problem;
    const { reply, status, tool } = explain(operation);
    const several = clauses.length > 1;
    const message = several ? nothingRunReply(reply, clauses.some((c) => c.text === clause) ? clause : undefined) : reply;
    await tryInsertLog(userId, {
      instruction,
      tool,
      status,
      details: { agent: "mock", plan: [], clause, intent: operation.kind, executed: false, result: message },
    });
    return { mode: "mock", reply: message, steps: [] };
  }

  const plan = planned.steps;
  let runId: number | undefined;
  try {
    runId = await insertLog(userId, { instruction, tool: PLAN_LOG, status: "executing", details: { agent: "mock", plan } });
  } catch (error) {
    console.error("Could not write the execution plan to agent_logs:", error);
  }
  return run({ userId, instruction, plan, runId, earlier: [] }, 1, {});
}

/** Continues a paused plan with the task the user picked from the offered ones. */
export async function resumeMockAgent(userId: number, runId: number, taskId: number): Promise<AgentReply> {
  const log = await getLog(userId, runId);
  if (!log || log.tool_name !== PLAN_LOG) throw new AppError("That question was not found.", 404);

  // Written by this module, and read back only for the same user.
  const stored = (typeof log.action_details === "string" ? JSON.parse(log.action_details) : log.action_details) as {
    plan: PlanStep[];
    execution?: ExecutionEntry[];
    paused?: Paused;
  };
  const answered = new AppError("This question has already been answered.", 409);
  if (log.execution_status !== "needs_clarification" || !stored.paused) throw answered;
  const { order, candidates, outputs } = stored.paused;
  if (!candidates.includes(taskId)) throw new AppError("That task was not one of the choices. Nothing was changed.");
  // Claiming the run stops a double click from running the rest of the plan twice.
  if (!(await claimLog(userId, runId, "needs_clarification", "executing"))) throw answered;

  const state = { userId, instruction: log.user_instruction, plan: stored.plan, runId, earlier: stored.execution ?? [] };
  return run(state, order, outputs, { order, taskId });
}
