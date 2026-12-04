// Reads requests to look at tasks: lists, counts, deadlines and rankings.
import { compactQuery, extractConcepts, type Concepts } from "@/lib/mock-agent/lexicon";
import { firstToken, type NormalizedText } from "@/lib/mock-agent/normalize";
import { clarify, type Operation } from "@/lib/mock-agent/types";

const VERB =
  /^(?:(?:show|list|display|view|see|get|find|fetch|give|tell|search(?: for)?|look up|pull up|bring up|print|go through|review|identify|pick(?: out)?|select|choose|locate|count|check(?! off)|let me (?:see|know))\b(?: me\b| us\b)?|(?:what(?:'s|s)?|which|how many|do i have|have i|are there|is there|any|number of)\b)/i;

/** A request may also be just the thing wanted: "my pending tasks", "overdue tasks". */
const NOUN_PHRASE =
  /^(?:(?:all|my|the) )*(?:(?:pending|completed|unfinished|incomplete|open|outstanding|remaining|in[- ]progress|overdue|upcoming|high[- ]priority|medium[- ]priority|low[- ]priority|highest[- ]priority|today's|tomorrow's) )*(?:tasks?|todos?|to-dos?|deadlines?)\b|^(?:overdue|upcoming)\b/i;

const NEXT_TASK = /^what (?:should|do) i (?:work on|tackle|focus on|do)(?: (?:first|next|now|today))?$/i;

const FILTER_HELP =
  "I can filter by status (pending, in progress, completed, unfinished), priority (high, medium, low) or title words.";
const DEADLINE_HELP = "I can check tasks that are overdue, due today, due tomorrow or due in the next 7 days.";

function parseDeadlines(concepts: Concepts): Operation {
  const { windows, query, includeCompleted, ranking, unknown } = concepts;
  const fail = (message: string) => clarify("check_deadlines", `${message} ${DEADLINE_HELP}`);

  if (unknown.length) return fail(`I did not understand "${unknown.join(" ")}".`);
  // Deadline checks already leave completed tasks out, so only "unfinished" and "pending" fit.
  if (ranking || query.priority || query.search || query.assignee || concepts.statuses.some((s) => s !== "open" && s !== "pending")) {
    return fail("I cannot combine a deadline period with that filter.");
  }
  const both = windows.length === 2 && windows.includes("overdue") && windows.includes("week");
  if (windows.length > 1 && !both) return fail("Please ask about one period at a time.");
  return { kind: "deadlines", window: both ? "all" : (windows[0] ?? "all"), includeCompleted };
}

export function parseQuery({ text, restore }: NormalizedText): Operation | null {
  if (NEXT_TASK.test(text)) {
    const query = { status: "open" as const };
    return { kind: "rank", selector: "highest", query, plural: false, refersBack: false, actionable: true };
  }
  const verb = VERB.exec(text);
  if (!verb && !NOUN_PHRASE.test(text)) return null;

  const concepts = extractConcepts(verb ? text.slice(verb[0].length) : text, { search: true });
  concepts.counting ||= /\b(?:how many|number of|count)\b/i.test(text);
  const { query, statuses, priorities, windows, ranking, unknown } = concepts;

  const aboutTasks =
    concepts.mentionsTasks || concepts.mentionsDeadline || concepts.refersBack || ranking || query.search || query.assignee ||
    statuses.length > 0 || priorities.length > 0 || windows.length > 0;
  if (!aboutTasks) return null;

  if (windows.length || concepts.mentionsDeadline) return parseDeadlines(concepts);

  const tool = "get_tasks";
  if (unknown.length) return clarify(tool, `I did not understand "${unknown.join(" ")}". ${FILTER_HELP}`);
  if (statuses.length > 1 || priorities.length > 1) {
    return clarify(tool, `Please ask for one status and one priority at a time. ${FILTER_HELP}`);
  }
  if (query.search) {
    const quoted = firstToken(query.search);
    query.search = restore(quoted ?? query.search);
  }
  if (query.assignee) query.assignee = restore(query.assignee);
  const filters = compactQuery(query);
  if (ranking) {
    const plural = /\b(?:tasks|ones)\b/i.test(text);
    return { kind: "rank", selector: ranking, query: filters, plural, refersBack: concepts.refersBack };
  }
  // "show the updated list" starts afresh; "show them again" refers back.
  const refersBack = /\b(?:them|those|these|their)\b/i.test(text);
  return { kind: "list", query: filters, countOnly: concepts.counting, refersBack };
}
