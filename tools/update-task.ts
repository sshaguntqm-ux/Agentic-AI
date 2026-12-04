import "server-only";
import { z } from "zod";
import { claimLog, finishLog, getLog, insertLog } from "@/lib/agent-logs";
import { AppError, toPublicError } from "@/lib/errors";
import {
  confirmationReply,
  MULTIPLE_MATCHES,
  noLongerReply,
  notFoundReply,
  unchangedReply,
  updatedReply,
  WHICH_TASK,
} from "@/lib/mock-agent/responses";
import { findTasksByReference, getTask, listOpenTasks, updateTask, type TaskPatch } from "@/lib/tasks";
import { idSchema, LIMITS, taskUpdateSchema } from "@/lib/validation";
import { PRIORITIES, STATUSES, type PendingConfirmation, type Task, type ToolStep } from "@/types";
import { defineTool, parseInput, type ToolResult } from "@/tools/shared";

const CHOICES = 10;

type Field = keyof TaskPatch;

/**
 * A change is destructive when it would permanently discard text or a deadline the
 * user saved earlier. Such changes are only carried out after the user confirms.
 */
function destroysData(task: Task, patch: TaskPatch): boolean {
  const losesDescription =
    patch.description !== undefined && task.description !== null && patch.description !== task.description;
  const losesDueDate = patch.due_date === null && task.due_date !== null;
  return losesDescription || losesDueDate;
}

function describeChanges(task: Task, patch: TaskPatch): PendingConfirmation["changes"] {
  return (Object.keys(patch) as Field[])
    .filter((field) => patch[field] !== undefined && patch[field] !== task[field])
    .map((field) => ({ field, from: asText(task[field]), to: asText(patch[field]) }));
}

function askToChoose(message: string, tasks: Task[], runId: number | undefined): ToolResult {
  const offered = tasks.slice(0, CHOICES);
  return {
    status: "needs_clarification",
    message,
    sections: [{ title: "Matching tasks", total: tasks.length, tasks: offered }],
    choose: runId === undefined ? undefined : { run_id: runId },
    data: offered,
  };
}

const oneTask = (task: Task) => [{ title: "Task", total: 1, tasks: [task] }];

/** A field's value as the text kept in a proposal. */
const asText = (value: string | number | null | undefined) => (value === null || value === undefined ? null : String(value));

export const updateTaskTool = defineTool({
  name: "update_task",
  kind: "write",
  schema: z.object({
    /** Tasks that this one must wait for. */
    add_dependencies: z.array(idSchema).max(LIMITS.dependencies).default([]),
    task_id: idSchema.optional(),
    /** Words from the title, used when no ID is given. */
    reference: z.string().trim().max(LIMITS.title, "The task name is too long."),
    /** Tried when no title matches: "pending report" as filter "pending" plus "report". */
    fallback: z
      .object({
        reference: z.string().trim().max(LIMITS.title),
        status: z.enum([...STATUSES, "open"]).optional(),
        priority: z.enum(PRIORITIES).optional(),
      })
      .optional(),
    /** Change the task only while it still has this status. */
    only_if_status: z.enum([...STATUSES, "open"]).optional(),
    changes: taskUpdateSchema.optional(),
  }),
  async execute({ task_id, reference, fallback, only_if_status, changes: patch = {}, add_dependencies }, context) {
    const { userId, clause } = context;

    // Identify exactly one task before changing anything.
    let task: Task;
    let matches = reference ? await findTasksByReference(userId, reference) : [];
    if (!matches.length && fallback?.reference) {
      matches = await findTasksByReference(userId, fallback.reference, fallback);
    }
    if (task_id !== undefined) {
      // getTask is scoped to the user, which verifies ownership.
      const found = await getTask(userId, task_id);
      if (!found) throw new AppError(`Task #${task_id} was not found. Nothing was changed.`, 404);
      if (reference && !matches.some((match) => match.id === found.id)) {
        throw new AppError("That task does not match the instruction. Nothing was changed.");
      }
      task = found;
    } else if (!reference) {
      const open = await listOpenTasks(userId, CHOICES);
      if (!open.length) return { status: "failed", message: "You have no unfinished tasks to update." };
      return askToChoose(WHICH_TASK, open, context.runId);
    } else if (matches.length === 0) {
      return { status: "failed", message: notFoundReply(reference) };
    } else if (matches.length > 1) {
      return askToChoose(MULTIPLE_MATCHES, matches, context.runId);
    } else {
      task = matches[0];
    }

    const stillWanted =
      !only_if_status || (only_if_status === "open" ? task.status !== "completed" : task.status === only_if_status);
    if (!stillWanted) {
      return { status: "failed", message: noLongerReply(task, only_if_status!) };
    }

    const changes = describeChanges(task, patch);
    const newDependencies = add_dependencies.filter((id) => !task.dependencies.some((d) => d.id === id));
    if (changes.length === 0 && newDependencies.length === 0) {
      return { status: "success", changed: false, message: unchangedReply(task), sections: oneTask(task), data: [task] };
    }

    if (destroysData(task, patch)) {
      const message = confirmationReply(task);
      const logId = await insertLog(userId, {
        instruction: context.instruction,
        tool: "update_task",
        status: "pending_confirmation",
        details: {
          agent: "mock",
          run_id: context.runId,
          order: context.order,
          clause,
          task_id: task.id,
          task_title: task.title,
          patch,
          changes,
          result: message,
        },
      });
      return {
        status: "pending_confirmation",
        message,
        sections: oneTask(task),
        data: [task],
        confirmation: { id: logId, task_title: task.title, changes },
        logged: true,
      };
    }

    // The service refuses changes that break a dependency rule.
    const updated = await updateTask(userId, task.id, patch, newDependencies);
    if (!updated) throw new AppError("The task no longer exists.", 404);
    return {
      status: "success",
      changed: true,
      message: updatedReply(updated, [
        ...changes.map((c) => c.field),
        ...(newDependencies.length ? ["dependencies"] : []),
      ]),
      sections: oneTask(updated),
      data: [updated],
      details: { changes, added_dependencies: newDependencies },
    };
  },
});

const storedProposalSchema = z.object({
  task_id: z.number().int().positive(),
  task_title: z.string(),
  patch: z.record(z.string(), z.unknown()),
  changes: z.array(z.object({ field: z.string(), from: z.string().nullable(), to: z.string().nullable() })),
});

/**
 * Applies or cancels a proposed change. Only the log ID comes from the browser; the
 * change itself is the one the server stored when it was proposed.
 */
export async function resolveUpdateConfirmation(
  userId: number,
  logId: number,
  decision: "approve" | "reject",
): Promise<ToolStep> {
  const log = await getLog(userId, logId);
  if (!log || log.tool_name !== "update_task") throw new AppError("Confirmation request not found.", 404);

  const target = decision === "approve" ? "executing" : "cancelled";
  const claimed = await claimLog(userId, logId, "pending_confirmation", target);
  if (!claimed) throw new AppError("This request has already been handled.", 409);

  const step = (status: ToolStep["status"], message: string, task?: Task): ToolStep => ({
    key: `confirmation-${logId}`,
    tool: "update_task",
    kind: "write",
    status,
    message,
    input: {},
    sections: task ? oneTask(task) : [],
  });

  let details: Record<string, unknown> = {};
  try {
    const raw = typeof log.action_details === "string" ? JSON.parse(log.action_details) : log.action_details;
    details = raw as Record<string, unknown>;
    const proposal = parseInput(storedProposalSchema, raw);

    if (decision === "reject") {
      const message = `Cancelled. Your task '${proposal.task_title}' was not changed.`;
      await finishLog(userId, logId, "cancelled", { ...details, result: message });
      return step("cancelled", message);
    }

    const patch: TaskPatch = parseInput(taskUpdateSchema, proposal.patch);
    const task = await getTask(userId, proposal.task_id);
    if (!task) throw new AppError("The task no longer exists.", 404);
    const stale = proposal.changes.some((c) => asText(task[c.field as Field]) !== c.from);
    if (stale) throw new AppError("The task changed after this was proposed. Please give the instruction again.", 409);

    const updated = await updateTask(userId, proposal.task_id, patch);
    if (!updated) throw new AppError("The task no longer exists.", 404);
    const message = updatedReply(updated, proposal.changes.map((c) => c.field));
    await finishLog(userId, logId, "success", { ...details, confirmed: true, result: message });
    return step("success", message, updated);
  } catch (error) {
    const { message } = toPublicError(error);
    await finishLog(userId, logId, "failed", { ...details, error: message }).catch(console.error);
    return step("failed", message);
  }
}
