// Splits an instruction into the separate actions it asks for.
import { parseRule } from "@/lib/mock-agent/dependencies";
import { POLITE_PREFIX } from "@/lib/mock-agent/normalize";
import { isCreateCommand } from "@/lib/mock-agent/parse-create";

/** Sentence ends, line breaks, commas and joining words. */
const SEPARATOR =
  /[.?!;]+(?=\s)|\n|,?[ \n]+(?:and then|and also|and finally|and after that|after that|afterwards|followed by|and|then|finally|also)(?=[ \n,])|,(?=[ \n])/gi;

const LEAD_IN =
  /^(?:[\s,]*(?:and|then|also|next|now|finally|lastly|afterwards?|after that|after this|first(?:ly)?|second(?:ly)?|once (?:that(?:'s| is) )?done|followed by)\b)*[\s,]*/i;

/** Words an action can start with. A split is only ever made in front of one. */
const COMMAND =
  /^(?:show|list|display|view|see|get|find|fetch|give|tell|count|how many|what|which|do i|are there|is there|check|search|look up|pull up|go through|review|identify|pick|select|choose|locate|let me|mark|complete|finish|close|tick|cross|change|set|update|edit|modify|switch|flag|move|put|make|rename|reschedule|postpone|start|begin|resume|reopen|raise|increase|bump|upgrade|lower|reduce|decrease|downgrade|clear|remove|delete|erase|discard|trash|create|add|new task|remind me|assign|reassign|unassign)\b/i;

/** Heads whose ending is free text (a title or description) that may itself contain "and". */
const FREE_TEXT = /^(?:rename\b|add (?:a )?description\b|(?:change|set|update|edit)\b.*\b(?:title|name|description)\b)/i;

/** After free text, a joined part is split off only if it clearly talks about tasks. */
const CLEARLY_ABOUT_TASKS =
  /\b(?:tasks?|todos?|deadlines?|overdue|list)\b|#\d|^(?:mark|set|make|change) (?:it|its)\b/i;

/** A lone verb such as "find" in "find and complete ..." is not an action of its own. */
const LONE_VERB = /^(?:find|identify|pick|select|choose|locate|take|go ahead)$/i;

export function trimClause(clause: string): string {
  return clause
    .replace(/\n/g, " ")
    .replace(LEAD_IN, "")
    .replace(POLITE_PREFIX, "")
    .replace(/[\s,.?!;]+$/, "")
    .replace(/^(?:find|identify|pick|select|choose|locate) and /i, "")
    .trim();
}

export const isCommand = (clause: string) => COMMAND.test(trimClause(clause));

export function splitClauses(text: string): string[] {
  const clauses: string[] = [];
  let start = 0;
  for (const match of text.matchAll(SEPARATOR)) {
    if (match.index < start) continue;
    const head = trimClause(text.slice(start, match.index));
    const tail = trimClause(text.slice(match.index + match[0].length));
    const sentenceEnd = /^[.?!;]/.test(match[0]) || match[0] === "\n";
    // A new sentence may also be a dependency rule: "... . Testing depends on design."
    const rule = sentenceEnd && parseRule(tail.split(new RegExp(SEPARATOR.source, "i"))[0], { creating: false });
    if (!head || LONE_VERB.test(head) || !(COMMAND.test(tail) || rule)) continue;
    const hardEnd = /^[.?!;]/.test(match[0]);
    if (!hardEnd && (isCreateCommand(head) || FREE_TEXT.test(head))) {
      const nextPart = tail.split(new RegExp(SEPARATOR.source, "i"))[0];
      if (!CLEARLY_ABOUT_TASKS.test(nextPart)) continue;
    }
    clauses.push(head);
    start = match.index + match[0].length;
  }
  const last = trimClause(text.slice(start));
  if (last) clauses.push(last);
  return clauses;
}
