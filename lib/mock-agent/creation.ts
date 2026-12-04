// Finds a request that creates a list of tasks (or one task followed by dependency
// rules) anywhere in an instruction, and checks the dependency structure before
// anything is planned. Pure functions.
import { parseListItem, type ListItem } from "@/lib/mock-agent/attributes";
import { DATE_PHRASE, parseDate } from "@/lib/mock-agent/dates";
import { parseRules, type Rule } from "@/lib/mock-agent/dependencies";
import { dependencyOrder } from "@/lib/mock-agent/graph";
import { resolveNames } from "@/lib/mock-agent/match";
import type { NormalizedText } from "@/lib/mock-agent/normalize";
import { isCreateCommand, parseCreate } from "@/lib/mock-agent/parse-create";
import { isCommand, trimClause } from "@/lib/mock-agent/segment";
import { clarify, type BatchTask, type Operation } from "@/lib/mock-agent/types";
import { LIMITS } from "@/lib/validation";
import type { Priority } from "@/types";

/** A list line or a sentence, with its position in the instruction. */
interface Unit {
  text: string;
  start: number;
  end: number;
  bullet: boolean;
}

const BULLET = /^\s*(?:[-*•‣◦▪–]|\d{1,2}[.)]|\[ ?\])\s+/;

function toUnits(text: string): Unit[] {
  const units: Unit[] = [];
  let offset = 0;
  for (const line of text.split("\n")) {
    const bullet = BULLET.exec(line);
    if (bullet) {
      units.push({ text: line.slice(bullet[0].length).trim(), start: offset, end: offset + line.length, bullet: true });
    } else {
      for (const match of line.matchAll(/\S.*?(?:[.;!?]+(?=\s|$)|$)/g)) {
        const start = offset + match.index;
        units.push({ text: match[0].replace(/[.;!?]+$/, ""), start, end: start + match[0].length, bullet: false });
      }
    }
    offset += line.length + 1;
  }
  return units;
}

const VERB = "(?:add|create|make|set up|schedule|insert|register|new)";
const WORDS_BEFORE =
  "(?:(?:me|the|these|those|following|new|my|some|several|a few|a list of|list of|all|\\d+|two|three|four|five|six|seven|eight|nine|ten|high|medium|low|priority)[\\s-]+)*";
const PROJECT = /^(?:create|start|set up|add|make|launch|open)\s+(?:a\s+|an\s+)?(?:new\s+)?project\b\s*(?:(?:called|named|titled)\s+)?(.*?)(?:\s+(?:with|including|containing)\b.*)?$/i;

const HEADERS = {
  // "Add the following tasks: ..."
  colon: new RegExp(`^${VERB}\\s+${WORDS_BEFORE}(?<noun>tasks?|following|these)\\b[^:]*:(?<items>.*)$`, "i"),
  // "Add the following tasks" followed by a bulleted list
  open: new RegExp(`^${VERB}\\s+${WORDS_BEFORE}(?:tasks?|following|these)\\b[^:]*$`, "i"),
  // "Create tasks called A, B and C"
  named: new RegExp(`^${VERB}\\s+${WORDS_BEFORE}tasks\\s+(?:called|named|titled)\\s+(?<items>.+)$`, "i"),
  // "Add tasks Design (3 days), Build (5 days)"
  timed: new RegExp(`^${VERB}\\s+${WORDS_BEFORE}tasks\\s+(?<items>.+?\\d+\\s*(?:days?|weeks?).*[,;].+)$`, "i"),
  // "Create a project X with the following tasks: ..."
  project: /^(?:create|start|set up|add|make|launch)\s+(?:a\s+|an\s+)?(?:new\s+)?project\b[^:]*\b(?:with|including|containing)\b[^:]*\btasks?\b[^:]*(?::(?<items>.*))?$/i,
};

interface Header {
  index: number;
  /** Items written on the header line itself. */
  inline: string;
  /** The header line, for words that apply to every task. */
  text: string;
  note?: string;
}

const projectNote = (name: string) =>
  `Projects are not supported, so no project${name ? ` ${name}` : ""} was created; the tasks stand on their own.`;

function findHeader(units: Unit[], restore: NormalizedText["restore"]): Header | null {
  for (const [index, unit] of units.entries()) {
    if (unit.bullet) continue;
    const text = trimClause(unit.text);
    const listFollows = units[index + 1]?.bullet === true;

    const project = HEADERS.project.exec(text);
    if (project && (project.groups?.items?.trim() || units[index + 1])) {
      const name = PROJECT.exec(text)?.[1]?.split(":")[0] ?? "";
      return { index, inline: project.groups?.items?.trim() ?? "", text, note: projectNote(name && `"${restore(name)}"`) };
    }
    const colon = HEADERS.colon.exec(text);
    if (colon?.groups) {
      const inline = colon.groups.items.trim();
      // "Add task: buy milk" is one ordinary task.
      const header = text.slice(0, text.indexOf(":"));
      if (!(colon.groups.noun.toLowerCase() === "task" && inline)) return { index, inline, text: header };
      continue;
    }
    const open = HEADERS.open.exec(text);
    if (open && listFollows) return { index, inline: "", text };
    const inline = HEADERS.named.exec(text) ?? HEADERS.timed.exec(text);
    if (inline?.groups) return { index, inline: inline.groups.items, text: "" };
  }
  return null;
}

/** Splits "A (3 days), B (2 days) and C" into items, keeping brackets together. */
function splitInline(text: string): string[] {
  const outsideBrackets = (separator: string) => new RegExp(`${separator}(?![^()]*\\))`, "i");
  const bulleted = text.replace(/^[-•*]\s+/, "").split(/\s+[-•]\s+(?=\p{Lu})/u);
  if (bulleted.length > 1 && bulleted.every((part) => /\d+\s*(?:days?|weeks?)/i.test(part))) return bulleted;

  const semicolons = text.includes(";");
  const parts = text.split(outsideBrackets(semicolons ? ";" : ",")).map((p) => p.trim()).filter(Boolean);
  const items: string[] = [];
  const detail = /^(?:\d+\s*(?:days?|weeks?|d)\b|(?:high|medium|low)(?: priority)?$|priority\b|assigned to\b|assignee\b|due\b|depends on\b|takes\b|duration\b|@)/i;
  for (const part of parts) {
    if (!semicolons && items.length && detail.test(part)) items[items.length - 1] += `, ${part}`;
    else items.push(part);
  }
  // "..., B and C": split the final "and" when it clearly joins two items.
  const last = items.at(-1) ?? "";
  const joined = last.split(outsideBrackets("\\s+and\\s+"));
  const timed = joined.every((part) => /\d+\s*(?:days?|weeks?)/i.test(part));
  const plainList = items.length > 1 && !/\b(?:depends on|assigned to|after)\b/i.test(last);
  if (joined.length === 2 && (timed || plainList)) items.splice(-1, 1, ...joined);
  return items.map((item) => item.replace(/^and\s+/i, ""));
}

const rulesIn = (sentence: string) => parseRules(sentence, { creating: true });

/** Header words that apply to every task: "these high priority tasks assigned to Sam". */
function sharedDetails(header: string, restore: NormalizedText["restore"], now: Date) {
  const priority = /\b(high|medium|low)[- ]priority\b/i.exec(header)?.[1].toLowerCase() as Priority | undefined;
  const assignee = /\bassigned to\s+(.+?)(?=$|,|:|\s+(?:with|due|for)\b)/i.exec(header)?.[1];
  const day = new RegExp(`\\bdue(?: on| by)?\\s+(${DATE_PHRASE})`, "i").exec(header)?.[1];
  return {
    priority,
    assignee: assignee ? restore(assignee).trim() : undefined,
    due_date: day ? parseDate(day, undefined, now) : undefined,
  };
}

const quoteList = (names: string[]) => names.map((name) => `"${name}"`).join(", ");

/** Turns items and rules into tasks with dependencies, or explains what is wrong. */
export function toBatch(items: ListItem[], rules: Rule[], text: NormalizedText, notes: string[] = []): Operation {
  const fail = (message: string) => clarify("create_task", `${message} Nothing was created.`);
  if (items.length > LIMITS.dependencies) return fail(`Please create at most ${LIMITS.dependencies} tasks at a time.`);

  const names = items.map((item) => item.input.title);
  const repeated = names.filter((name, i) => names.findIndex((n) => n.toLowerCase() === name.toLowerCase()) !== i);
  if (repeated.length) return fail(`${quoteList(repeated)} is listed more than once.`);

  const needs = items.map(() => new Set<number>());
  const existing = items.map(() => new Set<string>());

  /** Records that the listed task `task` waits for whatever `phrase` names. */
  function require(task: number, phrase: string): string | null {
    const { found, unknown, ambiguous } = resolveNames(phrase, names);
    if (ambiguous) {
      return `"${ambiguous.name}" could mean ${quoteList(ambiguous.matches.map((i) => names[i]))}. Please use the full task name.`;
    }
    for (const prerequisite of found) {
      if (prerequisite === task) return `"${names[task]}" cannot depend on itself.`;
      needs[task].add(prerequisite);
    }
    // Not in this list: it must be a task that already exists, checked before creating.
    unknown.forEach((name) => existing[task].add(name));
    return null;
  }

  for (const [index, item] of items.entries()) {
    for (const phrase of item.needs) {
      const problem = require(index, phrase);
      if (problem) return fail(problem);
    }
  }

  let previous: number[] = items.length === 1 ? [0] : [];
  for (const rule of rules) {
    if ("chain" in rule) {
      for (let i = 1; i < items.length; i++) needs[i].add(i - 1);
      continue;
    }
    const subject = text.restore(rule.subject);
    const subjects = /^(?:it|this|this task|that task)$/i.test(subject)
      ? { found: previous, unknown: [], ambiguous: undefined }
      : resolveNames(subject, names);
    if (subjects.ambiguous || subjects.unknown.length || !subjects.found.length) {
      return fail(`I could not tell which of the new tasks "${subject}" refers to.`);
    }
    for (const task of subjects.found) {
      const problem = require(task, text.restore(rule.object));
      if (problem) return fail(problem);
    }
    previous = subjects.found;
  }

  const graph = needs.map((set) => [...set].sort((a, b) => a - b));
  const sorted = dependencyOrder(graph);
  if ("cycle" in sorted) {
    return fail(`These dependencies are circular: ${sorted.cycle.map((i) => names[i]).join(" depends on ")}.`);
  }
  const tasks: BatchTask[] = items.map((item, i) => ({
    input: item.input,
    dependsOn: [...graph[i].map((index) => ({ index })), ...[...existing[i]].map((name) => ({ name }))],
  }));
  return { kind: "createMany", tasks, notes };
}

export interface CreationBlock {
  /** Text before and after the creation request, read as ordinary clauses. */
  before: string;
  after: string;
  text: string;
  operation: Operation;
}

export function findCreationBlock(normalized: NormalizedText, now: Date): CreationBlock | null {
  const { text, restore, requote } = normalized;
  const units = toUnits(text);
  const header = findHeader(units, restore);

  if (!header) {
    // One task followed by sentences about what it waits for.
    const start = units.findIndex(
      (unit, i) => isCreateCommand(trimClause(unit.text)) && units[i + 1] && rulesIn(units[i + 1].text),
    );
    if (start < 0) return null;
    const rules: Rule[] = [];
    let end = start + 1;
    for (let found; end < units.length && (found = rulesIn(units[end].text)); end++) rules.push(...found);
    const created = parseCreate({ ...normalized, text: trimClause(units[start].text) }, now);
    const operation =
      created.kind === "create"
        ? toBatch([{ input: created.input, hasPriority: true, needs: created.needs }], rules, normalized)
        : created;
    return block(units, start, end, operation);
  }

  const notes = header.note ? [header.note] : [];
  let next = header.index + 1;
  let lines: string[] = [];
  if (header.inline) {
    lines = splitInline(header.inline);
  } else if (units[next]?.bullet) {
    while (units[next]?.bullet) lines.push(units[next++].text);
  } else {
    // One task per line without bullets.
    while (units[next] && !rulesIn(units[next].text) && !isCommand(units[next].text)) lines.push(units[next++].text);
  }

  const rules: Rule[] = [];
  for (let found; next < units.length && (found = rulesIn(units[next].text)); next++) rules.push(...found);

  const shared = sharedDetails(header.text, restore, now);
  let operation: Operation;
  const items = lines.map((line) => parseListItem(line, normalized, now));
  const bad = items.find((item) => "problem" in item);
  if (!lines.length) {
    operation = clarify("create_task", "I found no tasks to create. List each task on its own line after the colon.");
  } else if (bad && "problem" in bad) {
    operation = clarify("create_task", `${bad.problem} Nothing was created.`);
  } else {
    const tasks = (items as ListItem[]).map((item) => ({
      ...item,
      input: {
        ...item.input,
        priority: item.hasPriority ? item.input.priority : (shared.priority ?? item.input.priority),
        assignee: item.input.assignee ?? shared.assignee ?? null,
        due_date: item.input.due_date ?? shared.due_date ?? null,
      },
    }));
    operation = toBatch(tasks, rules, normalized, notes);
  }
  return block(units, header.index, next, operation);

  function block(all: Unit[], from: number, to: number, op: Operation): CreationBlock {
    // A bare "create a project" sentence before the list is reported, not turned into a task.
    let before = text.slice(0, all[from].start);
    const earlier = all.slice(0, from);
    const project = earlier.find((unit) => PROJECT.test(trimClause(unit.text)));
    if (project) {
      const name = PROJECT.exec(trimClause(project.text))![1];
      before = (before.slice(0, project.start) + before.slice(project.end)).trim();
      if (op.kind === "createMany") op.notes.push(projectNote(name && `"${restore(name)}"`));
    }
    const end = all[to - 1]?.end ?? text.length;
    return {
      before: before.trim(),
      after: text.slice(end).trim(),
      text: requote(text.slice(all[from].start, end)),
      operation: op,
    };
  }
}
