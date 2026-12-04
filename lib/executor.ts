// Executes a plan step by step. Each step uses the real results of earlier ones.
// Database work happens only inside the tools.
import "server-only";
import {
  allBlockedReply,
  ambiguousDependencyReply,
  AWAITING_CONFIRMATION,
  batchReply,
  blockedNote,
  chosenReply,
  resolvedReply,
  unknownDependencyReply,
  dependencyReply,
  NOTHING_TO_RANK,
  NOTHING_TO_UPDATE,
  rankedReply,
  statusWord,
  tieReply,
  tooManyReply,
  WHICH_ONE,
} from "@/lib/mock-agent/responses";
import { dependencyOrder } from "@/lib/mock-agent/graph";
import { resolveNames } from "@/lib/mock-agent/match";
import type { PlanStep, Prerequisite } from "@/lib/mock-agent/planner";
import { TOOLS } from "@/tools";
import { runTool, type ToolContext } from "@/tools/shared";
import type { Priority, Task, ToolName, ToolStep } from "@/types";

const BULK_LIMIT = 50;
const CHOICES = 10;
const WEIGHT: Record<Priority, number> = { high: 3, medium: 2, low: 1 };

/** What a step produced, for the steps that refer to it. */
export interface Output {
  ok: boolean;
  tasks: Task[];
  /** Why the step did not succeed. */
  message?: string;
  duplicate?: boolean;
  /** Task IDs found for each looked-up name. */
  refs?: Record<string, number[]>;
}

/** One line of the execution record: a tool call, an analysis, or a step not run. */
export interface ExecutionEntry {
  order: number;
  step: string;
  parameters: object;
  status: ToolStep["status"];
  result: string;
  task_ids: number[];
  /** A supporting look-up or check, not an action the user asked for. */
  helper?: boolean;
}

export interface Paused {
  order: number;
  candidates: number[];
  outputs: Record<number, Output>;
}

export interface ExecutionResult {
  cards: ToolStep[];
  /** The cards whose messages make up the reply. */
  replyCards: ToolStep[];
  entries: ExecutionEntry[];
  paused?: Paused;
  /** Plan steps still to run after the user chooses. */
  remaining: number;
}

interface StepResult {
  cards: ToolStep[];
  entries: ExecutionEntry[];
  output: Output;
  /** Task IDs offered to the user; the plan stops here until one is chosen. */
  candidates?: number[];
}

type Context = Omit<ToolContext, "order" | "clause"> & {
  outputs: Record<number, Output>;
  /** The user's answer to the question this plan paused on. */
  choice?: { order: number; taskId: number };
};

const nameOf = (step: PlanStep) => ("tool" in step ? step.tool : step.action);

const isHelper = (step: PlanStep) => Boolean(step.quiet) && nameOf(step) !== "create_task";

/** The earlier steps that must have succeeded before this one can run. */
function sourcesOf(step: PlanStep): number[] {
  if ("action" in step) return [step.from_step];
  if (step.tool === "create_task") {
    const prerequisites = (step.depends_on ?? []).flatMap((d) => ("from_step" in d ? [d.from_step] : []));
    return [...(step.resolve_step ? [step.resolve_step] : []), ...prerequisites];
  }
  if (step.tool !== "update_task") return [];
  if ("from_step" in step.target) return [step.target.from_step];
  return "link" in step.target ? [step.target.link.from_step] : [];
}

/** A card for something the agent decided itself, without calling a tool. */
function agentCard(step: PlanStep, status: ToolStep["status"], message: string, extra: Partial<ToolStep> = {}): StepResult {
  const name = nameOf(step);
  const tasks = extra.sections?.flatMap((section) => section.tasks) ?? [];
  return {
    cards: [
      {
        key: `${name}-${step.order}`,
        tool: name,
        kind: name === "create_task" || name === "update_task" ? "write" : "read",
        status,
        message,
        input: {},
        sections: [],
        ...extra,
      },
    ],
    entries: [
      {
        order: step.order,
        step: name,
        parameters: "parameters" in step ? step.parameters : { from_step: sourcesOf(step)[0] },
        status,
        result: message,
        task_ids: tasks.map((task) => task.id),
        helper: isHelper(step),
      },
    ],
    output: { ok: status === "success", tasks, message },
  };
}

/** Stops the plan and offers the candidates. */
function askUser(step: PlanStep, message: string, candidates: Task[], context: Context): StepResult {
  const offered = candidates.slice(0, CHOICES);
  const result = agentCard(step, "needs_clarification", message, {
    sections: [{ title: "Matching tasks", total: candidates.length, tasks: offered }],
    choose: context.runId === undefined ? undefined : { run_id: context.runId },
  });
  return { ...result, candidates: offered.map((task) => task.id) };
}

async function callTool(step: PlanStep, name: ToolName, input: object, context: Context, suffix = 0) {
  const { userId, instruction, runId } = context;
  const toolContext = { userId, instruction, runId, order: step.order, clause: step.clause };
  const run = await runTool(TOOLS[name], input, toolContext, `${name}-${step.order}-${suffix}`);
  const entry: ExecutionEntry = {
    order: step.order,
    step: name,
    parameters: input,
    status: run.step.status,
    result: run.step.message,
    task_ids: run.tasks.map((task) => task.id),
    helper: isHelper(step),
  };
  return { ...run, entry };
}

/** "Identify the highest-priority task" among the tasks an earlier step returned. */
function identify(
  step: Extract<PlanStep, { require_one: boolean }>,
  retrieved: Task[],
  context: Context,
): StepResult {
  const extreme = step.action === "identify_highest_priority_task" ? "highest" : "lowest";
  const found = (tasks: Task[], message: string) =>
    agentCard(step, "success", message, {
      sections: tasks.length ? [{ title: "Identified", total: tasks.length, tasks }] : [],
    });
  if (!retrieved.length) return found([], NOTHING_TO_RANK);
  const source = step.actionable ? retrieved.filter((task) => !task.is_blocked) : retrieved;
  if (!source.length) return found([], allBlockedReply(retrieved));
  const blocked = retrieved.length - source.length;

  const weights = source.map((task) => WEIGHT[task.priority]);
  const wanted = extreme === "highest" ? Math.max(...weights) : Math.min(...weights);
  const top = source.filter((task) => WEIGHT[task.priority] === wanted);

  if (context.choice?.order === step.order) {
    const chosen = top.filter((task) => task.id === context.choice!.taskId);
    return found(chosen, chosen.length ? chosenReply(chosen[0]) : NOTHING_TO_RANK);
  }
  if (step.require_one && top.length > 1) return askUser(step, tieReply(extreme, top), top, context);

  const statuses = new Set(source.map((task) => task.status));
  const group = statuses.size === 1 ? `${statusWord(source[0].status)} ` : "";
  return found(top, rankedReply(extreme, top, group) + (blocked ? blockedNote(blocked) : ""));
}

/** Finds the existing tasks that names refer to, preferring unfinished ones. */
function resolveDependencies(
  step: Extract<PlanStep, { action: "resolve_dependencies" }>,
  tasks: Task[],
): StepResult {
  const refs: Record<string, number[]> = {};
  const open = tasks.filter((task) => task.status !== "completed");
  for (const name of step.names) {
    let pool = open;
    let match = resolveNames(name, pool.map((t) => t.title));
    if (match.unknown.length || match.ambiguous) {
      pool = tasks;
      match = resolveNames(name, pool.map((t) => t.title));
    }
    if (match.ambiguous) {
      const candidates = match.ambiguous.matches.map((i) => pool[i]);
      return agentCard(step, "failed", ambiguousDependencyReply(match.ambiguous.name, candidates));
    }
    if (match.unknown.length || !match.found.length) {
      return agentCard(step, "failed", unknownDependencyReply(match.unknown[0] ?? name));
    }
    refs[name] = match.found.map((i) => pool[i].id);
  }
  const result = agentCard(step, "success", resolvedReply(step.names));
  return { ...result, output: { ok: true, tasks: [], refs } };
}

/** The task IDs behind a list of prerequisites, from the outputs of earlier steps. */
function prerequisiteIds(list: Prerequisite[], lookup: number | undefined, context: Context): number[] {
  return list.flatMap((d) =>
    "from_step" in d
      ? context.outputs[d.from_step].tasks.map((task) => task.id)
      : (context.outputs[lookup!]?.refs?.[d.name] ?? []),
  );
}

/** Compares what was asked for with the rows read back from the database. */
function verifyCreation(
  step: Extract<PlanStep, { action: "verify_task_creation" }>,
  plan: PlanStep[],
  context: Context,
): StepResult {
  const stored = context.outputs[step.from_step].tasks;
  const saved: { task: Task; existed: boolean }[] = [];
  const failed: { title: string; reason: string }[] = [];
  const problems: string[] = [];
  const titleOf = (order: number) => step.expected.find((e) => e.step === order)?.input.title;

  for (const { step: order, input, depends_on } of step.expected) {
    const output = context.outputs[order];
    if (!output?.ok) {
      const missing = depends_on.find((d) => "from_step" in d && !context.outputs[d.from_step]?.ok);
      const lookup = plan[order - 1];
      const resolveStep = "resolve_step" in lookup ? lookup.resolve_step : undefined;
      const reason =
        resolveStep && !context.outputs[resolveStep]?.ok
          ? (context.outputs[resolveStep].message ?? "a dependency was not found.")
          : missing && "from_step" in missing
            ? `it depends on '${titleOf(missing.from_step)}', which was not created.`
            : (output?.message ?? "it was not run.");
      failed.push({ title: input.title, reason });
      continue;
    }
    const task = stored.find((t) => t.id === output.tasks[0]?.id);
    if (!task) {
      problems.push(`'${input.title}' could not be read back from the database.`);
      continue;
    }
    const lookup = plan[order - 1];
    const wanted = prerequisiteIds(depends_on, "resolve_step" in lookup ? lookup.resolve_step : undefined, context);
    const differs =
      task.duration_days !== input.duration_days ||
      task.priority !== input.priority ||
      wanted.some((id) => !task.dependencies.some((d) => d.id === id));
    if (differs) problems.push(`'${task.title}' was saved, but its details differ from your request.`);
    saved.push({ task, existed: Boolean(output.duplicate) });
  }

  const message = batchReply({ total: step.expected.length, saved, failed, problems, notes: step.notes });
  const status = saved.length && !problems.length ? "success" : "failed";
  return agentCard(step, status, message, {
    sections: saved.length ? [{ title: "Saved tasks", total: saved.length, tasks: saved.map((s) => s.task) }] : [],
  });
}

/** Prerequisites first when starting or completing; dependents first when reopening. */
function inStartingOrder(tasks: Task[], reverse: boolean): Task[] {
  const sorted = dependencyOrder(
    tasks.map((task) => task.dependencies.map((d) => tasks.findIndex((t) => t.id === d.id)).filter((i) => i >= 0)),
  );
  if ("cycle" in sorted) return tasks;
  const ordered = sorted.order.map((i) => tasks[i]);
  return reverse ? ordered.reverse() : ordered;
}

async function update(step: Extract<PlanStep, { tool: "update_task" }>, context: Context): Promise<StepResult> {
  const { target, only_if_status } = step;
  const changes = Object.keys(step.parameters).length ? step.parameters : undefined;
  const chosen = context.choice?.order === step.order ? context.choice.taskId : undefined;
  let inputs: object[];

  if ("link" in target) {
    const refs = context.outputs[target.link.from_step].refs!;
    const prerequisites = refs[target.link.prerequisites];
    inputs = refs[target.link.subject].map((id) => ({ task_id: id, reference: "", add_dependencies: prerequisites }));
  } else if ("from_step" in target) {
    let pool = context.outputs[target.from_step].tasks;
    // Completing a completed task would change nothing.
    if (changes?.status === "completed") pool = pool.filter((task) => task.status !== "completed");
    if (chosen !== undefined) pool = pool.filter((task) => task.id === chosen);
    if (!pool.length) {
      const nothing = agentCard(step, "success", NOTHING_TO_UPDATE, { changed: false });
      return { ...nothing, output: { ok: true, tasks: [] } };
    }
    if (target.mode === "one" && pool.length > 1) return askUser(step, WHICH_ONE, pool, context);
    if (pool.length > BULK_LIMIT) return agentCard(step, "failed", tooManyReply(pool.length, BULK_LIMIT));
    if (changes?.status) pool = inStartingOrder(pool, changes.status === "pending");
    inputs = pool.map((task) => ({ task_id: task.id, reference: "", only_if_status, changes }));
  } else {
    inputs = [
      {
        task_id: chosen ?? ("task_id" in target ? target.task_id : undefined),
        reference: "reference" in target ? target.reference : "",
        fallback: "fallback" in target ? target.fallback : undefined,
        only_if_status,
        changes,
      },
    ];
  }

  // One tool call per task, one after another.
  const runs = [];
  for (const [index, input] of inputs.entries()) {
    runs.push(await callTool(step, "update_task", input, context, index));
  }
  const asked = runs.find((run) => run.step.status === "needs_clarification");
  const succeeded = runs.filter((run) => run.step.status === "success");
  return {
    cards: runs.map((run) => run.step),
    entries: runs.map((run) => run.entry),
    output: { ok: succeeded.length > 0, tasks: succeeded.flatMap((run) => run.tasks) },
    candidates: asked?.tasks.map((task) => task.id),
  };
}

async function executeStep(step: PlanStep, plan: PlanStep[], context: Context): Promise<StepResult> {
  // The check at the end of a task list runs whatever happened, to report it.
  const failed = sourcesOf(step).find((source) => !context.outputs[source]?.ok);
  if (failed !== undefined) return agentCard(step, "skipped", dependencyReply(failed));

  if ("action" in step) {
    if (step.action === "resolve_dependencies") return resolveDependencies(step, context.outputs[step.from_step].tasks);
    if (step.action === "verify_task_creation") return verifyCreation(step, plan, context);
    return identify(step, context.outputs[step.from_step].tasks, context);
  }
  if (step.tool === "update_task") return update(step, context);

  let input: object = step.parameters;
  if (step.tool === "create_task") {
    const depends_on = prerequisiteIds(step.depends_on ?? [], step.resolve_step, context);
    input = { ...step.parameters, ...(depends_on.length && { depends_on }) };
  } else if (step.tool === "get_tasks") {
    const { ids_from, status, ...filters } = step.parameters;
    // Reading back skips the steps that saved nothing. "all" means no status filter.
    input = ids_from
      ? { ids: ids_from.flatMap((s) => (context.outputs[s]?.ok ? context.outputs[s].tasks.map((t) => t.id) : [])) }
      : { ...filters, status: status === "all" ? undefined : status };
  }
  const run = await callTool(step, step.tool, input, context);
  const ok = run.step.status === "success";
  return {
    cards: [run.step],
    entries: [run.entry],
    output: { ok, tasks: run.tasks, message: run.step.message, duplicate: run.duplicate },
  };
}

/**
 * Runs the plan from step `from`. A failed step only stops the steps that depend on
 * it. A question to the user pauses the plan; a pending confirmation ends it, so
 * that nothing reports on a change that has not happened yet.
 */
export async function executePlan(plan: PlanStep[], from: number, context: Context): Promise<ExecutionResult> {
  const result: ExecutionResult = { cards: [], replyCards: [], entries: [], remaining: 0 };
  const verified = plan.some((step) => "action" in step && step.action === "verify_task_creation");
  let awaitingConfirmation = false;

  for (const step of plan.filter((s) => s.order >= from)) {
    const done: StepResult = awaitingConfirmation
      ? agentCard(step, "skipped", AWAITING_CONFIRMATION)
      : await executeStep(step, plan, context);
    result.cards.push(...done.cards);
    // Supporting steps stay out of the reply unless they failed and nothing else reports it.
    result.replyCards.push(
      ...done.cards.filter((card) => !step.quiet || (!verified && card.status !== "success")),
    );
    result.entries.push(...done.entries);
    context.outputs[step.order] = done.output;

    if (done.candidates) {
      result.paused = { order: step.order, candidates: done.candidates, outputs: context.outputs };
      result.remaining = plan.length - step.order;
      break;
    }
    awaitingConfirmation ||= done.cards.some((card) => card.status === "pending_confirmation");
  }
  return result;
}
