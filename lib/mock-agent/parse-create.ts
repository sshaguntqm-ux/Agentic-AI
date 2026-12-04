// Reads "create a task" instructions: title, description, priority and due date.
import { AMOUNT, toDays, UNIT } from "@/lib/mock-agent/attributes";
import { DATE_PHRASE, parseDate, TIME_PHRASE } from "@/lib/mock-agent/dates";
import { capitalize, firstToken, type NormalizedText } from "@/lib/mock-agent/normalize";
import { PRIORITY_WORD } from "@/lib/mock-agent/lexicon";
import { clarify, type Operation } from "@/lib/mock-agent/types";
import type { Priority } from "@/types";

const NOUN = "(?:task|todo|to-do|reminder)";
const PRIORITY_ADJECTIVE = `(?:${PRIORITY_WORD}[- ]priority\\s+)?`;

const CREATE_COMMAND = new RegExp(
  `^(?:create\\b|(?:add|make|set up|schedule)\\s+(?:me\\s+)?(?:(?:a|an|one)\\s+)?(?:new\\s+)?${PRIORITY_ADJECTIVE}${NOUN}\\b|` +
    `new\\s+${PRIORITY_ADJECTIVE}${NOUN}\\b|remind me (?:to|about)\\b)`,
  "i",
);

const SEVERAL_TASKS =
  /^(?:create|add|make)\s+(?:me\s+)?(?:(?:\d+|two|three|four|five|six|seven|eight|nine|ten|several|multiple|some|a few|a couple of)\b.*\btasks\b|(?:new\s+)?tasks\b)/i;

export const isCreateCommand = (text: string) => CREATE_COMMAND.test(text) || SEVERAL_TASKS.test(text);

const when = (dayGroup: string, timeGroup: string) =>
  `(?<${dayGroup}>${DATE_PHRASE})(?:\\s+at\\s+(?<${timeGroup}>${TIME_PHRASE}))?(?![\\p{L}\\p{N}'])`;

/** Where a due date may appear. Elsewhere, words like "tomorrow" stay part of the title. */
const DUE_PATTERNS = [
  // "... due tomorrow", "... due date: 2027-01-05"
  `,?\\s*\\b(?:and\\s+)?due(?:\\s+date)?(?:\\s+(?:is|on|by))?\\s*:?\\s*${when("day", "time")}`,
  // "... with a deadline of tomorrow"
  `,?\\s*\\b(?:and\\s+)?(?:with\\s+)?(?:a\\s+)?(?:deadline|due date)(?:\\s+(?:of|is|set to|on|by|as|for))?\\s*:?\\s*${when("day", "time")}`,
  // "... at 5pm tomorrow"
  `,?\\s*\\bat\\s+(?<time>${TIME_PHRASE})\\s+(?<day>${DATE_PHRASE})$`,
  // "... tomorrow", "... by next Friday at 5pm" at the end
  `,?\\s*\\b(?:(?:by|on|for|before)\\s+)?${when("day", "time")}$`,
  // "task for tomorrow to ..."
  `(?<=\\b${NOUN})\\s+(?:(?:for|by|on)\\s+)?${when("day", "time")}(?=\\s+(?:to|called|named|titled)\\b)`,
].map((source) => new RegExp(source, "iu"));

/** Where a priority may appear. "review the high priority bugs" keeps its title. */
const PRIORITY_PATTERNS = [
  `\\b${PRIORITY_WORD}[- ]priority(?=\\s+${NOUN}\\b)`,
  `(?<=^(?:create|add|make)\\s(?:(?:a|an)\\s)?(?:new\\s)?)${PRIORITY_WORD}[- ]priority\\b`,
  `,?\\s*\\b(?:and\\s+)?(?:with|at|as)\\s+(?:an?\\s+)?${PRIORITY_WORD}[- ]priority\\b`,
  `,?\\s*\\b(?:and\\s+)?(?:with\\s+)?priority\\s*(?:is|:|=|of)?\\s*${PRIORITY_WORD}(?=$|,)`,
  `,?\\s*\\b${PRIORITY_WORD}[- ]priority$`,
].map((source) => new RegExp(source, "i"));

const DURATION_PATTERNS = [
  `,?\\s*\\b(?:and\\s+)?(?:(?:that|which)\\s+)?(?:takes|will take|lasting|lasts|with (?:a )?duration(?: of)?|duration\\s*[:=]?|estimated(?: duration)?(?: at| of)?)\\s*${AMOUNT}[\\s-]*${UNIT}\\b`,
  `\\s*(?:[–—]|\\s-\\s)\\s*${AMOUNT}[\\s-]*${UNIT}(?=$|,)`,
  `\\s*\\(\\s*${AMOUNT}[\\s-]*${UNIT}\\s*\\)`,
].map((source) => new RegExp(source, "i"));

const ASSIGNEE_PATTERN =
  /,?\s*\b(?:and\s+)?(?:assigned to|assign(?: it)? to|assignee\s*[:=]?)\s+(\p{L}[\p{L}\p{N} .'_-]{0,99}?|\u27e6\d+\u27e7)(?=$|,)/iu;

/** Explicit wording only: "follow up after the meeting" stays a title. */
const DEPENDENCY_PATTERNS = [
  /,?\s*\b(?:(?:and|that|which)\s+)?(?<!\b(?:what|whether|how)\s+)(?:depends on|is blocked by)\s+(.+)$/i,
  /,\s*(?:and\s+)?(?:depending on|blocked by|requires)\s+(.+)$/i,
  /,?\s*\bafter (?:the )?(.+? tasks?) (?:is|are) (?:completed|done|finished)$/i,
];

const UNSUPPORTED_DATE = /\b(?:next month|next year|end of (?:the )?(?:week|month|year)|this weekend|due\s+(?:(?:on|by)\s+)?[\w-]+)$/i;

const DESCRIPTION = /,?\s*\b(?:with\s+(?:the\s+|a\s+)?description|description\s*:)\s*:?\s*(.+)$/i;

const COMMAND_PREFIX = new RegExp(
  `^(?:remind me (?:to|about)\\s+|(?:(?:create|add|make|set up|schedule)\\b\\s*(?:me\\s+)?)?(?:(?:a|an|one)\\b\\s*)?(?:new\\b\\s*)?(?:${NOUN}\\b)?)`,
  "i",
);
const TITLE_CONNECTOR = /^[\s:,-]*(?:(?:to|for|called|named|titled|about|that says)\b[\s:]*)?/i;
const EMPTY_TITLES = /^(?:|a|an|the|task|todo|reminder|something|anything|it|this|that)$/i;

export function parseCreate({ text, restore }: NormalizedText, now: Date): Operation {
  if (SEVERAL_TASKS.test(text)) {
    return clarify(
      "create_task",
      "Please list the tasks, one per line, for example: Create these tasks: then \"- Design – 3 days\" and \"- Testing – 2 days\" on separate lines.",
    );
  }

  let rest = text;
  let description: string | null = null;
  const described = DESCRIPTION.exec(rest);
  if (described) {
    description = restore(described[1]).trim();
    rest = rest.slice(0, described.index);
  }

  const needs: string[] = [];
  for (const pattern of DEPENDENCY_PATTERNS) {
    const match = pattern.exec(rest);
    if (!match) continue;
    needs.push(restore(match[1]));
    rest = rest.slice(0, match.index);
    break;
  }

  let priority: Priority | null = null;
  let dueDate: string | null = null;
  let duration: number | null = null;
  let assignee: string | null = null;
  const cut = (match: RegExpExecArray) =>
    (rest.slice(0, match.index) + rest.slice(match.index + match[0].length)).replace(/\s+/g, " ").trim();
  let found = true;
  // Removing one phrase can move the other to the end, so repeat until stable.
  while (found) {
    found = false;
    if (!priority) {
      for (const pattern of PRIORITY_PATTERNS) {
        const match = pattern.exec(rest);
        if (!match) continue;
        priority = match[1].toLowerCase() as Priority;
        rest = (rest.slice(0, match.index) + rest.slice(match.index + match[0].length)).replace(/\s+/g, " ").trim();
        found = true;
        break;
      }
    }
    if (duration === null) {
      const match = DURATION_PATTERNS.map((pattern) => pattern.exec(rest)).find(Boolean);
      if (match) {
        duration = toDays(match[1], match[2]);
        rest = cut(match);
        found = true;
      }
    }
    if (!assignee) {
      const match = ASSIGNEE_PATTERN.exec(rest);
      if (match) {
        assignee = restore(match[1]).trim();
        rest = cut(match);
        found = true;
      }
    }
    if (!dueDate) {
      for (const pattern of DUE_PATTERNS) {
        const match = pattern.exec(rest);
        if (!match?.groups) continue;
        dueDate = parseDate(match.groups.day, match.groups.time, now);
        if (!dueDate) return clarify("create_task", `"${match[0].trim()}" is not a valid date or time. Please check it and send the instruction again.`);
        rest = (rest.slice(0, match.index) + rest.slice(match.index + match[0].length)).replace(/\s+/g, " ").trim();
        found = true;
        break;
      }
    }
  }

  const unclear = UNSUPPORTED_DATE.exec(rest);
  if (!dueDate && unclear) {
    return clarify(
      "create_task",
      `I could not understand the due date "${unclear[0]}". Use today, tomorrow, next week, next Monday, in 3 days or a date such as 2027-01-15.`,
    );
  }

  const remainder = rest.replace(COMMAND_PREFIX, "").replace(TITLE_CONNECTOR, "");
  // A quoted passage is the title exactly as written.
  const quoted = firstToken(remainder);
  const title = quoted
    ? restore(quoted).trim()
    : capitalize(restore(remainder).replace(/^[\s:,-]+|[\s:,-]+$/g, ""));

  if (EMPTY_TITLES.test(title)) {
    return clarify(
      "create_task",
      "What should the task be called? Send the instruction again with a title, for example: Create a task to learn React.",
    );
  }
  return {
    kind: "create",
    input: {
      title,
      description,
      priority: priority ?? "medium",
      due_date: dueDate,
      duration_days: duration,
      assignee,
    },
    needs,
  };
}
