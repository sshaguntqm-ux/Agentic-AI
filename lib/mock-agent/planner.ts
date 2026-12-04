// Turns the understood clauses into an ordered execution plan. Steps refer to the
// results of earlier steps by number, so task IDs always come from a real tool
// call. Pure functions: no database access.
import { dependencyOrder } from "@/lib/mock-agent/graph";
import { compactQuery } from "@/lib/mock-agent/lexicon";
import type { ParsedClause } from "@/lib/mock-agent/intent";
import type { BatchTask, CreateInput, Operation, Selector, Target, TaskQuery } from "@/lib/mock-agent/types";
import type { TaskPatch } from "@/lib/tasks";
import type { AgentAction, DeadlineWindow, Priority, TaskStatus, ToolName } from "@/types";

export type PlanTarget =
  | { task_id: number }
  | { reference: string; fallback?: { reference: string; status?: TaskStatus | "open"; priority?: Priority } }
  /** The task(s) produced by an earlier step. "one" asks the user if there are several. */
  | { from_step: number; mode: "one" | "all" }
  /** Tasks and prerequisites named in words, looked up by an earlier step. */
  | { link: { from_step: number; subject: string; prerequisites: string } };

/** A prerequisite: the task saved by an earlier step, or a looked-up name. */
export type Prerequisite = { from_step: number } | { name: string };

export interface ExpectedTask {
  /** The step that creates it. */
  step: number;
  input: CreateInput;
  depends_on: Prerequisite[];
}

type IdentifyAction = Extract<AgentAction, `identify_${string}`>;

type StepBody =
  | {
      tool: "create_task";
      parameters: CreateInput & { match?: "identical" };
      depends_on?: Prerequisite[];
      /** The look-up that must succeed before anything is created. */
      resolve_step?: number;
    }
  | {
      tool: "get_tasks";
      parameters: {
        status: TaskStatus | "open" | "all";
        priority?: Priority;
        search?: string;
        assignee?: string;
        count_only?: boolean;
        /** Read back the tasks saved by these steps. */
        ids_from?: number[];
      };
    }
  | { tool: "check_deadlines"; parameters: { window: DeadlineWindow; include_completed: boolean } }
  | { action: IdentifyAction; from_step: number; require_one: boolean; actionable?: boolean }
  | { action: "resolve_dependencies"; from_step: number; names: string[] }
  | { action: "verify_task_creation"; from_step: number; expected: ExpectedTask[]; notes: string[] }
  | { tool: "update_task"; parameters: TaskPatch; target: PlanTarget; only_if_status?: TaskStatus | "open" };

/** `quiet`: a supporting step whose own message is left out of the final reply. */
export type PlanStep = { order: number; clause: string; quiet?: boolean } & StepBody;

export type PlanResult = { steps: PlanStep[] } | { problem: { clause: string; operation: Operation } };

const MAX_CLAUSES = 8;
const EVERY_TASK =
  "That would change every task. Name a group, for example: mark all pending tasks as completed.";

/** What later steps can refer back to. */
interface Memory {
  /** The latest step that produced a group of tasks, and how that group was described. */
  list?: { order: number; query: TaskQuery };
  /** The latest step that settled on particular task(s): "it". */
  focus?: number;
}

class Problem {
  readonly message: string;
  readonly tool: ToolName;
  constructor(message: string, tool: ToolName = "update_task") {
    this.message = message;
    this.tool = tool;
  }
}

const completes = (changes?: TaskPatch) => changes?.status === "completed";
const isDeadline = (query: TaskQuery) => query.window !== undefined;

function build(clauses: ParsedClause[]): PlanStep[] {
  const steps: PlanStep[] = [];
  const memory: Memory = {};

  const add = (clause: string, body: StepBody, quiet?: boolean) => {
    const order = steps.length + 1;
    steps.push({ order, clause, ...(quiet && { quiet }), ...body });
    return order;
  };

  /** Reads a group of tasks, reusing the previous step if it just read the same group. */
  function retrieve(clause: string, query: TaskQuery, countOnly = false): number {
    const group = compactQuery(query);
    const previous = steps.at(-1);
    const same = memory.list && previous?.order === memory.list.order && JSON.stringify(memory.list.query) === JSON.stringify(group);
    if (same && !countOnly) return memory.list!.order;

    let order: number;
    if (isDeadline(group)) {
      if (group.priority || group.search || group.assignee || (group.status && group.status !== "open" && group.status !== "pending")) {
        throw new Problem("I cannot combine a deadline period with that filter.", "check_deadlines");
      }
      order = add(clause, { tool: "check_deadlines", parameters: { window: group.window!, include_completed: false } });
    } else {
      const { status = "all", priority, search, assignee } = group;
      order = add(clause, {
        tool: "get_tasks",
        parameters: {
          status,
          ...(priority && { priority }),
          ...(search && { search }),
          ...(assignee && { assignee }),
          ...(countOnly && { count_only: true }),
        },
      });
    }
    memory.list = { order, query: group };
    return order;
  }

  /** Adds "read the group, then identify its top (or bottom) priority task". */
  function rank(
    clause: string,
    selector: Selector,
    wanted: { query: TaskQuery; refersBack: boolean },
    requireOne: boolean,
    changes?: TaskPatch,
    wantsToAct = false,
  ): number {
    const context = memory.list?.query;
    const query: TaskQuery = { ...wanted.query };
    if (wanted.refersBack && context) {
      query.search ??= context.search;
      query.priority ??= context.priority;
      query.assignee ??= context.assignee;
      query.window ??= context.window;
      if (context.status !== "completed") query.status ??= context.status;
    } else if (context?.status === "pending") {
      query.status ??= "pending";
    }
    // Only pending tasks are completed unless the user described another group.
    if (!query.window) query.status ??= completes(changes) ? "pending" : "open";

    const source = retrieve(clause, query);
    const order = add(clause, {
      action: selector === "highest" ? "identify_highest_priority_task" : "identify_lowest_priority_task",
      from_step: source,
      require_one: requireOne,
      // A task that is waiting for another cannot be worked on, so it is not offered.
      ...((wantsToAct || completes(changes) || changes?.status === "in_progress") && { actionable: true }),
    });
    memory.list = { order, query: compactQuery(query) };
    memory.focus = order;
    return order;
  }

  function update(clause: string, target: Target, changes: TaskPatch) {
    const fromStep = (source: number, mode: "one" | "all", query?: TaskQuery) => {
      if (mode === "all" && (changes.title !== undefined || changes.description !== undefined)) {
        throw new Problem("I only change the title or description of one task at a time.");
      }
      const order = add(clause, {
        tool: "update_task",
        parameters: changes,
        target: { from_step: source, mode },
        // Re-checked when the change is made, in case the task changed meanwhile.
        ...(query?.status && query.status !== "completed" && completes(changes) && { only_if_status: query.status }),
      });
      memory.focus = order;
      if (mode === "all") memory.list = { order, query: query ?? {} };
    };

    switch (target.type) {
      case "id":
      case "name": {
        const planTarget: PlanTarget =
          target.type === "id"
            ? { task_id: target.id }
            : {
                reference: target.name,
                ...(target.fallback && {
                  fallback: {
                    reference: target.fallback.name,
                    status: target.fallback.query.status,
                    priority: target.fallback.query.priority,
                  },
                }),
              };
        memory.focus = add(clause, { tool: "update_task", parameters: changes, target: planTarget });
        return;
      }
      case "ranked": {
        const source = rank(clause, target.selector, target, !target.plural, changes);
        return fromStep(source, target.plural ? "all" : "one", memory.list!.query);
      }
      case "query": {
        const query = { ...target.query };
        if (!Object.keys(query).length) throw new Problem(EVERY_TASK);
        if (!query.window && completes(changes)) query.status ??= target.plural ? "open" : "pending";
        const source = retrieve(clause, query);
        return fromStep(source, target.plural ? "all" : "one", memory.list!.query);
      }
      case "many": {
        const list = memory.list;
        if (!list) throw new Problem("I do not know which tasks you mean. Name them, for example: all pending tasks.");
        const producer = steps[list.order - 1];
        const unfiltered =
          "tool" in producer && producer.tool === "get_tasks" && !producer.parameters.ids_from && !Object.keys(list.query).length;
        if (unfiltered) throw new Problem(EVERY_TASK);
        return fromStep(list.order, "all", list.query);
      }
      case "one": {
        const source = memory.focus ?? memory.list?.order;
        if (source !== undefined) {
          const query = source === memory.list?.order ? memory.list.query : undefined;
          return fromStep(source, "one", query);
        }
        // Nothing to refer to: the tool asks which task is meant.
        memory.focus = add(clause, { tool: "update_task", parameters: changes, target: { reference: "" } });
      }
    }
  }

  /** Look up (if needed), create in dependency order, read back, verify. */
  function createMany(clause: string, tasks: BatchTask[], notes: string[]) {
    const names = [...new Set(tasks.flatMap((t) => t.dependsOn.flatMap((d) => ("name" in d ? [d.name] : []))))];
    let lookup: number | undefined;
    if (names.length) {
      const all = add(clause, { tool: "get_tasks", parameters: { status: "all" } }, true);
      lookup = add(clause, { action: "resolve_dependencies", from_step: all, names }, true);
    }

    const sorted = dependencyOrder(tasks.map((t) => t.dependsOn.flatMap((d) => ("index" in d ? [d.index] : []))));
    if ("cycle" in sorted) throw new Problem("These dependencies are circular. Nothing was created.", "create_task");

    const stepOf: number[] = [];
    const prerequisites = (task: BatchTask): Prerequisite[] =>
      task.dependsOn.map((d) => ("index" in d ? { from_step: stepOf[d.index] } : { name: d.name }));
    for (const index of sorted.order) {
      const task = tasks[index];
      stepOf[index] = add(
        clause,
        {
          tool: "create_task",
          // In a list, any identical open task counts as already saved, so a retry adds nothing twice.
          parameters: { ...task.input, ...(tasks.length > 1 && { match: "identical" as const }) },
          depends_on: prerequisites(task),
          resolve_step: lookup,
        },
        true,
      );
    }
    const read = add(clause, { tool: "get_tasks", parameters: { status: "all", ids_from: stepOf } }, true);
    add(clause, {
      action: "verify_task_creation",
      from_step: read,
      expected: tasks.map((task, i) => ({ step: stepOf[i], input: task.input, depends_on: prerequisites(task) })),
      notes,
    });
    memory.list = { order: read, query: {} };
    memory.focus = tasks.length === 1 ? stepOf[0] : undefined;
  }

  clauses.forEach(({ text, operation }, index) => {
    switch (operation.kind) {
      case "create":
        memory.focus = add(text, { tool: "create_task", parameters: operation.input });
        return;
      case "createMany":
        createMany(text, operation.tasks, operation.notes);
        return;
      case "link": {
        const { subject, prerequisites } = operation;
        const all = add(text, { tool: "get_tasks", parameters: { status: "all" } }, true);
        const lookup = add(text, { action: "resolve_dependencies", from_step: all, names: [subject, prerequisites] }, true);
        memory.focus = add(text, {
          tool: "update_task",
          parameters: {},
          target: { link: { from_step: lookup, subject, prerequisites } },
        });
        return;
      }
      case "list": {
        const context = memory.list?.query;
        let query = operation.query;
        if (operation.refersBack) {
          if (!context) throw new Problem("I do not know which tasks you mean yet.", "get_tasks");
          query = { ...context, ...compactQuery(query) };
        }
        retrieve(text, query, operation.countOnly);
        return;
      }
      case "deadlines": {
        const order = add(text, {
          tool: "check_deadlines",
          parameters: { window: operation.window, include_completed: operation.includeCompleted },
        });
        memory.list = { order, query: { window: operation.window } };
        return;
      }
      case "rank": {
        // If the next clause acts on "it", exactly one task has to be settled on.
        const next = clauses[index + 1]?.operation;
        const consumer = next?.kind === "update" && next.target.type === "one" ? next : undefined;
        const one = Boolean(consumer) && !operation.plural;
        rank(text, operation.selector, operation, one, consumer?.changes, operation.actionable);
        return;
      }
      case "update":
        update(text, operation.target, operation.changes);
        return;
    }
  });
  return steps;
}

/**
 * Either a complete plan or the first thing that stands in the way. An instruction
 * that is only partly understood produces no plan, so nothing uncertain runs.
 */
export function buildPlan(clauses: ParsedClause[]): PlanResult {
  const blocked = clauses.find(({ operation }) => ["clarify", "delete", "help", "unsupported"].includes(operation.kind));
  if (blocked) return { problem: { clause: blocked.text, operation: blocked.operation } };
  const whole = clauses.map((c) => c.text).join("; ");
  if (clauses.length > MAX_CLAUSES) {
    const message = `Please send at most ${MAX_CLAUSES} actions at a time.`;
    return { problem: { clause: whole, operation: { kind: "clarify", tool: null, message } } };
  }
  try {
    return { steps: build(clauses) };
  } catch (error) {
    if (!(error instanceof Problem)) throw error;
    return { problem: { clause: whole, operation: { kind: "clarify", tool: error.tool, message: error.message } } };
  }
}
