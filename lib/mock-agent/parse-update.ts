// Reads requests to change tasks: what should change, and which task or group.
import { AMOUNT, toDays, UNIT } from "@/lib/mock-agent/attributes";
import { parseDateValue } from "@/lib/mock-agent/dates";
import { compactQuery, extractConcepts, PRIORITY_WORD, STATUS_WORD, toStatus } from "@/lib/mock-agent/lexicon";
import { capitalize, firstToken, type NormalizedText } from "@/lib/mock-agent/normalize";
import { clarify, type Operation, type Target, type TaskQuery } from "@/lib/mock-agent/types";
import type { TaskPatch } from "@/lib/tasks";
import type { Priority } from "@/types";

const SET = "(?:change|update|set|edit|modify|switch)";
const RAISE = "(?:increase|raise|bump(?: up)?|upgrade|lower|reduce|decrease|downgrade)";
const PRIORITY_VERB = `(?:${SET.slice(3, -1)}|${RAISE.slice(3, -1)}|move)`;
const ERASE = "(?:clear|remove|delete|erase)";
const DUE = "(?:due date|deadline|due day)";

interface Rule {
  pattern: string;
  /** Capture groups naming the task and the new value; 0 means the task is implied. */
  target?: number;
  value?: number;
  change: (value: string, now: Date, text: NormalizedText) => TaskPatch | null;
}

const clear = (field: "description" | "due_date") => () => ({ [field]: null });
const description = (value: string, _now: Date, text: NormalizedText) => ({ description: text.restore(value) });
const title = (value: string, _now: Date, text: NormalizedText) => ({ title: capitalize(text.restore(value)) });
const priority = (value: string) => ({ priority: value.toLowerCase() as Priority });
const status = (value: string) => ({ status: toStatus(value) });
const dueDate = (value: string, now: Date) => {
  const date = parseDateValue(value, now);
  return date ? { due_date: date } : null;
};
const to = (value: "completed" | "in_progress" | "pending") => () => ({ status: value });
const assignee = (value: string, _now: Date, text: NormalizedText) => ({ assignee: text.restore(value).trim() });
const unassign = () => ({ assignee: null });
const duration = (value: string) => {
  const match = new RegExp(`^${AMOUNT}[\\s-]*${UNIT}$`, "i").exec(value.trim());
  return match ? { duration_days: toDays(match[1], match[2]) } : null;
};

/** Tried in order, so the more specific wording comes first. */
const RULES: Rule[] = [
  { pattern: `^un-?assign (.+)$`, change: unassign },
  { pattern: `^${ERASE} (?:the )?assignee (?:of|from|for) (.+)$`, change: unassign },
  { pattern: `^(?:re-?)?assign (.+?) to (.+)$`, change: assignee },
  { pattern: `^${SET} (?:the )?assignee (?:of|for) (.+?) to (.+)$`, change: assignee },
  { pattern: `^${SET} (?:the )?duration (?:of|for) (.+?) to (.+)$`, change: duration },
  { pattern: `^${SET} (.+?)(?:'s)? duration to (.+)$`, change: duration },

  // Erasing a field is an update, not a task deletion.
  { pattern: `^${ERASE} (?:the )?description (?:of|from|for) (.+)$`, change: clear("description") },
  { pattern: `^${ERASE} (?:the )?${DUE} (?:of|from|for) (.+)$`, change: clear("due_date") },

  { pattern: `^${SET} (?:the )?description (?:of|for) (.+?) to (.+)$`, change: description },
  { pattern: `^${SET} (.+?)(?:'s)? description to (.+)$`, change: description },
  { pattern: `^add (?:a )?description to (.+?)\\s*(?::| - )\\s*(.+)$`, change: description },

  { pattern: `^rename (.+?) (?:to|as) (.+)$`, change: title },
  { pattern: `^${SET} (?:the )?(?:title|name) (?:of|for) (.+?) to (.+)$`, change: title },
  { pattern: `^${SET} (.+?)(?:'s)? (?:title|name) to (.+)$`, change: title },

  { pattern: `^${PRIORITY_VERB} (?:the )?priority to ${PRIORITY_WORD}$`, target: 0, value: 1, change: priority },
  { pattern: `^${PRIORITY_VERB} (?:the )?priority (?:of|for) (.+?) (?:to|as) ${PRIORITY_WORD}$`, change: priority },
  { pattern: `^${PRIORITY_VERB} (.+?)(?:'s)? priority (?:to|as) ${PRIORITY_WORD}$`, change: priority },
  { pattern: `^(?:make|mark|set|change|update|flag|give|${RAISE}) (.+?) (?:(?:as|to) )?(?:an? )?${PRIORITY_WORD}[- ]priority$`, change: priority },
  { pattern: `^(?:make|${RAISE}) (.+?) (?:to )?${PRIORITY_WORD}$`, change: priority },

  { pattern: `^(?:${SET}|move) (?:the )?${DUE} (?:of|for) (.+?) to (.+)$`, change: dueDate },
  { pattern: `^(?:${SET}|move) (.+?)(?:'s)? ${DUE} to (.+)$`, change: dueDate },
  { pattern: `^(?:reschedule|postpone) (.+?) (?:to|until|till|for) (.+)$`, change: dueDate },
  { pattern: `^(?:set|make) (.+?) due (.+)$`, change: dueDate },

  { pattern: `^mark (?:as )?${STATUS_WORD}$`, target: 0, value: 1, change: status },
  { pattern: `^(?:mark|set|move|change|update|put|flag|switch|tag) (.+?) (?:(?:as|to|into) )?${STATUS_WORD}$`, change: status },
  { pattern: `^(?:start working on|start|begin|resume) (.+)$`, change: to("in_progress") },
  { pattern: `^(?:reopen|restart) (.+)$`, change: to("pending") },
  { pattern: `^(?:tick|check|cross) (.+?) off$`, change: to("completed") },
  { pattern: `^(?:complete|finish|close|tick off|check off|cross off|wrap up) (.+)$`, change: to("completed") },
];

const UPDATE_VERB = new RegExp(
  `^(?:mark|change|update|set|rename|edit|modify|move|put|switch|flag|reschedule|postpone|reopen|complete|finish|assign|reassign|re-assign|unassign|un-assign|${RAISE.slice(3, -1)})\\b`,
  "i",
);

const EXAMPLES =
  "For example: Mark my React task as completed, Change the priority of documentation to high, or Complete the highest-priority task.";

const ONE =
  /^(?:|it|its|that|this|(?:that|this|the) (?:one|task)|task|todo|one|the selected(?: one| task)?|the same(?: one| task)?|the result)$/i;
const MANY =
  /^(?:them(?: all)?|their|those|these|they|all of (?:them|those|these)|(?:all )?(?:those|these)(?: tasks| ones)?|(?:all )?(?:the )?(?:results|matching tasks|listed tasks|same tasks))$/i;

/** Works out what "my React task" or "all medium-priority tasks" refers to. */
function parseTarget(raw: string, text: NormalizedText): Target | { problem: string } {
  const value = raw
    .trim()
    .replace(/^(?:the )?(?:status|priority) (?:of|for) /i, "")
    .replace(/(?:'s)? (?:status|priority)$/i, "")
    // "bump them up to high"
    .replace(/ (?:up|down)$/i, "")
    .replace(/^(?:(?:my|the|a|an) )+/i, "");

  const byId = /^(?:task )?#\s*(\d{1,10})$|^task (?:number |id )?(\d{1,10})$/i.exec(value);
  if (byId) return { type: "id", id: Number(byId[1] ?? byId[2]) };
  if (ONE.test(value)) return { type: "one" };
  if (MANY.test(value)) return { type: "many" };
  const quoted = firstToken(value);
  if (quoted) return { type: "name", name: text.restore(quoted) };

  // "task called X" names one task; "tasks about X" describes a group.
  const named = /^(?:task|todo) (?:(?:called|named|titled|about) )?(.+)$/i.exec(value);
  const concepts = extractConcepts(named ? named[1] : value, { search: true });
  const { ranking, unknown, statuses, priorities, windows } = concepts;
  const search = concepts.query.search && text.restore(concepts.query.search);
  const query: TaskQuery = compactQuery({ ...concepts.query, search, window: windows[0] });

  if (statuses.length > 1 || priorities.length > 1 || windows.length > 1) {
    return { problem: "Please describe the tasks with one status, one priority and one period at most." };
  }
  if (ranking) {
    const words = unknown.length ? text.restore(unknown.join(" ")) : query.search;
    return {
      type: "ranked",
      selector: ranking,
      query: compactQuery({ ...query, search: words }),
      plural: /\b(?:tasks|ones)\b/i.test(value),
      refersBack: concepts.refersBack,
    };
  }
  if (unknown.length === 0) {
    const hasFilter = Object.keys(query).length > 0;
    if (hasFilter) return { type: "query", query, plural: concepts.plural };
    // "those ones too": a bare reference to earlier results.
    if (concepts.refersBack) return { type: concepts.plural ? "many" : "one" };
    return concepts.plural ? { type: "query", query, plural: true } : { type: "one" };
  }
  if (/^(?:all|every|each|both)\b|\b(?:tasks|todos)$/i.test(value)) {
    return { problem: `I did not understand "${text.restore(unknown.join(" "))}" in "${text.restore(value)}".` };
  }

  // Otherwise the words are a title.
  const name = (named ? named[1] : value).replace(/(?:^| )(?:task|todo|to-do)$/i, "").trim();
  const fallback = query.status || query.priority ? { name: text.restore(unknown.join(" ")), query } : undefined;
  return { type: "name", name: text.restore(name), fallback };
}

export function parseUpdate(text: NormalizedText, now: Date): Operation | null {
  const instruction = text.text;
  if (!UPDATE_VERB.test(instruction) && !/^(?:start|begin|resume|restart|tick|check .+ off$|cross|wrap up|close|make|give|rename|clear|remove|delete|erase|add (?:a )?description)\b/i.test(instruction)) {
    return null;
  }
  if (/\b(?:as|to) not (?:completed?|done|finished|in[- ]progress|pending)\b|\bnot (?:completed?|done|finished)$/i.test(instruction)) {
    return clarify("update_task", "Which status should the task have: pending, in progress or completed?");
  }

  for (const rule of RULES) {
    const match = new RegExp(rule.pattern, "i").exec(instruction);
    if (!match) continue;
    const targetGroup = rule.target ?? 1;
    const target = parseTarget(targetGroup ? match[targetGroup] : "", text);
    if ("problem" in target) return clarify("update_task", target.problem);
    const raw = match[rule.value ?? 2] ?? "";
    const changes = rule.change(raw, now, text);
    if (!changes) {
      return clarify(
        "update_task",
        `I could not understand "${text.restore(raw)}". Use a date such as tomorrow, next Monday or 2027-01-15, or a duration such as 3 days.`,
      );
    }
    return { kind: "update", target, changes };
  }

  if (UPDATE_VERB.test(instruction)) {
    return clarify("update_task", `I can see you want to change a task, but not what to change. ${EXAMPLES}`);
  }
  return null;
}
