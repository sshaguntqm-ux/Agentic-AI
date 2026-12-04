// Reads one line of a task list: title, duration, priority, assignee, due date and
// "depends on" notes, in any order after the title.
import { DATE_PHRASE, parseDate, TIME_PHRASE } from "@/lib/mock-agent/dates";
import { PRIORITY_WORD } from "@/lib/mock-agent/lexicon";
import { capitalize, firstToken, type NormalizedText } from "@/lib/mock-agent/normalize";
import type { CreateInput } from "@/lib/mock-agent/types";
import type { Priority } from "@/types";

const NUMBER_WORDS = ["one", "two", "three", "four", "five", "six", "seven", "eight", "nine", "ten"];
export const AMOUNT = `(\\d{1,4}|${NUMBER_WORDS.join("|")}|an?)`;
export const UNIT = "(days?|weeks?|wks?|d)";

export function toDays(amount: string, unit: string): number {
  const value = amount.toLowerCase();
  const count = /^an?$/.test(value) ? 1 : Number(value) || NUMBER_WORDS.indexOf(value) + 1;
  return count * (unit.toLowerCase().startsWith("w") ? 7 : 1);
}

const DURATION = new RegExp(
  `^(?:(?:with (?:a )?)?(?:duration|estimate[d]?(?: duration| at)?|effort|takes|will take|lasting|lasts|for)(?: of)?\\s*[:=]?\\s*)?(?:about |approx(?:imately)? |~ ?)?${AMOUNT}[\\s-]*(?:business |working |calendar )?${UNIT}(?: (?:long|duration|of work))?$`,
  "i",
);
const HOURS = /\b\d+(?:\.\d+)?[\s-]*(?:hours?|hrs?|h|minutes?|mins?|months?)\b/i;
const PRIORITY = new RegExp(`^(?:(?:with )?(?:an? )?priority\\s*[:=]?\\s*${PRIORITY_WORD}|(?:with )?(?:an? )?${PRIORITY_WORD}(?:[- ]priority)?)$`, "i");
const ASSIGNEE = /^(?:(?:assigned|assign) to|assignee\s*[:=]?|owner\s*[:=]?|owned by|@)\s*(.+)$/i;
const DEPENDS = /^(?:(?:depends?|dependent|depending) on|(?:starts? |begins? )?(?:only )?after|requires|blocked by)\s+(.+?)(?: (?:is|are) (?:completed|done|finished))?$/i;
const DUE = new RegExp(`^(?:due|deadline|by)(?: date| on| by)?\\s*[:=]?\\s*(${DATE_PHRASE})(?: at (${TIME_PHRASE}))?$`, "i");

/** Separators between a title and its details. Hyphens count only with spaces around. */
const SEPARATOR = /(\s*[–—|]\s*|\s+-+\s+|:\s+|,\s*|\s*\(\s*|\s*\)\s*)/;
/** Details written without a separator get one: "Testing assigned to Sam takes 2 days". */
const UNSEPARATED =
  /\s+(?=(?:and )?(?:assigned to|assign to|depends on|dependent on|blocked by|takes |will take |lasting |lasts |with (?:a )?duration|with (?:high|medium|low) priority|due ))/gi;
const TRAILING_DURATION = new RegExp(`(?<!\\b(?:next|last|first|every|in))\\s+(?:for\\s+)?(\\d{1,4}\\s*(?:days?|weeks?))$`, "i");

export interface ListItem {
  input: CreateInput;
  /** Whether a priority was written, as opposed to defaulted. */
  hasPriority: boolean;
  /** Phrases naming prerequisites. */
  needs: string[];
}

export function parseListItem(line: string, { restore }: NormalizedText, now: Date): ListItem | { problem: string } {
  const text = line
    .trim()
    .replace(/[\s.;,]+$/, "")
    .replace(UNSEPARATED, ", ")
    .replace(TRAILING_DURATION, ", $1");
  const pieces = text.split(SEPARATOR);

  let title = pieces[0];
  let duration: number | null = null;
  let priority: Priority | null = null;
  let assignee: string | null = null;
  let due: string | null = null;
  const needs: string[] = [];
  let details = false;
  let lastWasDependency = false;

  for (let i = 2; i < pieces.length; i += 2) {
    const piece = pieces[i].trim().replace(/^and\s+/i, "").replace(/[.;]+$/, "");
    if (!piece) continue;
    let match: RegExpExecArray | null;
    let dependency = false;
    if ((match = DURATION.exec(piece))) duration = toDays(match[1], match[2]);
    else if ((match = PRIORITY.exec(piece))) priority = (match[1] ?? match[2]).toLowerCase() as Priority;
    else if ((match = ASSIGNEE.exec(piece))) assignee = restore(match[1]).trim();
    else if ((match = DEPENDS.exec(piece))) {
      needs.push(restore(match[1]));
      dependency = true;
    } else if ((match = DUE.exec(piece))) {
      due = parseDate(match[1], match[2], now);
      if (!due) return { problem: `"${piece}" is not a valid date.` };
    } else if (HOURS.test(piece)) {
      return { problem: `I record durations in days or weeks, not "${piece}".` };
    } else if (lastWasDependency) {
      // "depends on design, backend"
      needs.push(restore(piece));
      dependency = true;
    } else if (!details) {
      // Still part of the title: "Buy milk, eggs".
      title += pieces[i - 1] + pieces[i];
      continue;
    } else {
      return { problem: `I did not understand "${restore(piece)}" in "${restore(line)}".` };
    }
    details = true;
    lastWasDependency = dependency;
  }

  const quoted = firstToken(title);
  const name = quoted ? restore(quoted) : capitalize(restore(title).replace(/^[\s:,-]+|[\s:,-]+$/g, ""));
  if (!name.trim()) return { problem: `"${restore(line)}" has no task name.` };
  return {
    input: {
      title: name.trim(),
      description: null,
      priority: priority ?? "medium",
      due_date: due,
      duration_days: duration,
      assignee,
    },
    hasPriority: priority !== null,
    needs,
  };
}
